/**
 * Recurring restart schedules: "every day at HH:MM" and "every <weekday> at HH:MM".
 *
 * The panel used to keep a one-shot delay in memory only: close the harness and
 * the timer is gone. A schedule the user set for 03:00 has to survive that, so
 * the spec lives in the plugin's state directory and is re-armed when the host
 * starts again.
 *
 * Everything here is local time: the user typed a wall-clock time, so a DST
 * shift must not silently move it to another hour.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** File the spec is stored in, inside the plugin's state directory. */
export const SCHEDULE_FILE = "schedule.json";
export const SCHEDULE_VERSION = 1;
/** 0 is Sunday, matching Date#getDay(). */
export const WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function scheduleError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

/**
 * Read a wall-clock time. Only 24-hour "HH:MM" is accepted; a value that cannot
 * be shown back to the user unchanged is rejected instead of guessed at.
 *
 * @param {string} raw
 * @returns {{hour: number, minute: number}|null}
 */
export function parseClock(raw) {
	if (typeof raw !== "string") return null;
	const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
	if (match === null) return null;
	return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** Render a clock time the way parseClock accepts it back. */
export function formatClock(hour, minute) {
	const h = hour < 10 ? "0" + hour : String(hour);
	const m = minute < 10 ? "0" + minute : String(minute);
	return h + ":" + m;
}

/**
 * Validate a schedule spec.
 *
 * @param {{mode?: string, at?: string, weekday?: number}} raw
 * @returns {{mode: "daily"|"weekly", at: string, weekday: number|null}|null}
 */
export function normalizeSchedule(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
	const mode = raw.mode === "daily" || raw.mode === "weekly" ? raw.mode : null;
	if (mode === null) return null;
	const clock = parseClock(raw.at);
	if (clock === null) return null;
	let weekday = null;
	if (mode === "weekly") {
		const value = typeof raw.weekday === "string" && /^[0-6]$/.test(raw.weekday.trim()) ? Number(raw.weekday) : raw.weekday;
		if (!Number.isInteger(value) || value < 0 || value > 6) return null;
		weekday = value;
	}
	return { mode: mode, at: formatClock(clock.hour, clock.minute), weekday: weekday };
}

/**
 * The first occurrence strictly after `now`.
 *
 * A schedule that has just fired must move on to the next day (or next week),
 * so the comparison is strict: an occurrence equal to `now` is skipped.
 *
 * @param {{mode: string, at: string, weekday?: number|null}} schedule
 * @param {Date} now
 * @returns {Date|null}
 */
export function nextOccurrence(schedule, now) {
	const normalized = normalizeSchedule(schedule);
	if (normalized === null) return null;
	const clock = parseClock(normalized.at);
	const from = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
	const candidate = new Date(from.getTime());
	candidate.setHours(clock.hour, clock.minute, 0, 0);
	if (normalized.mode === "weekly") {
		const delta = (normalized.weekday - candidate.getDay() + 7) % 7;
		candidate.setDate(candidate.getDate() + delta);
		if (candidate.getTime() <= from.getTime()) candidate.setDate(candidate.getDate() + 7);
	} else if (candidate.getTime() <= from.getTime()) {
		candidate.setDate(candidate.getDate() + 1);
	}
	// A DST spring-forward can make the requested wall-clock time not exist.
	// Date normalizes it to a later hour, which would silently move the user's
	// schedule; skip that day instead, so the stated time never changes.
	let guard = 0;
	while (candidate.getHours() !== clock.hour || candidate.getMinutes() !== clock.minute) {
		if (guard >= 370) return null;
		guard += 1;
		if (normalized.mode === "weekly") candidate.setDate(candidate.getDate() + 7);
		else candidate.setDate(candidate.getDate() + 1);
		candidate.setHours(clock.hour, clock.minute, 0, 0);
	}
	return candidate;
}

/** Milliseconds until the next occurrence, never negative. */
export function msUntilNext(schedule, now) {
	const next = nextOccurrence(schedule, now);
	if (next === null) return null;
	const from = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
	return Math.max(0, next.getTime() - from.getTime());
}

/** "every day at 03:00" / "every mon at 03:00", for host-side messages. */
export function describeSchedule(schedule) {
	const normalized = normalizeSchedule(schedule);
	if (normalized === null) return "";
	if (normalized.mode === "weekly") return "every " + WEEKDAY_NAMES[normalized.weekday] + " at " + normalized.at;
	return "every day at " + normalized.at;
}

/**
 * Read the stored spec. A missing or damaged file means "nothing scheduled":
 * this runs on every start, so it must never throw.
 *
 * @param {string} directory state directory
 * @returns {{mode: "daily"|"weekly", at: string, weekday: number|null}|null}
 */
export function readSchedule(directory) {
	if (typeof directory !== "string" || directory === "") return null;
	let raw;
	try {
		raw = JSON.parse(readFileSync(join(directory, SCHEDULE_FILE), "utf8"));
	} catch {
		return null;
	}
	return normalizeSchedule(raw);
}

/**
 * Store the spec, atomically: a half-written schedule file would be read back
 * as "nothing scheduled" on the next start and silently drop the user's timer.
 *
 * @param {string} directory
 * @param {{mode: string, at: string, weekday?: number|null}} schedule
 */
export function writeSchedule(directory, schedule) {
	const normalized = normalizeSchedule(schedule);
	if (normalized === null) throw scheduleError("invalid-schedule", "the schedule spec is invalid");
	const target = join(directory, SCHEDULE_FILE);
	const temp = target + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
	try {
		mkdirSync(directory, { recursive: true });
		writeFileSync(temp, JSON.stringify(Object.assign({ version: SCHEDULE_VERSION }, normalized), null, 2), "utf8");
		renameSync(temp, target);
	} catch (error) {
		try {
			rmSync(temp, { force: true });
		} catch {
			/* best effort */
		}
		throw scheduleError("schedule-write-failed", "could not store the schedule: " + (error && error.message ? error.message : String(error)));
	}
	return normalized;
}

/** Remove the stored spec; a missing file is success. */
export function clearSchedule(directory) {
	if (typeof directory !== "string" || directory === "") return false;
	try {
		rmSync(join(directory, SCHEDULE_FILE), { force: true });
		return true;
	} catch {
		return false;
	}
}
