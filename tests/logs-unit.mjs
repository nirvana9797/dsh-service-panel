/** Unit tests for the log reader: ids, tails, and the two folders it may read. */
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "dsc-logs-"));
process.env.DSH_HOME = join(root, "dsh");
process.env.LOCALAPPDATA = join(root, "local");
process.env.XDG_STATE_HOME = join(root, "state");

const { listLogs, readLog, readRestartLogByPath, MAX_LOG_BYTES, MAX_LOG_ENTRIES } = await import("../lib/logs.js");
const { logsDir, stateDir } = await import("../lib/paths.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}
function codeOf(fn) {
	try {
		fn();
		return null;
	} catch (error) {
		return error && error.code ? error.code : "no-code";
	}
}

mkdirSync(logsDir(), { recursive: true });
mkdirSync(stateDir(), { recursive: true });
check("an empty profile lists nothing", listLogs().length === 0, listLogs());

const startupName = "startup-2026-12-03.log";
const restartName = "restart-2026-12-03T10-11-12-345Z.log";
writeFileSync(join(logsDir(), startupName), "line one\nline two\nline three\n", "utf8");
writeFileSync(join(logsDir(), "state.json"), "{\"ok\":true}\n", "utf8");
writeFileSync(join(logsDir(), "notes.md"), "not a log\n", "utf8");
writeFileSync(join(logsDir(), ".hidden.log"), "hidden\n", "utf8");
writeFileSync(join(stateDir(), restartName), "helper started for pid 1 on port 18082\nrelaunched pid 2\n", "utf8");
writeFileSync(join(stateDir(), "restart-2026-12-03T10-11-12-345Z.json"), "{\"pid\":2}\n", "utf8");
writeFileSync(join(stateDir(), "history.json"), "{}\n", "utf8");

const listed = listLogs();
check("only the two known folders are listed", listed.length === 3, listed.map((entry) => entry.id));
check("harness logs keep their folder prefix", listed.some((entry) => entry.id === "harness:" + startupName), listed.map((entry) => entry.id));
check("restart logs keep theirs", listed.some((entry) => entry.id === "restart:" + restartName), listed.map((entry) => entry.id));
check("a plain data file in the state folder is ignored", listed.every((entry) => entry.name !== "history.json"));
check("a restart plan is never offered as a log", listed.every((entry) => entry.name !== "restart-2026-12-03T10-11-12-345Z.json"), listed.map((entry) => entry.name));
check("a dot file is ignored", listed.every((entry) => entry.name !== ".hidden.log"));
check("a markdown file is ignored", listed.every((entry) => entry.name !== "notes.md"));
check("a json harness log is typed as data", listed.some((entry) => entry.name === "state.json" && entry.kind === "data"), listed.map((entry) => entry.kind));

const entry = listed.find((item) => item.id === "harness:" + startupName);
check("a startup log is typed as one", entry !== undefined && entry.kind === "startup", entry);
check("the size is the file size", entry !== undefined && entry.bytes > 0, entry);
check("the modification time is ISO", entry !== undefined && Number.isFinite(Date.parse(entry.modifiedAt)), entry);

const read = readLog("harness:" + startupName);
check("the whole small log comes back", read.text === "line one\nline two\nline three\n", read.text);
check("a small log is not truncated", read.truncated === false);
check("shown bytes match the text", read.shownBytes === Buffer.byteLength(read.text, "utf8"), read.shownBytes);
check("the id round-trips", read.id === "harness:" + startupName, read.id);

const byPath = readRestartLogByPath(join(stateDir(), restartName));
check("a restart log opens by its recorded path", byPath.text.includes("relaunched pid 2"), byPath.text);
check("a restart log is typed as one", byPath.kind === "restart");
check("the path form still reports an id", byPath.id === "restart:" + restartName, byPath.id);

check("an empty id is refused", codeOf(() => readLog("")) === "invalid-log-id");
check("a non-string id is refused", codeOf(() => readLog(null)) === "invalid-log-id");
check("an unknown source is refused", codeOf(() => readLog("other:" + startupName)) === "invalid-log-id");
check("traversal is refused", codeOf(() => readLog("harness:../../secret.log")) === "invalid-log-id");
check("an absolute path is refused", codeOf(() => readLog("harness:/etc/passwd.log")) === "invalid-log-id");
check("a missing log is reported as missing", codeOf(() => readLog("harness:missing.log")) === "log-missing");
check("a path outside the state folder is refused", codeOf(() => readRestartLogByPath(join(logsDir(), restartName))) === "invalid-log-id");
check("a non-restart path is refused", codeOf(() => readRestartLogByPath(join(stateDir(), "history.json"))) === "invalid-log-id");
check("a restart plan cannot be read by path", codeOf(() => readRestartLogByPath(join(stateDir(), "restart-2026-12-03T10-11-12-345Z.json"))) === "invalid-log-id");
check("a missing restart log is missing", codeOf(() => readRestartLogByPath(join(stateDir(), "restart-2020-01-01T00-00-00-000Z.log"))) === "log-missing");

const at = function (value) {
	return new Date(value);
};
utimesSync(join(logsDir(), startupName), at("2026-12-03T10:00:00Z"), at("2026-12-03T10:00:00Z"));
utimesSync(join(logsDir(), "state.json"), at("2026-12-03T09:00:00Z"), at("2026-12-03T09:00:00Z"));
utimesSync(join(stateDir(), restartName), at("2026-12-03T11:00:00Z"), at("2026-12-03T11:00:00Z"));
utimesSync(join(stateDir(), "restart-2026-12-03T10-11-12-345Z.json"), at("2026-12-03T08:00:00Z"), at("2026-12-03T08:00:00Z"));
const ordered = listLogs();
check("the newest log comes first", ordered[0].name === restartName, ordered.map((item) => item.name));

const bigLines = [];
for (let index = 0; index < 4000; index += 1) bigLines.push("L" + String(index).padStart(5, "0") + " " + "x".repeat(50));
writeFileSync(join(logsDir(), "startup-big.log"), bigLines.join("\n") + "\n", "utf8");
const tail = readLog("harness:startup-big.log");
check("a big log is truncated", tail.truncated === true);
check("the tail is capped", tail.shownBytes <= MAX_LOG_BYTES, tail.shownBytes);
check("the tail starts on a line boundary", /^L\d{5} /.test(tail.text), tail.text.slice(0, 12));
check("the tail keeps the newest line", tail.text.trimEnd().endsWith(bigLines[bigLines.length - 1]), tail.text.slice(-16));

// A 128 KB window can begin exactly after a newline. That complete first line
// must survive instead of being mistaken for the seam's half line.
const boundaryHead = "A".repeat(MAX_LOG_BYTES - 1) + "\n";
const boundaryTail = "SECOND " + "B".repeat(80) + "\n";
writeFileSync(join(logsDir(), "startup-boundary.log"), boundaryHead + boundaryTail, "utf8");
const boundary = readLog("harness:startup-boundary.log");
check("a window starting on a line boundary keeps the whole first line", boundary.text === boundaryTail, boundary.text.slice(0, 40));
check("a boundary-aligned window is still marked truncated", boundary.truncated === true, boundary.truncated);

// A single line longer than the window has no complete line inside it. The
// reader must not return a mid-line fragment that looks like log content.
writeFileSync(join(logsDir(), "startup-oneline.log"), "Z".repeat(MAX_LOG_BYTES + 1024), "utf8");
const oneLine = readLog("harness:startup-oneline.log");
check("a window inside one long line returns no partial line", oneLine.text === "", oneLine.text.slice(0, 40));
check("an empty tail reports zero shown bytes", oneLine.shownBytes === 0, oneLine.shownBytes);

for (let index = 0; index < MAX_LOG_ENTRIES + 6; index += 1) {
	writeFileSync(join(logsDir(), "startup-" + String(index).padStart(3, "0") + ".log"), "x\n", "utf8");
}
check("the list is capped", listLogs().length === MAX_LOG_ENTRIES, listLogs().length);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("logs unit: OK (" + (4 + MAX_LOG_ENTRIES) + " files, " + MAX_LOG_BYTES + " byte tail)");
