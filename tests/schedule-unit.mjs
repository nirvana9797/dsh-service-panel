/**
 * Recurring restart schedules.
 *
 * The interesting part is not the parsing but the arithmetic: a schedule that
 * has just fired has to move to the next day (or the next week), and a weekly
 * one has to land on the requested weekday no matter which day it is set on.
 * Both are tested against fixed dates so the suite cannot flake near midnight.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const {
	WEEKDAY_NAMES,
	SCHEDULE_FILE,
	SCHEDULE_VERSION,
	parseClock,
	formatClock,
	normalizeSchedule,
	nextOccurrence,
	msUntilNext,
	describeSchedule,
	readSchedule,
	writeSchedule,
	clearSchedule
} = await import("../lib/schedule.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

// --- the clock ---------------------------------------------------------------
check("seven weekday names", WEEKDAY_NAMES.length === 7 && WEEKDAY_NAMES[0] === "sun" && WEEKDAY_NAMES[6] === "sat", WEEKDAY_NAMES);
check("the file name is stable", SCHEDULE_FILE === "schedule.json", SCHEDULE_FILE);
check("the stored format is versioned", SCHEDULE_VERSION === 1, SCHEDULE_VERSION);

check("a plain time parses", JSON.stringify(parseClock("03:00")) === JSON.stringify({ hour: 3, minute: 0 }), parseClock("03:00"));
check("a padded time parses", JSON.stringify(parseClock("23:59")) === JSON.stringify({ hour: 23, minute: 59 }), parseClock("23:59"));
check("a single digit hour parses", JSON.stringify(parseClock("9:05")) === JSON.stringify({ hour: 9, minute: 5 }), parseClock("9:05"));
check("surrounding space is trimmed", parseClock(" 07:30 ") !== null, parseClock(" 07:30 "));
check("24:00 is not a time", parseClock("24:00") === null, parseClock("24:00"));
check("25:00 is not a time", parseClock("25:00") === null, parseClock("25:00"));
check("a minute past 59 is not a time", parseClock("10:60") === null, parseClock("10:60"));
check("a missing minute is not a time", parseClock("10") === null, parseClock("10"));
check("a non string is not a time", parseClock(300) === null, parseClock(300));
check("null is not a time", parseClock(null) === null, parseClock(null));
check("formatting pads both halves", formatClock(3, 5) === "03:05", formatClock(3, 5));
check("formatting keeps two digits", formatClock(23, 59) === "23:59", formatClock(23, 59));
check("format and parse round trip", JSON.stringify(parseClock(formatClock(0, 0))) === JSON.stringify({ hour: 0, minute: 0 }), formatClock(0, 0));

// --- the spec ----------------------------------------------------------------
const daily = normalizeSchedule({ mode: "daily", at: "03:00" });
check("a daily spec normalizes", daily !== null && daily.mode === "daily" && daily.at === "03:00" && daily.weekday === null, daily);
check("a daily spec drops a stray weekday", normalizeSchedule({ mode: "daily", at: "03:00", weekday: 3 }).weekday === null, normalizeSchedule({ mode: "daily", at: "03:00", weekday: 3 }));
const weekly = normalizeSchedule({ mode: "weekly", at: "9:05", weekday: 1 });
check("a weekly spec normalizes", weekly !== null && weekly.mode === "weekly" && weekly.at === "09:05" && weekly.weekday === 1, weekly);
check("a numeric string weekday is accepted", normalizeSchedule({ mode: "weekly", at: "09:05", weekday: "5" }).weekday === 5, normalizeSchedule({ mode: "weekly", at: "09:05", weekday: "5" }));
check("a weekly spec needs a weekday", normalizeSchedule({ mode: "weekly", at: "09:05" }) === null, normalizeSchedule({ mode: "weekly", at: "09:05" }));
check("weekday 7 is refused", normalizeSchedule({ mode: "weekly", at: "09:05", weekday: 7 }) === null, normalizeSchedule({ mode: "weekly", at: "09:05", weekday: 7 }));
check("a fractional weekday is refused", normalizeSchedule({ mode: "weekly", at: "09:05", weekday: 1.5 }) === null, normalizeSchedule({ mode: "weekly", at: "09:05", weekday: 1.5 }));
check("an unknown mode is refused", normalizeSchedule({ mode: "hourly", at: "09:05" }) === null, normalizeSchedule({ mode: "hourly", at: "09:05" }));
check("a bad time is refused", normalizeSchedule({ mode: "daily", at: "9" }) === null, normalizeSchedule({ mode: "daily", at: "9" }));
check("null is refused", normalizeSchedule(null) === null, normalizeSchedule(null));
check("an array is refused", normalizeSchedule([{ mode: "daily" }]) === null, normalizeSchedule([{ mode: "daily" }]));
check("a bare string is refused", normalizeSchedule("daily 03:00") === null, normalizeSchedule("daily 03:00"));

// --- the next occurrence -----------------------------------------------------
// A Monday at noon: the daily slot has already passed, so it is tomorrow.
const mondayNoon = new Date(2026, 0, 5, 12, 0, 0, 0);
check("this is a Monday", mondayNoon.getDay() === 1, mondayNoon.getDay());
const nextDaily = nextOccurrence({ mode: "daily", at: "03:00" }, mondayNoon);
check("a passed daily slot waits for tomorrow", nextDaily instanceof Date && nextDaily.getDate() === 6 && nextDaily.getHours() === 3 && nextDaily.getMinutes() === 0, nextDaily && nextDaily.toString());
const laterDaily = nextOccurrence({ mode: "daily", at: "23:30" }, mondayNoon);
check("a later daily slot is today", laterDaily instanceof Date && laterDaily.getDate() === 5 && laterDaily.getHours() === 23 && laterDaily.getMinutes() === 30, laterDaily && laterDaily.toString());

// Exactly on the slot: the occurrence has fired, so the next one is tomorrow.
const exactlyThree = new Date(2026, 0, 5, 3, 0, 0, 0);
const strict = nextOccurrence({ mode: "daily", at: "03:00" }, exactlyThree);
check("an occurrence equal to now is skipped", strict.getDate() === 6, strict && strict.toString());

const nextMonday = nextOccurrence({ mode: "weekly", at: "03:00", weekday: 1 }, mondayNoon);
check("a passed weekly slot waits a week", nextMonday.getDate() === 12 && nextMonday.getDay() === 1 && nextMonday.getHours() === 3, nextMonday && nextMonday.toString());
const nextFriday = nextOccurrence({ mode: "weekly", at: "03:00", weekday: 5 }, mondayNoon);
check("a later weekday is this week", nextFriday.getDate() === 9 && nextFriday.getDay() === 5, nextFriday && nextFriday.toString());
const nextSunday = nextOccurrence({ mode: "weekly", at: "03:00", weekday: 0 }, mondayNoon);
check("a weekday before today wraps to next week", nextSunday.getDate() === 11 && nextSunday.getDay() === 0, nextSunday && nextSunday.toString());
const nextSameDay = nextOccurrence({ mode: "weekly", at: "23:00", weekday: 1 }, mondayNoon);
check("today's weekday with a later time is today", nextSameDay.getDate() === 5 && nextSameDay.getDay() === 1, nextSameDay && nextSameDay.toString());

// A spring-forward gap must not silently move the requested wall-clock time.
// Europe/Berlin skips 02:00-03:00 on 2026-03-29, so 02:30 does not exist that
// day. Run in a child process so the host timezone cannot make this flaky.
const scheduleModuleUrl = new URL("../lib/schedule.js", import.meta.url).href;
const dstProbe = spawnSync(process.execPath, ["--input-type=module", "-e", `
import { nextOccurrence } from ${JSON.stringify(scheduleModuleUrl)};
const daily = nextOccurrence({ mode: "daily", at: "02:30" }, new Date(2026, 2, 28, 12, 0, 0, 0));
const weekly = nextOccurrence({ mode: "weekly", at: "02:30", weekday: 0 }, new Date(2026, 2, 23, 12, 0, 0, 0));
// Re-arming on the transition day must start each future date at 02:30.
// Setting today's time first would normalize it to 03:30 and skip a valid day.
const afterGap = new Date(2026, 2, 29, 12);
const tomorrow = nextOccurrence({ mode: "daily", at: "02:30" }, afterGap);
const monday = nextOccurrence({ mode: "weekly", at: "02:30", weekday: 1 }, afterGap);
console.log(JSON.stringify({
  tomorrow: [tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()],
  monday: [monday.getDate(), monday.getHours(), monday.getMinutes()],
  daily: [daily.getFullYear(), daily.getMonth() + 1, daily.getDate(), daily.getHours(), daily.getMinutes()],
  weekly: [weekly.getFullYear(), weekly.getMonth() + 1, weekly.getDate(), weekly.getHours(), weekly.getMinutes()]
}));
`], { env: Object.assign({}, process.env, { TZ: "Europe/Berlin" }), encoding: "utf8" });
let dst = null;
try { dst = JSON.parse((dstProbe.stdout || "").trim()); } catch { /* reported below */ }
check("a spring-forward gap skips the daily slot", dst !== null && JSON.stringify(dst.daily) === JSON.stringify([2026, 3, 30, 2, 30]), { status: dstProbe.status, stderr: dstProbe.stderr, dst });
check("a spring-forward gap skips the weekly slot", dst !== null && JSON.stringify(dst.weekly) === JSON.stringify([2026, 4, 5, 2, 30]), { status: dstProbe.status, stderr: dstProbe.stderr, dst });
check("a daily plan set after the gap keeps tomorrow", dst?.tomorrow.join() === "30,2,30", dst);
check("a weekly plan set after the gap keeps Monday", dst?.monday.join() === "30,2,30", dst);

check("a bad spec has no next occurrence", nextOccurrence({ mode: "daily", at: "nope" }, mondayNoon) === null, nextOccurrence({ mode: "daily", at: "nope" }, mondayNoon));
check("an invalid clock falls back to now", nextOccurrence({ mode: "daily", at: "03:00" }, "not a date") instanceof Date, "fallback");

// Milliseconds line up with the Date above, and never go negative.
const untilDaily = msUntilNext({ mode: "daily", at: "03:00" }, mondayNoon);
check("the countdown matches the next occurrence", untilDaily === nextDaily.getTime() - mondayNoon.getTime(), untilDaily);
check("the countdown is positive", untilDaily > 0 && untilDaily <= 24 * 60 * 60 * 1000, untilDaily);
check("an invalid spec has no countdown", msUntilNext({ mode: "daily", at: "99:99" }, mondayNoon) === null, msUntilNext({ mode: "daily", at: "99:99" }, mondayNoon));

check("a daily spec is described", describeSchedule({ mode: "daily", at: "03:00" }) === "every day at 03:00", describeSchedule({ mode: "daily", at: "03:00" }));
check("a weekly spec names the day", describeSchedule({ mode: "weekly", at: "03:00", weekday: 1 }) === "every mon at 03:00", describeSchedule({ mode: "weekly", at: "03:00", weekday: 1 }));
check("an invalid spec describes as empty", describeSchedule({ mode: "nope" }) === "", describeSchedule({ mode: "nope" }));

// --- the file ----------------------------------------------------------------
const root = mkdtempSync(join(tmpdir(), "dsc-schedule-"));
check("a missing file reads as nothing scheduled", readSchedule(root) === null, readSchedule(root));
check("an empty directory name reads as nothing scheduled", readSchedule("") === null, readSchedule(""));
check("a non string directory reads as nothing scheduled", readSchedule(null) === null, readSchedule(null));

const stored = writeSchedule(root, { mode: "weekly", at: "4:15", weekday: 2 });
check("writing returns the normalized spec", stored.mode === "weekly" && stored.at === "04:15" && stored.weekday === 2, stored);
check("the file is on disk", readSchedule(root) !== null, readSchedule(root));
const rawFile = JSON.parse(readFileSync(join(root, SCHEDULE_FILE), "utf8"));
check("the file carries a version", rawFile.version === SCHEDULE_VERSION, rawFile.version);
check("the file holds the spec, not an envelope", rawFile.mode === "weekly" && rawFile.at === "04:15" && rawFile.weekday === 2, rawFile);
check("the spec survives the round trip", JSON.stringify(readSchedule(root)) === JSON.stringify({ mode: "weekly", at: "04:15", weekday: 2 }), readSchedule(root));

writeSchedule(root, { mode: "daily", at: "21:40" });
check("a second write replaces the first", JSON.stringify(readSchedule(root)) === JSON.stringify({ mode: "daily", at: "21:40", weekday: null }), readSchedule(root));
check("no temp file is left behind", readFileSync(join(root, SCHEDULE_FILE), "utf8").includes(".tmp") === false, "temp");

let invalidCode = null;
try {
	writeSchedule(root, { mode: "daily", at: "25:00" });
} catch (error) {
	invalidCode = error && error.code;
}
check("an invalid spec is refused, not stored", invalidCode === "invalid-schedule", invalidCode);
check("a refused write keeps the previous spec", readSchedule(root).at === "21:40", readSchedule(root));

// A damaged file must read as "nothing scheduled" instead of throwing: this
// runs on every start, and a corrupt file must not break the host.
writeFileSync(join(root, SCHEDULE_FILE), "{not json", "utf8");
check("a damaged file reads as nothing scheduled", readSchedule(root) === null, readSchedule(root));
writeFileSync(join(root, SCHEDULE_FILE), JSON.stringify({ mode: "hourly", at: "03:00" }), "utf8");
check("a file with an unknown mode reads as nothing scheduled", readSchedule(root) === null, readSchedule(root));
writeFileSync(join(root, SCHEDULE_FILE), JSON.stringify({ version: 1, mode: "daily", at: "03:00" }), "utf8");
check("a file written by hand still loads", readSchedule(root) !== null && readSchedule(root).at === "03:00", readSchedule(root));

check("clearing removes the file", clearSchedule(root) === true, clearSchedule(root));
check("clearing twice is harmless", clearSchedule(root) === true, clearSchedule(root));
check("nothing is scheduled after clearing", readSchedule(root) === null, readSchedule(root));
check("clearing an empty name is a no-op", clearSchedule("") === false, clearSchedule(""));
rmSync(root, { recursive: true, force: true });

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("schedule unit: OK (" + "recurring restart" + ")");
process.exit(0);
