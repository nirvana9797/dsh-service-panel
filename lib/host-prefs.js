/**
 * Host-side preferences that must outlive a restart.
 *
 * Two knobs only:
 *
 *   channel  which npm dist-tag the update check resolves (latest / next / alpha)
 *   pin      an exact version to sit on, which outranks the channel
 *
 * Everything that only shapes the panel (countdown, glyph, accent) stays in the
 * browser's localStorage, because it is the browser's business. These two change
 * what the host asks npm, so they belong to the host and survive a restart.
 *
 * The file is one small JSON document in the plugin state directory, written
 * through a temp file plus rename so a crash can never leave half a document
 * behind. Reading never throws: a damaged file reads as the defaults.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "./paths.js";
import { parseVersion } from "./version.js";

const PREFS_FILE = "settings.json";
/** Dist-tags the panel offers; anything else is refused, not passed to npm. */
export const CHANNELS = ["latest", "next", "alpha"];
export const DEFAULT_CHANNEL = "latest";
/**
 * Channels older releases stored but npm never published under that name.
 * `rc` promised release candidates; dsh publishes those behind `next`, so a
 * saved `rc` keeps working instead of failing the check with npm's 404.
 */
const LEGACY_CHANNELS = { rc: "next" };

function prefsPath() {
	return join(stateDir(), PREFS_FILE);
}

/** Map a legacy channel name onto the dist-tag that serves it today. */
function canonicalChannel(value) {
	return typeof value === "string" && LEGACY_CHANNELS[value] !== undefined ? LEGACY_CHANNELS[value] : value;
}

/** Coerce anything read from disk or the browser into the two known fields. */
export function normalizePrefs(raw) {
	const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
	const requested = canonicalChannel(source.channel);
	const channel = CHANNELS.indexOf(requested) === -1 ? DEFAULT_CHANNEL : requested;
	const trimmed = typeof source.pin === "string" ? source.pin.trim().replace(/^v/, "") : "";
	const pin = trimmed !== "" && parseVersion(trimmed) !== null ? trimmed : null;
	return { channel: channel, pin: pin };
}

/** Current preferences; a missing or corrupt file reads as the defaults. */
export function readPrefs() {
	try {
		return normalizePrefs(JSON.parse(readFileSync(prefsPath(), "utf8")));
	} catch {
		return normalizePrefs(null);
	}
}

/**
 * Apply a patch and return the stored result.
 *
 * An explicit `pin: null` clears the pin; an omitted field keeps its current
 * value. Validation happens before the write, so a bad channel or a malformed
 * version never reaches disk.
 */
export function writePrefs(patch) {
	const merged = Object.assign({}, readPrefs(), patch !== null && typeof patch === "object" ? patch : {});
	const next = normalizePrefs(merged);
	if (patch && typeof patch === "object" && patch.channel !== undefined && CHANNELS.indexOf(canonicalChannel(patch.channel)) === -1) {
		const error = new Error("unknown update channel: " + String(patch.channel));
		error.code = "invalid-channel";
		throw error;
	}
	if (patch && typeof patch === "object" && patch.pin !== undefined && patch.pin !== null) {
		if (typeof patch.pin !== "string" || parseVersion(String(patch.pin).trim().replace(/^v/, "")) === null) {
			const error = new Error("not a version: " + String(patch.pin));
			error.code = "invalid-version";
			throw error;
		}
	}
	// A fixed temp name collides: the panel and the settings page can both write
	// preferences at once, and on Windows the second rename then fails on a file
	// the first writer already moved away, reporting a bogus write failure. The
	// pid and a random suffix keep the two writes apart (same scheme as schedule).
	const temporary = prefsPath() + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
	try {
		mkdirSync(stateDir(), { recursive: true });
		writeFileSync(temporary, JSON.stringify({ version: 1, channel: next.channel, pin: next.pin }, null, 2), "utf8");
		renameSync(temporary, prefsPath());
	} catch (error) {
		try {
			rmSync(temporary, { force: true });
		} catch {
			/* a locked temp file is overwritten next time */
		}
		const failure = new Error("could not store the panel settings: " + (error && error.message ? error.message : String(error)));
		failure.code = "prefs-write-failed";
		throw failure;
	}
	return next;
}
