/**
 * Restart / stop history and failure diagnosis.
 *
 * Every accepted restart or stop is appended to history.json in the panel state
 * directory before the process exits, and settled by whichever process runs
 * next: a restart is settled from its helper log (finished, aborted, crashed),
 * a stop is settled by the fact that something started again. The newest
 * entries and the diagnosis of the last failure ride along in `status` so the
 * panel can show why the previous attempt did not work.
 *
 * Only the panel's own state directory is touched; no other process is
 * inspected, scanned, or terminated.
 */
import { closeSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "./paths.js";

const HISTORY_FILE = "history.json";
const MAX_ENTRIES = 40;
const PUBLIC_ENTRIES = 10;

/** One call per lost write; the host wires this to its logger. */
let persistErrorHandler = function () {};

/** Install the sink for write failures; anything else clears it. */
export function setPersistErrorHandler(handler) {
	persistErrorHandler = typeof handler === "function" ? handler : function () {};
}

/** Called after the history file changed so the status memo can drop its copy. */
let historyWriteListener = null;

/** Install the optional invalidation callback; anything else clears it. */
export function onHistoryWrite(listener) {
	historyWriteListener = typeof listener === "function" ? listener : null;
}

function reportPersistError(operation, id) {
	try {
		persistErrorHandler(operation, id);
	} catch {
		/* a reporter must never break the caller */
	}
}

export { stateDir };

function historyPath() {
	return join(stateDir(), HISTORY_FILE);
}

/** Whole history, or an empty one when the file is missing or unreadable. */
export function readHistory() {
	try {
		const parsed = JSON.parse(readFileSync(historyPath(), "utf8"));
		if (parsed && Array.isArray(parsed.entries)) return { version: 1, entries: parsed.entries };
	} catch {
		/* a corrupt history is not worth failing a restart over */
	}
	return { version: 1, entries: [] };
}

function writeHistory(state) {
	const temporary = historyPath() + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
	try {
		mkdirSync(stateDir(), { recursive: true });
		const entries = state.entries.slice(-MAX_ENTRIES);
		// Write to a sibling temp file, then rename over the target: rename is
		// atomic on the same volume, so a crash mid-write can never leave a
		// half-written history.json behind (which would read as empty).
		writeFileSync(temporary, JSON.stringify({ version: 1, entries: entries }, null, 2), "utf8");
		renameSync(temporary, historyPath());
		if (historyWriteListener !== null) {
			try {
				historyWriteListener();
			} catch {
				/* a listener must never break the write */
			}
		}
		return true;
	} catch {
		try {
			rmSync(temporary, { force: true });
		} catch {
			/* a locked temp file is harmless and overwritten next time */
		}
		return false;
	}
}

/** Append one entry (already shaped by the caller) and return it. */
export function recordEntry(entry) {
	const state = readHistory();
	state.entries.push(entry);
	if (!writeHistory(state)) reportPersistError("record", entry && entry.id);
	return entry;
}

/** Patch one recorded entry in place; used when a scheduled stop is cancelled. */
export function patchEntry(id, patch) {
	const state = readHistory();
	let found = null;
	for (const entry of state.entries) {
		if (entry && entry.id === id) {
			Object.assign(entry, patch);
			found = entry;
		}
	}
	if (found !== null && !writeHistory(state)) reportPersistError("patch", id);
	return found;
}

function durationMs(from, to) {
	const start = Date.parse(from);
	const end = Date.parse(to);
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
	return end - start;
}

/** True while the detached helper that owns a restart is still running. */
function processAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return Boolean(error) && error.code === "EPERM";
	}
}

/**
 * Longest a restart may stay open on the strength of a live helper pid.
 *
 * A helper run is bounded (exit grace + install + readiness, twice at most),
 * so a day-old entry is never a live helper: its pid was reused by something
 * else. Without this cap such an entry would stay pending forever and every
 * status poll would re-read the history and re-probe the unrelated process.
 */
const SETTLE_MAX_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * How much of a restart log is scanned for the helper's markers.
 *
 * The relaunched harness writes its own stdout into that same file for its whole
 * lifetime, so a log can be days old and far larger than anything the helper
 * wrote. Every marker this module looks for is written within seconds of the
 * restart, so scanning a bounded prefix keeps a boot cheap without losing one.
 */
const SETTLE_SCAN_BYTES = 4 * 1024 * 1024;

/** Parsed log markers by path + file fingerprint, so a status poll repeats no 4 MB read. */
const inspectLogCache = new Map();
const INSPECT_LOG_CACHE_MAX = 8;

/** The first `limit` bytes of a file as UTF-8 text, or null when unreadable. */
function readPrefix(path, limit) {
	let handle = null;
	try {
		handle = openSync(path, "r");
		const size = Math.min(fstatSync(handle).size, limit);
		if (size <= 0) return "";
		const buffer = Buffer.alloc(size);
		let filled = 0;
		while (filled < size) {
			const got = readSync(handle, buffer, filled, size - filled, filled);
			if (got <= 0) break;
			filled += got;
		}
		return buffer.toString("utf8", 0, filled);
	} catch {
		return null;
	} finally {
		if (handle !== null) {
			try {
				closeSync(handle);
			} catch {
				/* already closed */
			}
		}
	}
}

/**
 * Read the markers a helper run left in its log. The helper owns this format;
 * everything here is tolerant of a log that is missing or half written.
 *
 * The moment a terminal marker was written is kept separately from the last
 * line in the file: the harness keeps appending to this log long after the
 * restart, and using that later line as the end of the restart would turn a
 * 40-second restart into a multi-day one.
 */
function inspectLog(logPath) {
	const info = {
		exists: false,
		finished: false,
		finishedAt: null,
		aborted: null,
		abortedAt: null,
		crashed: false,
		crashedAt: null,
		lastAt: null,
		openedBrowser: false,
		updateFailed: false,
		rolledBack: false,
		rollbackFailed: false
	};
	if (typeof logPath !== "string" || logPath === "") return info;
	let fingerprint = null;
	try {
		const stats = statSync(logPath);
		fingerprint = logPath + "|" + stats.size + "|" + stats.mtimeMs;
		const hit = inspectLogCache.get(fingerprint);
		if (hit !== undefined) return hit;
	} catch {
		return info;
	}
	const text = readPrefix(logPath, SETTLE_SCAN_BYTES);
	if (text === null) return info;
	info.exists = true;
	for (const line of text.split(/\r?\n/)) {
		if (line === "") continue;
		const stamped = /^\[([^\]]+)\]/.exec(line);
		// Only a real timestamp counts: harness log lines such as
		// "[llm-deepseek-api-key] model listing ..." also start with brackets.
		const stamp = stamped !== null && Number.isFinite(Date.parse(stamped[1])) ? stamped[1] : null;
		if (stamp !== null) info.lastAt = stamp;
		const body = stamped === null ? line.trim() : line.slice(stamped[0].length).trim();
		if (body.startsWith("aborted:")) {
			const coded = /^aborted:\s*\[([a-z0-9-]+)\]/.exec(body);
			info.aborted = coded === null ? "unknown" : coded[1];
			if (info.abortedAt === null) info.abortedAt = stamp;
		}
		if (body.startsWith("helper crashed")) {
			info.crashed = true;
			if (info.crashedAt === null) info.crashedAt = stamp;
		}
		if (body === "helper finished") {
			info.finished = true;
			if (info.finishedAt === null) info.finishedAt = stamp;
		}
		if (body.startsWith("update failed")) info.updateFailed = true;
		// A failed install is followed by one automatic rollback attempt. The
		// helper says whether it started and whether it worked, so the history
		// can tell "rolled back" apart from "rolled back and still broken".
		if (body.startsWith("auto rollback started")) info.rolledBack = true;
		if (body.startsWith("auto rollback failed")) info.rollbackFailed = true;
		if (body.startsWith("browser opened at") || body.startsWith("browser suppressed")) info.openedBrowser = true;
	}
	if (inspectLogCache.size >= INSPECT_LOG_CACHE_MAX) {
		const oldest = inspectLogCache.keys().next();
		if (!oldest.done) inspectLogCache.delete(oldest.value);
	}
	inspectLogCache.set(fingerprint, info);
	return info;
}

/**
 * Settle every entry the previous process could not settle itself.
 *
 * A restart is judged by its helper log. A stop is judged by the plain fact
 * that this code is running again: the process did exit. A stop that was still
 * waiting on its timer never fired, so it is cancelled rather than stopped.
 */
export function settleHistory(options) {
	const restartsOnly = Boolean(options && options.restartsOnly === true);
	const state = readHistory();
	const now = new Date().toISOString();
	let changed = false;
	for (const entry of state.entries) {
		if (!entry || typeof entry !== "object") continue;
		// An earlier build could stamp a log tag ("[llm-deepseek-api-key]") as the
		// settle time; such an entry is settled again instead of trusted forever.
		const settled = typeof entry.settledAt === "string" && Number.isFinite(Date.parse(entry.settledAt));
		if (settled) continue;
		if (restartsOnly && entry.action !== "restart") continue;
		if (entry.action === "restart") {
			const info = inspectLog(entry.log);
			// The new process boots before the detached helper has finished its own
			// log line. Settling then would mark every healthy restart "unknown".
			// Wait for a terminal marker or for the helper process to disappear.
			const terminal = info.finished || info.crashed || info.aborted !== null;
			const recordedAt = Date.parse(entry.at);
			const ancient = Number.isFinite(recordedAt) && Date.now() - recordedAt > SETTLE_MAX_WAIT_MS;
			if (!terminal && !ancient && processAlive(entry.helperPid)) continue;
			if (info.finished) {
				entry.outcome = "relaunched";
			} else if (info.aborted !== null) {
				entry.outcome = "failed";
				entry.detail = info.aborted;
			} else if (info.crashed) {
				entry.outcome = "failed";
				entry.detail = "helper-crashed";
			} else if (!info.exists) {
				entry.outcome = "unknown";
				entry.detail = "log-missing";
			} else {
				entry.outcome = "unknown";
				entry.detail = "log-incomplete";
			}
			if (info.rolledBack) {
				entry.rolledBack = true;
				entry.rollbackFailed = info.rollbackFailed === true;
				// The install never worked, so the entry is about the failed
				// update even when the old version came back cleanly.
				if (info.rollbackFailed) {
					entry.outcome = "failed";
					entry.detail = "rollback-failed";
				}
			}
			if (info.updateFailed) entry.updateFailed = true;
			// The restart ends at the helper's terminal marker, not at the last
			// line in its log: the relaunched harness keeps appending its own
			// output there, so `lastAt` can be days after the restart finished.
			const endedAt = info.finishedAt ?? info.abortedAt ?? info.crashedAt ?? info.lastAt;
			entry.settledAt = endedAt === null ? now : endedAt;
			entry.durationMs = durationMs(entry.at, entry.settledAt);
			changed = true;
		} else if (entry.action === "stop") {
			// A stop that was only scheduled has not happened yet. settleHistory only
			// runs when the process that recorded it is gone, so a scheduled entry
			// without firedAt is one whose timer never fired.
			const scheduled = entry.mode === "idle" || entry.mode === "delay";
			const firedAt = typeof entry.firedAt === "string" && Number.isFinite(Date.parse(entry.firedAt)) ? entry.firedAt : null;
			if (scheduled && firedAt === null) {
				entry.outcome = "cancelled";
				entry.detail = "never-fired";
			} else {
				entry.outcome = "stopped";
			}
			entry.settledAt = firedAt === null ? now : firedAt;
			entry.durationMs = durationMs(entry.at, entry.settledAt);
			changed = true;
		}
	}
	if (changed) writeHistory(state);
	return state;
}

/**
 * Turn a failed entry into something a user can act on. The hints name the
 * concrete cause the helper reported, never a guess about another process.
 */
export function diagnose(entry) {
	if (!entry) return null;
	const detail = typeof entry.detail === "string" ? entry.detail : "";
	// A rolled-back update is not the same failure as a stuck install: the old
	// version is running again, so the advice is about the version, not the box.
	if (entry.rolledBack === true && entry.rollbackFailed === true) {
		return {
			code: "rollback-failed",
			message: "the update did not start and the previous version could not be restored",
			hint: "install the previous version by hand, then restart"
		};
	}
	if (entry.rolledBack === true) {
		return {
			code: "update-rolled-back",
			message: "the update did not start, so the previous version was restored",
			hint: "try the update again later, or pick another version; the helper log has the exact error"
		};
	}
	if (entry.updateFailed) {
		return {
			code: "update-failed",
			message: "the requested harness update did not install",
			hint: "run \`npm install -g @deepseek-ai/dsh@<version>\` by hand, then restart"
		};
	}
	if (detail === "stop-failed") {
		return {
			code: "old-process-stuck",
			message: "the previous harness process never released its port",
			hint: "close the stale process holding the port, then restart"
		};
	}
	if (detail === "node-missing" || detail === "entry-missing" || detail === "args-missing") {
		return {
			code: "launch-path-changed",
			message: "the recorded node binary or harness entry no longer exists",
			hint: "reinstall the harness or start it once by hand so the next plan records the new path"
		};
	}
	if (detail === "cwd-missing") {
		return {
			code: "working-directory-missing",
			message: "the recorded working directory no longer exists",
			hint: "start the harness from an existing directory, then restart"
		};
	}
	if (detail === "relaunch-failed" || detail === "helper-crashed") {
		return {
			code: "relaunch-failed",
			message: "the helper could not start the harness again",
			hint: "start the service by hand and read the helper log for the exact error"
		};
	}
	if (detail === "log-missing" || detail === "log-incomplete") {
		return {
			code: "outcome-unknown",
			message: "the restart left no usable log behind",
			hint: "check whether the service is running; a manual restart records a fresh log"
		};
	}
	return {
		code: "restart-failed",
		message: "the previous restart did not complete",
		hint: "read the helper log named in the history entry"
	};
}

function publicEntry(entry) {
	return {
		id: entry.id,
		at: entry.at,
		action: entry.action,
		trigger: entry.trigger,
		ok: entry.ok === true,
		errorCode: entry.errorCode === undefined ? null : entry.errorCode,
		outcome: entry.outcome === undefined ? null : entry.outcome,
		detail: entry.detail === undefined ? null : entry.detail,
		settledAt: entry.settledAt === undefined ? null : entry.settledAt,
		durationMs: entry.durationMs === undefined ? null : entry.durationMs,
		port: entry.port === undefined ? null : entry.port,
		version: entry.version === undefined ? null : entry.version,
		update: entry.update === undefined ? null : entry.update,
		// The harness version the update replaced, so a bad build can be undone.
		fromVersion: entry.fromVersion === undefined ? null : entry.fromVersion,
		returnTo: entry.returnTo === undefined ? null : entry.returnTo,
		dueAt: entry.dueAt === undefined ? null : entry.dueAt,
		log: entry.log === undefined ? null : entry.log,
		updateFailed: entry.updateFailed === true,
		// An update that installed but never booted is undone automatically;
		// these two fields say whether that happened and whether it worked.
		rolledBack: entry.rolledBack === true,
		rollbackFailed: entry.rollbackFailed === true
	};
}

/** Trailing run of failures, the signal behind the diagnosis banner. */
function failureStreakOf(entries) {
	let streak = 0;
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const entry = entries[index];
		if (!entry || entry.outcome !== "failed") break;
		streak += 1;
	}
	return streak;
}

/**
 * Project the history for the panel: the last restart, the current failure
 * streak, and a diagnosis when the last attempt failed.
 *
 * Reading never settles. The panel polls status while a restart or a delayed
 * stop is still in flight, and writing an outcome from a half-written log or an
 * unfired timer would turn a live action into a false record. settleHistory()
 * runs once per process at boot; status() calls it with restartsOnly after boot
 * so a long helper run can be settled as soon as it actually ends.
 */
export function summarizeHistory() {
	const state = readHistory();
	const entries = state.entries.filter((entry) => entry && typeof entry === "object");
	const restarts = entries.filter((entry) => entry.action === "restart");
	const lastRestart = restarts.length === 0 ? null : publicEntry(restarts[restarts.length - 1]);
	const streak = failureStreakOf(entries);
	// A failed update can still come back on the old version, so its outcome is
	// "relaunched" rather than "failed"; the update flags are the only record
	// of what went wrong. Diagnose those too, or a silent rollback hides itself.
	const needsDiagnosis = lastRestart !== null && (lastRestart.outcome === "failed" || lastRestart.updateFailed === true || lastRestart.rolledBack === true);
	return {
		lastRestart: lastRestart,
		failureStreak: streak,
		diagnosis: needsDiagnosis ? diagnose(lastRestart) : null,
		// Rollback needs the newest update that actually replaced a version, even
		// after more than the ten projected entries have piled on top of it.
		updates: updatePairs(entries),
		entries: entries.slice(-PUBLIC_ENTRIES).map(publicEntry).reverse()
	};
}

/** Newest version swaps kept for the rollback offer; more than this is noise. */
const UPDATE_PAIRS_MAX = 10;

/**
 * Every recorded "this update replaced that version" pair, newest first.
 *
 * Kept apart from the ten-entry projection so the rollback offer does not
 * disappear just because ten more restarts or stops happened since.
 */
function updatePairs(entries) {
	const pairs = [];
	for (let index = entries.length - 1; index >= 0 && pairs.length < UPDATE_PAIRS_MAX; index -= 1) {
		const entry = entries[index];
		if (!entry || entry.action !== "restart") continue;
		if (typeof entry.update !== "string" || entry.update === "") continue;
		if (typeof entry.fromVersion !== "string" || entry.fromVersion === "") continue;
		pairs.push({
			at: entry.at === undefined ? null : entry.at,
			update: entry.update,
			fromVersion: entry.fromVersion
		});
	}
	return pairs;
}

/** Page size the panel asks for by default, and the hard cap it may ask for. */
export const HISTORY_PAGE_SIZE = 20;
export const HISTORY_MAX_PAGE = 100;
const OUTCOME_FILTERS = ["ok", "failed", "cancelled", "unknown", "pending"];
const ACTION_FILTERS = ["restart", "stop"];

function matchesOutcome(entry, filter) {
	// ok is the outcome, not the request: a restart that was accepted and then
	// failed to come back is a failure even though ok was true when it started.
	if (filter === "ok") return entry.outcome === "relaunched" || entry.outcome === "stopped";
	if (filter === "pending") return entry.outcome === null;
	return entry.outcome === filter;
}

function pageNumber(value, fallback, minimum) {
	const number = Number(value);
	if (!Number.isInteger(number) || number < minimum) return fallback;
	return number;
}

/**
 * The history as a browsable list: newest first, filtered by outcome or action,
 * one page at a time, with the counts the panel shows above it.
 *
 * Reading never settles, exactly like summarizeHistory: a page must not turn a
 * live restart into a record. The filter runs on the public projection so the
 * browser never sees a field it could not render.
 */
export function queryHistory(options) {
	const opts = options && typeof options === "object" ? options : {};
	const outcome = typeof opts.outcome === "string" && OUTCOME_FILTERS.includes(opts.outcome) ? opts.outcome : null;
	const action = typeof opts.action === "string" && ACTION_FILTERS.includes(opts.action) ? opts.action : null;
	const limit = Math.min(HISTORY_MAX_PAGE, pageNumber(opts.limit, HISTORY_PAGE_SIZE, 1));
	const offset = pageNumber(opts.offset, 0, 0);
	const all = readHistory().entries
		.filter((entry) => entry && typeof entry === "object")
		.map(publicEntry)
		.reverse();
	const filtered = all.filter(function (entry) {
		if (outcome !== null && !matchesOutcome(entry, outcome)) return false;
		if (action !== null && entry.action !== action) return false;
		return true;
	});
	const stats = { total: filtered.length, ok: 0, failed: 0, cancelled: 0, unknown: 0, pending: 0, averageMs: null, lastAt: null };
	let durationSum = 0;
	let durationCount = 0;
	for (const entry of filtered) {
		if (entry.outcome === "relaunched" || entry.outcome === "stopped") stats.ok += 1;
		if (entry.outcome === "failed") stats.failed += 1;
		else if (entry.outcome === "cancelled") stats.cancelled += 1;
		else if (entry.outcome === "unknown") stats.unknown += 1;
		else if (entry.outcome === null) stats.pending += 1;
		// A stop's duration is how long the service waited before it went down
		// (often hours of idle countdown), not how long the action took; mixing
		// the two produced averages like "4893 秒" that mean nothing.
		if (entry.action === "restart" && typeof entry.durationMs === "number" && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
			durationSum += entry.durationMs;
			durationCount += 1;
		}
	}
	if (durationCount > 0) stats.averageMs = Math.round(durationSum / durationCount);
	stats.lastAt = filtered.length === 0 ? null : filtered[0].at === undefined ? null : filtered[0].at;
	const page = filtered.slice(offset, offset + limit);
	return {
		total: filtered.length,
		allTotal: all.length,
		offset: offset,
		limit: limit,
		hasMore: offset + page.length < filtered.length,
		stats: stats,
		entries: page
	};
}

/** Restart plan files carry a full environment copy; keep only recent ones. */
const RESTART_FILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Total size the restart logs may occupy in the state directory. */
const RESTART_LOG_BUDGET_BYTES = 16 * 1024 * 1024;
/** Newest restart logs kept even when the byte budget is exceeded. */
const RESTART_LOG_KEEP = 2;
/** A log this young may still be written by a live process; never prune it. */
const RESTART_LOG_MIN_AGE_MS = 60 * 60 * 1000;

/**
 * Delete restart plans and logs from the state directory.
 *
 * Two rules: anything older than maxAgeMs goes, and if the remaining logs still
 * exceed maxBytes the oldest ones go too. The newest two and anything written
 * in the last hour are always kept: the newest is the log the current process
 * is still appending to, and the one before it is the previous diagnosis.
 * Unrelated files (history.json included) are never touched.
 */
export function pruneRestartFiles(directory, maxAgeMs, maxBytes) {
	let names;
	try {
		names = readdirSync(directory);
	} catch {
		// No state directory yet: nothing to prune.
		return 0;
	}
	const cutoff = Date.now() - (Number.isFinite(maxAgeMs) ? maxAgeMs : RESTART_FILE_MAX_AGE_MS);
	let removed = 0;
	for (const name of names) {
		if (!/^restart-.*\.(json|log)$/.test(name)) continue;
		const path = join(directory, name);
		try {
			if (statSync(path).mtimeMs < cutoff) {
				unlinkSync(path);
				removed += 1;
			}
		} catch {
			// One unreadable file must not block a restart.
		}
	}
	const budget = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : RESTART_LOG_BUDGET_BYTES;
	return removed + pruneLogsBySize(directory, budget);
}

/**
 * Trim restart logs down to the byte budget, oldest first. The newest two and
 * anything younger than an hour stay: the harness keeps appending to its own
 * restart log for its whole lifetime, so mtime alone would never age it out.
 */
function pruneLogsBySize(directory, budget) {
	let names;
	try {
		names = readdirSync(directory);
	} catch {
		return 0;
	}
	const logs = [];
	for (const name of names) {
		if (!/^restart-.*\.log$/.test(name)) continue;
		try {
			const stat = statSync(join(directory, name));
			logs.push({ name: name, size: stat.size, at: stat.mtimeMs });
		} catch {
			/* one unreadable log is skipped */
		}
	}
	let total = 0;
	for (const log of logs) total += log.size;
	if (total <= budget) return 0;
	logs.sort(function (left, right) {
		return right.at - left.at;
	});
	const now = Date.now();
	let removed = 0;
	for (let index = logs.length - 1; index >= RESTART_LOG_KEEP && total > budget; index -= 1) {
		const log = logs[index];
		if (now - log.at < RESTART_LOG_MIN_AGE_MS) continue;
		try {
			unlinkSync(join(directory, log.name));
			total -= log.size;
			removed += 1;
		} catch {
			/* a locked log is retried on the next restart */
		}
	}
	return removed;
}
