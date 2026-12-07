/**
 * Self check: read-only probes of everything this panel needs at runtime.
 *
 * The point is to answer "why does a button not work" without asking the user
 * to run commands. Every probe is local and cheap: the state directory is
 * proven writable by writing one probe file and deleting it again, the harness
 * log folder is only listed, and the disk figure comes from statfs. Nothing is
 * repaired here - a check reports, it does not act.
 *
 * Statuses are deliberate:
 *   pass  the feature works now
 *   warn  it works, but something is worth looking at (no logs yet, low disk)
 *   fail  the matching feature is broken until this is fixed
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Node major this plugin is developed and tested against. */
export const MIN_NODE_MAJOR = 20;
/** Below this much free space an update install is likely to fail. */
export const MIN_FREE_BYTES = 20 * 1024 * 1024;
/** Below this much free space an update is worth a warning. */
export const WARN_FREE_BYTES = 200 * 1024 * 1024;

function result(id, status, detail, extra) {
	const check = { id: id, status: status };
	if (detail !== undefined) check.detail = detail;
	if (extra && typeof extra === "object") {
		for (const key of Object.keys(extra)) {
			if (extra[key] !== undefined) check[key] = extra[key];
		}
	}
	return check;
}

function errorCode(error) {
	return error && typeof error.code === "string" ? error.code : "failed";
}

/** Major version of a "v20.11.1" style string, or null when unparsable. */
export function majorOf(version) {
	if (typeof version !== "string") return null;
	const match = /^v?(\d+)(?:\.|$)/.exec(version.trim());
	return match === null ? null : Number(match[1]);
}

export function nodeCheck(version, minimumMajor) {
	const minimum = Number.isInteger(minimumMajor) && minimumMajor > 0 ? minimumMajor : MIN_NODE_MAJOR;
	const major = majorOf(version);
	if (major === null) return result("node", "warn", typeof version === "string" ? version : "", { error: "unparsable" });
	return major < minimum
		? result("node", "fail", version, { error: "too-old", minimum: minimum })
		: result("node", "pass", version);
}

/** A file the next launch needs: the node binary itself, or the helper. */
export function fileCheck(id, path) {
	if (typeof path !== "string" || path === "") return result(id, "fail", "", { error: "missing" });
	try {
		return existsSync(path) ? result(id, "pass", path) : result(id, "fail", path, { error: "missing" });
	} catch (error) {
		return result(id, "fail", path, { error: errorCode(error) });
	}
}

/**
 * Prove the state directory is writable by actually writing to it. A directory
 * that exists but rejects writes (a read-only profile, a locked folder) looks
 * healthy to existsSync, so a probe file is the only honest answer.
 */
export function stateDirCheck(directory) {
	if (typeof directory !== "string" || directory === "") return result("state-dir", "fail", "", { error: "missing" });
	const probe = join(directory, ".self-check-" + process.pid + "-" + Date.now() + ".tmp");
	try {
		mkdirSync(directory, { recursive: true });
		writeFileSync(probe, "ok", "utf8");
		readFileSync(probe, "utf8");
		rmSync(probe, { force: true });
		return result("state-dir", "pass", directory);
	} catch (error) {
		try {
			rmSync(probe, { force: true });
		} catch {
			/* the probe file never got created, or is locked */
		}
		return result("state-dir", "fail", directory, { error: errorCode(error) });
	}
}

/**
 * The harness log folder is owned by the host: the panel only reads it. A
 * missing folder is normal before the first startup log exists.
 */
export function logsDirCheck(directory) {
	if (typeof directory !== "string" || directory === "") return result("logs-dir", "warn", "", { error: "missing" });
	try {
		if (!existsSync(directory)) return result("logs-dir", "warn", directory, { error: "missing", count: 0 });
		const count = readdirSync(directory).filter(function (name) {
			return /\.log$/i.test(name);
		}).length;
		return result("logs-dir", "pass", directory, { count: count });
	} catch (error) {
		return result("logs-dir", "warn", directory, { error: errorCode(error) });
	}
}

/** The listening port is what every link in the panel points at. */
export function portCheck(port, origin) {
	if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
		return result("port", "fail", port === null || port === undefined ? "" : String(port), { error: "missing" });
	}
	if (typeof origin !== "string" || !/^https?:\/\//.test(origin)) return result("port", "fail", String(port), { error: "no-origin" });
	return result("port", "pass", String(port), { origin: origin });
}

function readJsonCheck(id, path, options) {
	const opts = options && typeof options === "object" ? options : {};
	try {
		if (!existsSync(path)) return result(id, "pass", "", { missing: true });
		const parsed = JSON.parse(readFileSync(path, "utf8"));
		if (opts.countEntries) {
			const entries = parsed && Array.isArray(parsed.entries) ? parsed.entries.length : 0;
			return result(id, "pass", path, { count: entries });
		}
		return result(id, "pass", path);
	} catch (error) {
		// A corrupt file is not fatal - both readers fall back to defaults - but
		// the user should know the panel is running on defaults. A JSON parse
		// failure carries no system code, so it is named for what it is.
		return result(id, "warn", path, { error: error && typeof error.code === "string" ? error.code : "corrupt", corrupt: true });
	}
}

/** history.json, read the same way the history module reads it. */
export function historyCheck(directory) {
	if (typeof directory !== "string" || directory === "") return result("history", "warn", "", { error: "missing" });
	return readJsonCheck("history", join(directory, "history.json"), { countEntries: true });
}

/** settings.json holds the update channel and the pinned version. */
export function prefsCheck(directory) {
	if (typeof directory !== "string" || directory === "") return result("prefs", "warn", "", { error: "missing" });
	return readJsonCheck("prefs", join(directory, "settings.json"));
}

/** Free space on the volume the state directory lives on. */
export function diskCheck(directory) {
	if (typeof statfsSync !== "function") return result("disk", "warn", "", { error: "unsupported" });
	if (typeof directory !== "string" || directory === "") return result("disk", "warn", "", { error: "missing" });
	try {
		const stats = statfsSync(directory, { bigint: true });
		const free = Number(stats.bavail) * Number(stats.bsize);
		if (!Number.isFinite(free)) return result("disk", "warn", directory, { error: "unreadable" });
		if (free < MIN_FREE_BYTES) return result("disk", "fail", directory, { error: "no-space", bytes: free });
		if (free < WARN_FREE_BYTES) return result("disk", "warn", directory, { error: "low-space", bytes: free });
		return result("disk", "pass", directory, { bytes: free });
	} catch (error) {
		return result("disk", "warn", directory, { error: errorCode(error) });
	}
}

/**
 * Run every probe. Options are injected so the whole check is testable without
 * a live harness: only the paths and facts the caller owns are read.
 */
export function runSelfCheck(options) {
	const opts = options && typeof options === "object" ? options : {};
	const directory = typeof opts.stateDir === "string" ? opts.stateDir : "";
	const checks = [
		nodeCheck(opts.nodeVersion, opts.minimumMajor),
		fileCheck("node-binary", opts.nodeBinary),
		fileCheck("helper", opts.helperPath),
		stateDirCheck(directory),
		logsDirCheck(opts.logsDir),
		portCheck(opts.port, opts.origin),
		historyCheck(directory),
		prefsCheck(directory),
		diskCheck(directory)
	];
	const summary = { pass: 0, warn: 0, fail: 0 };
	for (const check of checks) summary[check.status] += 1;
	return {
		ok: summary.fail === 0,
		checkedAt: new Date().toISOString(),
		summary: summary,
		checks: checks
	};
}
