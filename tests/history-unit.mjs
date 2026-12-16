/**
 * Unit tests for restart history and failure diagnosis.
 *
 * The history is what turns "I clicked restart and nothing happened" into a
 * named cause, so every branch that produces a diagnosis is exercised here:
 * a finished helper, an aborted helper with each stable code, a crashed helper,
 * a missing log, a failed update, and a stuck old process.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// paths.js resolves the state directory from the profile on every call, so
// pointing every platform's variable at a temp dir keeps the developer's real
// history untouched.
const root = mkdtempSync(join(tmpdir(), "dsc-history-"));
process.env.LOCALAPPDATA = root;
process.env.XDG_STATE_HOME = root;
process.env.HOME = root;
process.env.USERPROFILE = root;

const { HISTORY_MAX_PAGE, HISTORY_PAGE_SIZE, diagnose, onHistoryWrite, patchEntry, pruneRestartFiles, queryHistory, readHistory, recordEntry, settleHistory, summarizeHistory, stateDir } =
	await import("../lib/history.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const expectedStateDir = process.platform === "darwin"
	? join(root, "Library", "Application Support", "dsh-service-panel")
	: join(root, "dsh-service-panel");
check("state dir follows the user profile", stateDir() === expectedStateDir, stateDir());

function reset() {
	rmSync(join(root, "dsh-service-panel"), { recursive: true, force: true });
	mkdirSync(join(root, "dsh-service-panel"), { recursive: true });
}

/** A boot-time view: settle what the previous process left, then read. */
function bootSummary() {
	settleHistory();
	return summarizeHistory();
}

function writeLog(name, lines) {
	const dir = join(root, "dsh-service-panel");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, name);
	writeFileSync(path, lines.map((line) => (line.startsWith("[") ? line : "[" + new Date().toISOString() + "] " + line)).join("\n") + "\n", "utf8");
	return path;
}

// --- an empty history ---------------------------------------------------------
reset();
check("missing history reads as empty", readHistory().entries.length === 0, readHistory());

// --- a corrupt history is not fatal ------------------------------------------
writeFileSync(join(root, "dsh-service-panel", "history.json"), "{not json", "utf8");
check("corrupt history reads as empty", readHistory().entries.length === 0, readHistory());

// --- record then settle a successful restart ---------------------------------
reset();
const logOk = writeLog("ok.log", ["helper started for pid 1 on port 18082", "relaunched pid 2", "browser opened at http://127.0.0.1:18082/?token=x", "helper finished"]);
// The log is written first, so the entry must start strictly earlier for the
// duration to be measurable rather than a same-millisecond tie.
const okEntry = recordEntry({ id: "r1", at: new Date(Date.now() - 5000).toISOString(), action: "restart", trigger: "manual", ok: true, log: logOk });
check("recorded entry is stored", readHistory().entries.length === 1, readHistory());
check("recordEntry returns the entry", okEntry.id === "r1", okEntry);
check("the atomic write leaves no temp file behind", readdirSync(stateDir()).every((name) => !name.endsWith(".tmp")), readdirSync(stateDir()));

let summary = bootSummary();
check("finished helper settles as relaunched", summary.lastRestart.outcome === "relaunched", summary.lastRestart);
check("a success carries no diagnosis", summary.diagnosis === null, summary.diagnosis);
check("a success leaves no failure streak", summary.failureStreak === 0, summary.failureStreak);
check("a settled entry records its duration", typeof summary.lastRestart.durationMs === "number" && summary.lastRestart.durationMs >= 0, summary.lastRestart.durationMs);

// --- an aborted helper is diagnosed from its stable code ---------------------
reset();
const logAbort = writeLog("abort.log", ["helper started for pid 1 on port 18082", "aborted: [node-missing] node binary is missing: /nope"]);
recordEntry({ id: "r2", at: new Date().toISOString(), action: "restart", trigger: "manual", ok: true, log: logAbort });
summary = bootSummary();
check("aborted helper settles as failed", summary.lastRestart.outcome === "failed", summary.lastRestart);
check("the abort code is kept as the detail", summary.lastRestart.detail === "node-missing", summary.lastRestart.detail);
check("a launch path change is diagnosed", summary.diagnosis !== null && summary.diagnosis.code === "launch-path-changed", summary.diagnosis);
check("the diagnosis carries a hint", typeof summary.diagnosis.hint === "string" && summary.diagnosis.hint.length > 0, summary.diagnosis);
check("one failure is not yet a streak", summary.failureStreak === 1, summary.failureStreak);

// --- every stable abort code maps to a distinct diagnosis -------------------
const codeMap = {
	"stop-failed": "old-process-stuck",
	"node-missing": "launch-path-changed",
	"entry-missing": "launch-path-changed",
	"args-missing": "launch-path-changed",
	"cwd-missing": "working-directory-missing",
	"relaunch-failed": "relaunch-failed"
};
for (const [code, expected] of Object.entries(codeMap)) {
	check("abort code " + code + " diagnoses as " + expected, diagnose({ detail: code }).code === expected, diagnose({ detail: code }));
}

// --- a crashed helper, a missing log, and a failed update --------------------
check("a crashed helper is a relaunch failure", diagnose({ detail: "helper-crashed" }).code === "relaunch-failed", diagnose({ detail: "helper-crashed" }));
check("a missing log is an unknown outcome", diagnose({ detail: "log-missing" }).code === "outcome-unknown", diagnose({ detail: "log-missing" }));
check("a half written log is an unknown outcome", diagnose({ detail: "log-incomplete" }).code === "outcome-unknown", diagnose({ detail: "log-incomplete" }));
check("a failed update outranks the launch diagnosis", diagnose({ detail: "node-missing", updateFailed: true }).code === "update-failed", diagnose({ detail: "node-missing", updateFailed: true }));
check("an unexplained failure still gets a diagnosis", diagnose({ detail: null }).code === "restart-failed", diagnose({ detail: null }));
check("no entry means no diagnosis", diagnose(null) === null, diagnose(null));

// --- a crash is detected, not just an abort ---------------------------------
reset();
const logCrash = writeLog("crash.log", ["helper started for pid 1 on port 18082", "helper crashed: spawn ENOENT"]);
recordEntry({ id: "r3", at: new Date().toISOString(), action: "restart", ok: true, log: logCrash });
summary = bootSummary();
check("a crashed helper settles as failed", summary.lastRestart.outcome === "failed", summary.lastRestart);
check("a crash is reported as helper-crashed", summary.lastRestart.detail === "helper-crashed", summary.lastRestart.detail);

// --- a log that never finished ----------------------------------------------
reset();
const logPartial = writeLog("partial.log", ["helper started for pid 1 on port 18082", "old process 1 is gone after 900ms"]);
recordEntry({ id: "r4", at: new Date().toISOString(), action: "restart", ok: true, log: logPartial });
summary = bootSummary();
check("a half written log settles as unknown", summary.lastRestart.outcome === "unknown", summary.lastRestart);
check("a half written log explains itself", summary.lastRestart.detail === "log-incomplete", summary.lastRestart.detail);

// --- a missing log -----------------------------------------------------------
reset();
recordEntry({ id: "r5", at: new Date().toISOString(), action: "restart", ok: true, log: join(root, "dsh-service-panel", "absent.log") });
summary = bootSummary();
check("a missing log settles as unknown", summary.lastRestart.outcome === "unknown", summary.lastRestart);
check("a missing log is named", summary.lastRestart.detail === "log-missing", summary.lastRestart.detail);

// --- an update failure is flagged on the entry ------------------------------
reset();
const logUpdate = writeLog("update.log", ["helper started for pid 1 on port 18082", "installing @deepseek-ai/dsh@9.9.9", "update failed (code 1): boom", "aborted: [relaunch-failed] relaunch failed: boom"]);
recordEntry({ id: "r6", at: new Date().toISOString(), action: "restart", ok: true, update: "9.9.9", log: logUpdate });
summary = bootSummary();
check("an update failure is recorded on the entry", summary.lastRestart.updateFailed === true, summary.lastRestart);
check("an update failure wins the diagnosis", summary.diagnosis.code === "update-failed", summary.diagnosis);

// --- a successful rollback still reports the failed update -----------------
reset();
const logRollback = writeLog("rollback.log", ["helper started for pid 1 on port 18082", "installing @deepseek-ai/dsh@9.9.9", "update failed (code 1): boom", "auto rollback started", "auto rollback finished", "helper finished"]);
recordEntry({ id: "r7", at: new Date().toISOString(), action: "restart", ok: true, update: "9.9.9", log: logRollback });
summary = bootSummary();
check("a rolled-back update settles as relaunched", summary.lastRestart.outcome === "relaunched", summary.lastRestart);
check("a rolled-back update keeps its flags", summary.lastRestart.updateFailed === true && summary.lastRestart.rolledBack === true, summary.lastRestart);
check("a rolled-back update still gets a diagnosis", summary.diagnosis !== null && summary.diagnosis.code === "update-rolled-back", summary.diagnosis);

// --- a failed rollback is reported honestly ----------------------------------
reset();
const logRollbackFail = writeLog("rollback-fail.log", ["helper started for pid 1 on port 18082", "installing @deepseek-ai/dsh@9.9.9", "update failed (code 1): boom", "auto rollback started", "auto rollback failed: the restored version could not start: boom"]);
recordEntry({ id: "r8", at: new Date().toISOString(), action: "restart", ok: true, update: "9.9.9", log: logRollbackFail });
summary = bootSummary();
check("a failed rollback is not reported as recovered", summary.lastRestart.outcome === "failed", summary.lastRestart);
check("a failed rollback keeps its detail", summary.lastRestart.detail === "rollback-failed", summary.lastRestart);
check("a failed rollback marks the flag", summary.lastRestart.rollbackFailed === true, summary.lastRestart);
check("a failed rollback gets its own diagnosis", summary.diagnosis !== null && summary.diagnosis.code === "rollback-failed", summary.diagnosis);

// --- a stop settles as stopped ----------------------------------------------
reset();
recordEntry({ id: "s1", at: new Date().toISOString(), action: "stop", trigger: "manual", ok: true });
summary = bootSummary();
check("a stop settles as stopped", summary.entries[0].outcome === "stopped", summary.entries[0]);
check("a stop is not a restart", summary.lastRestart === null, summary.lastRestart);

// --- patchEntry marks a cancelled schedule ----------------------------------
reset();
recordEntry({ id: "s2", at: new Date().toISOString(), action: "stop", ok: true, mode: "delay", dueAt: new Date().toISOString() });
const patched = patchEntry("s2", { outcome: "cancelled", detail: null });
check("patchEntry finds the entry", patched !== null && patched.outcome === "cancelled", patched);
check("patchEntry persists", readHistory().entries[0].outcome === "cancelled", readHistory().entries[0]);
check("patching an unknown id changes nothing", patchEntry("nope", { outcome: "cancelled" }) === null);

// --- a scheduled restart keeps its due time in the projection ---------------
reset();
const dueTime = new Date(Date.now() + 60000).toISOString();
recordEntry({ id: "r9", at: new Date().toISOString(), action: "restart", trigger: "manual", ok: true, dueAt: dueTime, log: writeLog("due.log", ["helper started for pid 1 on port 18082", "helper finished"]) });
summary = bootSummary();
check("a scheduled restart keeps its due time", summary.entries[0].dueAt === dueTime, summary.entries[0]);

// --- a failure streak needs consecutive failures ----------------------------
reset();
const logFail = writeLog("fail.log", ["helper started for pid 1 on port 18082", "aborted: [stop-failed] could not stop pid 1"]);
for (const id of ["f1", "f2", "f3"]) {
	recordEntry({ id: id, at: new Date().toISOString(), action: "restart", ok: true, log: logFail });
}
summary = bootSummary();
check("three failures in a row are a streak", summary.failureStreak === 3, summary.failureStreak);
check("a streak still shows the diagnosis", summary.diagnosis !== null && summary.diagnosis.code === "old-process-stuck", summary.diagnosis);

// --- the public projection never leaks internal fields ----------------------
const entryKeys = Object.keys(summary.entries[0]).sort();
const allowed = ["id", "at", "action", "trigger", "ok", "errorCode", "outcome", "detail", "settledAt", "durationMs", "port", "version", "update", "fromVersion", "returnTo", "dueAt", "log", "updateFailed", "rolledBack", "rollbackFailed"].sort();
check("the projection is a whitelist", entryKeys.join(",") === allowed.join(","), entryKeys);

// --- newest first, capped ----------------------------------------------------
reset();
for (let index = 0; index < 14; index += 1) {
	recordEntry({ id: "e" + index, at: new Date(Date.now() + index).toISOString(), action: "stop", ok: true });
}
summary = bootSummary();
check("the projection is capped at ten", summary.entries.length === 10, summary.entries.length);
check("the projection is newest first", summary.entries[0].id === "e13", summary.entries[0].id);

// --- the rollback offer outlives the ten-entry projection -------------------
reset();
recordEntry({ id: "u1", at: new Date(Date.now() - 30 * 60000).toISOString(), action: "restart", trigger: "manual", ok: true, outcome: "relaunched", update: "0.5.0", fromVersion: "0.4.0" });
for (let index = 0; index < 12; index += 1) {
	recordEntry({ id: "later-" + index, at: new Date(Date.now() - (20 - index) * 60000).toISOString(), action: "stop", trigger: "manual", ok: true, outcome: "stopped" });
}
summary = summarizeHistory();
check("twelve later actions still cap the projection", summary.entries.length === 10, summary.entries.length);
check("an update older than the projection is kept for rollback", summary.updates.length === 1 && summary.updates[0].fromVersion === "0.4.0" && summary.updates[0].update === "0.5.0", summary.updates);

// --- a bracketed log tag is not a timestamp --------------------------------
reset();
const logTag = writeLog("tag.log", ["helper started for pid 1 on port 18082", "[llm-deepseek-api-key] model listing skipped", "relaunched pid 2", "helper finished"]);
recordEntry({ id: "t1", at: new Date(Date.now() - 5000).toISOString(), action: "restart", ok: true, log: logTag });
summary = bootSummary();
check("a bracketed tag is not taken as the settle time", summary.lastRestart.settledAt !== "llm-deepseek-api-key", summary.lastRestart.settledAt);
check("the settle time is a real timestamp", Number.isFinite(Date.parse(summary.lastRestart.settledAt)), summary.lastRestart.settledAt);
check("a tag line still settles the duration", typeof summary.lastRestart.durationMs === "number", summary.lastRestart.durationMs);

// --- the harness keeps writing to the same log after the restart ------------
// The relaunched process inherits the helper log as its stdout, so the file can
// be days old by the time this process settles it. The restart ends at the
// helper's own marker, not at the last line in that file.
reset();
const lateStart = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
const lateEnd = new Date(lateStart.getTime() + 42000);
const latePath = join(root, "dsh-service-panel", "late.log");
writeFileSync(
	latePath,
	[
		"[" + lateStart.toISOString() + "] helper started for pid 1 on port 18082",
		"[" + lateEnd.toISOString() + "] helper finished",
		"[" + new Date(Date.now() - 60000).toISOString() + "] request handled in 12ms"
	].join("\n") + "\n",
	"utf8"
);
recordEntry({ id: "l1", at: lateStart.toISOString(), action: "restart", ok: true, log: latePath });
summary = bootSummary();
check("later stdout does not stretch a restart", summary.lastRestart.durationMs === 42000, summary.lastRestart.durationMs);
check("the settle time is the helper's own marker", summary.lastRestart.settledAt === lateEnd.toISOString(), summary.lastRestart.settledAt);

// An abort is the end too, even when the service kept logging afterwards.
reset();
const abortStart = new Date(Date.now() - 2 * 60 * 60 * 1000);
const abortEnd = new Date(abortStart.getTime() + 8000);
const abortPath = join(root, "dsh-service-panel", "abort-tail.log");
writeFileSync(
	abortPath,
	[
		"[" + abortStart.toISOString() + "] helper started for pid 1 on port 18082",
		"[" + abortEnd.toISOString() + "] aborted: [stop-failed] could not stop pid 1",
		"[" + new Date().toISOString() + "] unrelated late line"
	].join("\n") + "\n",
	"utf8"
);
recordEntry({ id: "l2", at: abortStart.toISOString(), action: "restart", ok: true, log: abortPath });
summary = bootSummary();
check("an abort keeps its own end time", summary.lastRestart.settledAt === abortEnd.toISOString(), summary.lastRestart.settledAt);
check("an abort keeps its short duration", summary.lastRestart.durationMs === 8000, summary.lastRestart.durationMs);

// --- an entry poisoned by an older build is settled again ------------------
reset();
const logHeal = writeLog("heal.log", ["helper started for pid 1 on port 18082", "relaunched pid 2", "helper finished"]);
const state = readHistory();
state.entries.push({ id: "h1", at: new Date(Date.now() - 5000).toISOString(), action: "restart", ok: true, log: logHeal, outcome: "relaunched", settledAt: "llm-deepseek-api-key", durationMs: null });
writeFileSync(join(root, "dsh-service-panel", "history.json"), JSON.stringify(state, null, 2), "utf8");
summary = bootSummary();
check("a poisoned settle time is replaced", summary.lastRestart.settledAt !== "llm-deepseek-api-key", summary.lastRestart.settledAt);
check("a healed entry gains its duration", typeof summary.lastRestart.durationMs === "number", summary.lastRestart.durationMs);

// --- a live process never settles its own pending entries -------------------
reset();
const future = new Date(Date.now() + 60000).toISOString();
recordEntry({ id: "p1", at: new Date().toISOString(), action: "stop", ok: true, mode: "delay", dueAt: future });
summary = summarizeHistory();
check("a pending scheduled stop stays pending while the process runs", summary.entries[0].outcome === null, summary.entries[0]);
const liveLog = writeLog("live.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "p2", at: new Date().toISOString(), action: "restart", ok: true, log: liveLog });
summary = summarizeHistory();
check("a restart in flight is not settled from a half-written log", summary.lastRestart.outcome === null, summary.lastRestart);
summary = bootSummary();
const byId = {};
for (const entry of summary.entries) byId[entry.id] = entry;
check("an unfired scheduled stop is cancelled at boot", byId.p1.outcome === "cancelled" && byId.p1.detail === "never-fired", byId.p1);
check("a half-written log is unknown at boot", byId.p2.outcome === "unknown" && byId.p2.detail === "log-incomplete", byId.p2);

// --- a live helper keeps its entry open until it finishes -------------------
reset();
const logLiveHelper = writeLog("live-helper.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "p4", at: new Date().toISOString(), action: "restart", ok: true, log: logLiveHelper, helperPid: process.pid });
summary = bootSummary();
check("a live helper defers settlement", summary.lastRestart.outcome === null, summary.lastRestart);

// A restarts-only pass never touches scheduled stops recorded by the same boot.
reset();
recordEntry({ id: "p5", at: new Date().toISOString(), action: "stop", ok: true, mode: "delay", dueAt: new Date(Date.now() + 60000).toISOString() });
const logLiveAgain = writeLog("live-again.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "p6", at: new Date().toISOString(), action: "restart", ok: true, log: logLiveAgain, helperPid: process.pid });
settleHistory({ restartsOnly: true });
const rawLive = readHistory();
const liveById = {};
for (const entry of rawLive.entries) liveById[entry.id] = entry;
check("restarts-only leaves a scheduled stop pending", !liveById.p5.outcome, liveById.p5);
check("restarts-only still skips a live helper", !liveById.p6.outcome, liveById.p6);

// Once the helper is gone, the same half-written log settles as unknown.
reset();
const logDeadHelper = writeLog("dead-helper.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "p7", at: new Date().toISOString(), action: "restart", ok: true, log: logDeadHelper, helperPid: 999999 });
summary = bootSummary();
check("a dead helper lets the log settle", summary.lastRestart.outcome === "unknown" && summary.lastRestart.detail === "log-incomplete", summary.lastRestart);

// A pid can be reused long after the helper died: an ancient entry must settle
// from its log instead of staying pending on the strength of an unrelated pid.
reset();
const logStale = writeLog("stale.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "p8", at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(), action: "restart", ok: true, log: logStale, helperPid: process.pid });
summary = bootSummary();
check("an ancient entry settles even when its pid was reused", summary.lastRestart.outcome === "unknown" && summary.lastRestart.detail === "log-incomplete", summary.lastRestart);

// --- a fired scheduled stop settles as stopped ------------------------------
reset();
recordEntry({ id: "p3", at: new Date(Date.now() - 5000).toISOString(), action: "stop", ok: true, mode: "delay", dueAt: new Date().toISOString(), firedAt: new Date().toISOString() });
summary = bootSummary();
check("a scheduled stop that fired settles as stopped", summary.entries[0].outcome === "stopped", summary.entries[0]);

// --- old restart plans are pruned, unrelated files are kept -----------------
reset();
const statePath = join(root, "dsh-service-panel");
const oldPlan = join(statePath, "restart-old.json");
const oldLog = join(statePath, "restart-old.log");
const newPlan = join(statePath, "restart-new.json");
const keepFile = join(statePath, "history.json");
writeFileSync(oldPlan, "{}", "utf8");
writeFileSync(oldLog, "", "utf8");
writeFileSync(newPlan, "{}", "utf8");
writeFileSync(keepFile, "{}", "utf8");
const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
utimesSync(oldPlan, eightDaysAgo, eightDaysAgo);
utimesSync(oldLog, eightDaysAgo, eightDaysAgo);
const pruned = pruneRestartFiles(statePath, 7 * 24 * 60 * 60 * 1000);
check("old restart plans are pruned", pruned === 2, pruned);
check("a recent restart plan is kept", existsSync(newPlan), newPlan);
check("the history file is never pruned", existsSync(keepFile), keepFile);

// --- restart logs are trimmed by size, not only by age ----------------------
reset();
const sizeDir = join(root, "dsh-service-panel");
const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
for (let index = 0; index < 6; index += 1) {
	const name = "restart-size-" + index + ".log";
	writeFileSync(join(sizeDir, name), "x".repeat(400), "utf8");
	const at = new Date(twoHoursAgo.getTime() + index * 1000);
	utimesSync(join(sizeDir, name), at, at);
}
const trimmed = pruneRestartFiles(sizeDir, 7 * 24 * 60 * 60 * 1000, 1000);
check("old restart logs are trimmed to the byte budget", trimmed === 4, trimmed);
const survivingLogs = readdirSync(sizeDir).filter((name) => name.startsWith("restart-size-")).sort();
check("the newest restart logs survive the size trim", survivingLogs.join(",") === "restart-size-4.log,restart-size-5.log", survivingLogs);

// A crash loop can write several logs within the hour; none may be deleted early,
// because one of them may still belong to a process that has just exited.
reset();
for (let index = 0; index < 5; index += 1) {
	const name = "restart-fresh-" + index + ".log";
	writeFileSync(join(sizeDir, name), "y".repeat(400), "utf8");
	const at = new Date(Date.now() - (5 - index) * 60 * 1000);
	utimesSync(join(sizeDir, name), at, at);
}
check("a log written in the last hour is never trimmed", pruneRestartFiles(sizeDir, 7 * 24 * 60 * 60 * 1000, 100) === 0, readdirSync(sizeDir));

// --- the browsable page: filters, paging and stats --------------------------
reset();
const pageEntries = [
	{ id: "e1", at: new Date(Date.now() - 6000).toISOString(), action: "restart", trigger: "manual", ok: true, outcome: "relaunched", durationMs: 1000 },
	{ id: "e2", at: new Date(Date.now() - 5000).toISOString(), action: "restart", trigger: "watchdog", ok: true, outcome: "failed", detail: "relaunch-failed", durationMs: 3000 },
	{ id: "e3", at: new Date(Date.now() - 4000).toISOString(), action: "stop", trigger: "manual", ok: true, outcome: "stopped", durationMs: 500 },
	{ id: "e4", at: new Date(Date.now() - 3000).toISOString(), action: "restart", trigger: "manual", ok: true, outcome: "cancelled" },
	{ id: "e5", at: new Date(Date.now() - 2000).toISOString(), action: "restart", trigger: "manual", ok: true, outcome: "unknown" },
	{ id: "e6", at: new Date(Date.now() - 1000).toISOString(), action: "stop", trigger: "manual", ok: true, outcome: null }
];
writeFileSync(join(root, "dsh-service-panel", "history.json"), JSON.stringify({ version: 1, entries: pageEntries }), "utf8");

const page = queryHistory({});
check("a page defaults to twenty", page.limit === HISTORY_PAGE_SIZE && page.limit === 20, page.limit);
check("a page holds every entry when they fit", page.entries.length === 6, page.entries.length);
check("a page is newest first", page.entries.map((entry) => entry.id).join(",") === "e6,e5,e4,e3,e2,e1", page.entries.map((entry) => entry.id));
check("a page reports the filtered total", page.total === 6, page.total);
check("a page reports the unfiltered total", page.allTotal === 6, page.allTotal);
check("a full page has no more", page.hasMore === false, page.hasMore);
check("the page starts at the first entry", page.offset === 0, page.offset);

check("the stats count successes by outcome", page.stats.ok === 2, page.stats);
check("an accepted but failed restart is not a success", page.stats.failed === 1, page.stats);
check("the stats count cancellations", page.stats.cancelled === 1, page.stats);
check("the stats count unknown results", page.stats.unknown === 1, page.stats);
check("the stats count pending entries", page.stats.pending === 1, page.stats);
check("the average covers restarts only", page.stats.averageMs === 2000, page.stats.averageMs);
check("a stop's idle hours stay out of the average", page.stats.averageMs !== 1500, "the 500 ms stop must not dilute it");
check("the stats name the newest entry", page.stats.lastAt === pageEntries[5].at, page.stats.lastAt);

const okPage = queryHistory({ outcome: "ok" });
check("the ok filter keeps successes", okPage.entries.map((entry) => entry.id).join(",") === "e3,e1", okPage.entries.map((entry) => entry.id));
check("the ok filter narrows the total", okPage.total === 2 && okPage.allTotal === 6, okPage);
check("the ok filter narrows the stats", okPage.stats.failed === 0 && okPage.stats.ok === 2, okPage.stats);
check("the failed filter keeps failures", queryHistory({ outcome: "failed" }).entries.map((entry) => entry.id).join(",") === "e2", queryHistory({ outcome: "failed" }).entries);
check("the failed filter averages only its page", queryHistory({ outcome: "failed" }).stats.averageMs === 3000, queryHistory({ outcome: "failed" }).stats);
check("the cancelled filter keeps cancellations", queryHistory({ outcome: "cancelled" }).entries.map((entry) => entry.id).join(",") === "e4", queryHistory({ outcome: "cancelled" }).entries);
check("the unknown filter keeps unknown results", queryHistory({ outcome: "unknown" }).entries.map((entry) => entry.id).join(",") === "e5", queryHistory({ outcome: "unknown" }).entries);
check("the pending filter keeps open entries", queryHistory({ outcome: "pending" }).entries.map((entry) => entry.id).join(",") === "e6", queryHistory({ outcome: "pending" }).entries);
check("an unknown filter is ignored", queryHistory({ outcome: "nightly" }).total === 6, queryHistory({ outcome: "nightly" }).total);
check("the action filter keeps stops", queryHistory({ action: "stop" }).entries.map((entry) => entry.id).join(",") === "e6,e3", queryHistory({ action: "stop" }).entries);
check("an unknown action is ignored", queryHistory({ action: "install" }).total === 6, queryHistory({ action: "install" }).total);
check("filters combine", queryHistory({ action: "restart", outcome: "failed" }).entries.map((entry) => entry.id).join(",") === "e2", queryHistory({ action: "restart", outcome: "failed" }).entries);

const firstPage = queryHistory({ limit: 2 });
check("a page honours its size", firstPage.entries.map((entry) => entry.id).join(",") === "e6,e5", firstPage.entries.map((entry) => entry.id));
check("a short page reports more", firstPage.hasMore === true, firstPage.hasMore);
const lastPage = queryHistory({ limit: 2, offset: 4 });
check("an offset walks the list", lastPage.entries.map((entry) => entry.id).join(",") === "e2,e1", lastPage.entries.map((entry) => entry.id));
check("the last page reports no more", lastPage.hasMore === false, lastPage.hasMore);
check("an offset keeps the filtered total", lastPage.total === 6, lastPage.total);
const pastEnd = queryHistory({ limit: 2, offset: 99 });
check("an offset past the end is empty", pastEnd.entries.length === 0 && pastEnd.hasMore === false, pastEnd);

check("a zero limit falls back to the page size", queryHistory({ limit: 0 }).limit === 20, queryHistory({ limit: 0 }).limit);
check("a limit is capped", queryHistory({ limit: 500 }).limit === HISTORY_MAX_PAGE, queryHistory({ limit: 500 }).limit);
check("a junk limit falls back", queryHistory({ limit: "abc" }).limit === 20, queryHistory({ limit: "abc" }).limit);
check("a negative offset starts at the first entry", queryHistory({ offset: -5 }).offset === 0, queryHistory({ offset: -5 }).offset);
check("no options is the same as an empty page request", queryHistory().total === 6 && queryHistory(null).limit === 20, queryHistory().total);

reset();
const emptyPage = queryHistory({});
check("an empty history pages as empty", emptyPage.total === 0 && emptyPage.entries.length === 0 && emptyPage.allTotal === 0, emptyPage);
check("an empty history has no average", emptyPage.stats.averageMs === null, emptyPage.stats);
check("an empty history names no last entry", emptyPage.stats.lastAt === null, emptyPage.stats);

// Reading a page must not settle anything: a live restart stays open.
reset();
const pageLog = writeLog("page.log", ["helper started for pid 1 on port 18082", "relaunched pid 2", "helper finished"]);
recordEntry({ id: "open1", at: new Date().toISOString(), action: "restart", ok: true, log: pageLog, helperPid: process.pid });
const stillOpen = queryHistory({ outcome: "pending" });
check("a page shows a live restart as pending", stillOpen.entries.length === 1 && stillOpen.entries[0].id === "open1", stillOpen.entries);
check("a page never settles its own entries", readHistory().entries[0].outcome === undefined, readHistory().entries[0]);

// --- the settle read cache follows the log file ------------------------------
reset();
const logCachePath = writeLog("cache.log", ["helper started for pid 1 on port 18082"]);
recordEntry({ id: "cache1", at: new Date().toISOString(), action: "restart", ok: true, log: logCachePath, helperPid: process.pid });
let cacheSummary = bootSummary();
check("a live helper leaves the cached read pending", cacheSummary.lastRestart.outcome === null, cacheSummary.lastRestart);
writeFileSync(logCachePath, readFileSync(logCachePath, "utf8") + "[" + new Date().toISOString() + "] helper finished\n", "utf8");
cacheSummary = bootSummary();
check("the log cache notices appended bytes", cacheSummary.lastRestart.outcome === "relaunched", cacheSummary.lastRestart);

// --- a history write reaches the invalidation listener ---------------------
let historyWrites = 0;
onHistoryWrite(function () { historyWrites += 1; });
recordEntry({ id: "cache2", at: new Date().toISOString(), action: "stop", ok: true });
check("a history write reaches the invalidation listener", historyWrites === 1, historyWrites);
onHistoryWrite(null);

rmSync(root, { recursive: true, force: true });

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("history unit: OK");
