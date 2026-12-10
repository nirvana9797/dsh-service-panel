/**
 * Read-only view of the two log locations this panel knows about.
 *
 *   harness  the folder the harness writes its own startup diagnostics to
 *            (DSH_HOME/logs): startup-*.log and whatever else it leaves there.
 *   restart  this plugin's own restart-*.log files in its state directory.
 *
 * The browser never sends a path. It sends an id from listLogs(), and this
 * module rebuilds the path from that id after re-checking the name, so a
 * crafted request cannot read anything outside those two folders. A file is
 * returned as its tail: a startup log can be megabytes of plugin warnings and
 * the panel only ever shows the end of it.
 *
 * Nothing here writes, deletes, or executes anything.
 */
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { logsDir, stateDir } from "./paths.js";

/** Largest tail returned for one log; the panel scrolls, it does not paginate. */
export const MAX_LOG_BYTES = 128 * 1024;
/** Entries offered by listLogs, newest first. */
export const MAX_LOG_ENTRIES = 30;

/** Harness log names: no separators, no leading dot, a known suffix. */
const HARNESS_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(log|txt|json)$/;
/** Restart plan / log names written by the helper, e.g. restart-2026-12-03T10-11-12-345Z.log */
const RESTART_NAME = /^restart-[0-9A-Za-z._:-]+\.log$/;

function coded(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

function kindOf(source, name) {
	if (source === "restart") return "restart";
	if (name.startsWith("startup")) return "startup";
	if (name.endsWith(".json")) return "data";
	return "log";
}

function collect(directory, source, pattern, out) {
	let names;
	try {
		names = readdirSync(directory);
	} catch {
		// A missing log folder is not an error: the harness may not have run yet.
		return;
	}
	for (const name of names) {
		if (!pattern.test(name)) continue;
		const path = join(directory, name);
		let stat;
		try {
			stat = statSync(path);
		} catch {
			continue;
		}
		if (!stat.isFile()) continue;
		out.push({
			id: source + ":" + name,
			source: source,
			name: name,
			kind: kindOf(source, name),
			bytes: stat.size,
			modifiedAt: stat.mtime.toISOString()
		});
	}
}

/**
 * Every log the panel can show, newest first. Only the two known directories
 * are listed, so the answer is the same set readLog() accepts.
 */
export function listLogs() {
	const out = [];
	collect(logsDir(), "harness", HARNESS_NAME, out);
	collect(stateDir(), "restart", RESTART_NAME, out);
	out.sort(function (left, right) {
		if (left.modifiedAt === right.modifiedAt) return left.name < right.name ? 1 : -1;
		return left.modifiedAt < right.modifiedAt ? 1 : -1;
	});
	return out.slice(0, MAX_LOG_ENTRIES);
}

/** Read the last MAX_LOG_BYTES of one file, dropping a half line at the seam. */
function readTail(meta) {
	let text = "";
	let fd = null;
	let size = meta.bytes;
	let start = 0;
	let startsAtLineBoundary = false;
	try {
		fd = openSync(meta.path, "r");
		// The listing's stat can be stale: a restart log is appended to while it is
		// being read. Derive the window from the size measured on the open handle,
		// so a file that grew between the two stats can never blow past the cap.
		size = fstatSync(fd).size;
		start = Math.max(0, size - MAX_LOG_BYTES);
		if (start > 0) {
			// A window that starts exactly after a newline has no half line to drop.
			// Checking the byte before the seam keeps a complete first line that
			// happens to begin at the 128 KB boundary.
			const previous = Buffer.alloc(1);
			try {
				startsAtLineBoundary = readSync(fd, previous, 0, 1, start - 1) === 1 && previous[0] === 0x0a;
			} catch {
				startsAtLineBoundary = false;
			}
		}
		const length = size - start;
		if (length > 0) {
			const buffer = Buffer.alloc(length);
			let filled = 0;
			while (filled < length) {
				const got = readSync(fd, buffer, filled, length - filled, start + filled);
				if (got <= 0) break;
				filled += got;
			}
			text = buffer.toString("utf8", 0, filled);
		}
	} catch (error) {
		throw coded("log-read-failed", "could not read " + meta.name + ": " + (error && error.message ? error.message : String(error)));
	} finally {
		if (fd !== null) {
			try {
				closeSync(fd);
			} catch {
				/* already closed */
			}
		}
	}
	if (start > 0 && !startsAtLineBoundary) {
		// The window starts in the middle of a line (and possibly of a UTF-8
		// sequence); the first complete line is the honest place to begin. If the
		// whole window is one unfinished line, there is no honest partial text to
		// show: return nothing rather than a torn line or a broken UTF-8 character.
		const newline = text.indexOf("\n");
		text = newline === -1 ? "" : text.slice(newline + 1);
	}
	return {
		id: meta.id,
		source: meta.source,
		name: meta.name,
		kind: meta.kind,
		bytes: size,
		shownBytes: Buffer.byteLength(text, "utf8"),
		modifiedAt: meta.modifiedAt,
		truncated: start > 0,
		text: text
	};
}

function readNamed(directory, name, pattern, source) {
	if (typeof name !== "string" || !pattern.test(name) || name.indexOf("..") !== -1) {
		throw coded("invalid-log-id", "not a log this panel may read: " + String(name));
	}
	const path = join(directory, name);
	let stat;
	try {
		stat = statSync(path);
	} catch {
		throw coded("log-missing", "no such log: " + name);
	}
	if (!stat.isFile()) throw coded("log-missing", "not a file: " + name);
	return readTail({
		id: source + ":" + name,
		source: source,
		name: name,
		kind: kindOf(source, name),
		path: path,
		bytes: stat.size,
		modifiedAt: stat.mtime.toISOString()
	});
}

/** The tail of one log, addressed by the id listLogs() handed out. */
export function readLog(id) {
	if (typeof id !== "string" || id === "") throw coded("invalid-log-id", "a log id is required");
	const split = id.indexOf(":");
	if (split <= 0) throw coded("invalid-log-id", "not a log id: " + id);
	const source = id.slice(0, split);
	const name = id.slice(split + 1);
	if (source === "harness") return readNamed(logsDir(), name, HARNESS_NAME, source);
	if (source === "restart") return readNamed(stateDir(), name, RESTART_NAME, source);
	throw coded("invalid-log-id", "unknown log source: " + source);
}

/**
 * The tail of a restart log named by a path, the form history entries carry.
 *
 * A path is only accepted when it resolves to a restart-*.log inside this
 * plugin's own state directory; anything else is refused rather than read.
 */
export function readRestartLogByPath(path) {
	if (typeof path !== "string" || path === "") throw coded("invalid-log-id", "a log path is required");
	const name = basename(path);
	if (!RESTART_NAME.test(name)) throw coded("invalid-log-id", "only restart logs can be read by path");
	const expected = resolve(stateDir(), name);
	const actual = resolve(path);
	const same = process.platform === "win32"
		? expected.toLowerCase() === actual.toLowerCase()
		: expected === actual;
	if (!same) throw coded("invalid-log-id", "the path is outside the panel state directory");
	return readNamed(stateDir(), name, RESTART_NAME, "restart");
}
