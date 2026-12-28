/**
 * Unit tests for the self check probes.
 *
 * Every probe answers one question a user would otherwise have to answer with a
 * shell: is this version supported, can the state folder be written, does the
 * helper exist, is the port still ours, is there room for an update. The tests
 * pin the status of each answer, because the panel colours and words the rows
 * straight from it: a fail that should be a warn would tell the user something
 * is broken when it is not.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const {
	HOST_NODE_RANGE,
	MIN_FREE_BYTES,
	MIN_NODE_MAJOR,
	WARN_FREE_BYTES,
	diskCheck,
	fileCheck,
	historyCheck,
	hostNodeRequirement,
	logsDirCheck,
	majorOf,
	nodeCheck,
	portCheck,
	prefsCheck,
	runSelfCheck,
	stateDirCheck
} = await import("../lib/self-check.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const root = mkdtempSync(join(tmpdir(), "dsc-self-check-"));
const helper = join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "relaunch-helper.mjs");

// --- version parsing ---------------------------------------------------------
check("a v-prefixed version is parsed", majorOf("v20.11.1") === 20, majorOf("v20.11.1"));
check("a bare major is parsed", majorOf("20") === 20, majorOf("20"));
check("a two-part version is parsed", majorOf("22.3") === 22, majorOf("22.3"));
check("junk is not a version", majorOf("nonsense") === null, majorOf("nonsense"));
check("a non-string is not a version", majorOf(20) === null, majorOf(20));

check("the supported major is pinned", MIN_NODE_MAJOR === 20, MIN_NODE_MAJOR);
check("the fail threshold is under the warn threshold", MIN_FREE_BYTES < WARN_FREE_BYTES, [MIN_FREE_BYTES, WARN_FREE_BYTES]);

// --- node --------------------------------------------------------------------
const currentNode = nodeCheck(process.version, MIN_NODE_MAJOR);
check("the running node passes", currentNode.status === "pass", currentNode);
check("the node row keeps the version", currentNode.detail === process.version, currentNode.detail);
const oldNode = nodeCheck("v18.19.0", 20);
check("an old node fails", oldNode.status === "fail", oldNode);
check("an old node names the minimum", oldNode.error === "too-old" && oldNode.minimum === 20, oldNode);
const junkNode = nodeCheck("nonsense", 20);
check("an unreadable version only warns", junkNode.status === "warn" && junkNode.error === "unparsable", junkNode);
check("a missing version only warns", nodeCheck(undefined, 20).status === "warn", nodeCheck(undefined, 20));
check("the default minimum applies when none is given", nodeCheck("v19.0.0").status === "fail", nodeCheck("v19.0.0"));
check("a host-0.3 floor of 24 fails node 22", nodeCheck("v22.14.0", 24).status === "fail", nodeCheck("v22.14.0", 24));
check("node 24 passes the host-0.3 floor", nodeCheck("v24.22.3", 24).status === "pass", nodeCheck("v24.22.3", 24));

// dsh 0.3 and 0.4 require ^24.22.3 || >=26.13.1; the self-check uses that
// exact range so 24.0–24.22.2 and the unsupported 25.x line both fail.
check("the host node range is pinned", HOST_NODE_RANGE === "^24.22.3 || >=26.13.1", HOST_NODE_RANGE);
check("a dsh 0.4 host carries the node range", hostNodeRequirement("0.4.0-rc.1") === HOST_NODE_RANGE, hostNodeRequirement("0.4.0-rc.1"));
check("a dsh 0.3 host carries the node range", hostNodeRequirement("0.3.0-rc.5") === HOST_NODE_RANGE, hostNodeRequirement("0.3.0-rc.5"));
check("an older host keeps the legacy floor", hostNodeRequirement("0.2.2-rc.5") === null, hostNodeRequirement("0.2.2-rc.5"));
check("an unreadable host version keeps the legacy floor", hostNodeRequirement("nonsense") === null && hostNodeRequirement(undefined) === null, hostNodeRequirement("nonsense"));
const rangePass = nodeCheck("v24.22.3", HOST_NODE_RANGE);
check("node 24.22.3 passes the host range", rangePass.status === "pass", rangePass);
const rangeOld = nodeCheck("v24.22.2", HOST_NODE_RANGE);
check("node 24.22.2 fails the host range", rangeOld.status === "fail" && rangeOld.error === "range" && rangeOld.minimum === HOST_NODE_RANGE, rangeOld);
const rangeOdd = nodeCheck("v25.9.0", HOST_NODE_RANGE);
check("node 25 fails the host range", rangeOdd.status === "fail" && rangeOdd.error === "range", rangeOdd);
check("node 26.13.1 passes the host range", nodeCheck("v26.13.1", HOST_NODE_RANGE).status === "pass", nodeCheck("v26.13.1", HOST_NODE_RANGE));
check("node 26.13.0 fails the host range", nodeCheck("v26.13.0", HOST_NODE_RANGE).status === "fail", nodeCheck("v26.13.0", HOST_NODE_RANGE));
const rangeJunk = nodeCheck("nonsense", HOST_NODE_RANGE);
check("an unparsable version only warns under a range", rangeJunk.status === "warn" && rangeJunk.error === "unparsable", rangeJunk);

// --- a file the next launch needs -------------------------------------------
check("an existing file passes", fileCheck("helper", helper).status === "pass", fileCheck("helper", helper));
const missingFile = fileCheck("helper", join(root, "nope.mjs"));
check("a missing file fails", missingFile.status === "fail" && missingFile.error === "missing", missingFile);
check("an empty path fails", fileCheck("helper", "").status === "fail", fileCheck("helper", ""));
check("a check keeps its own id", fileCheck("node-binary", helper).id === "node-binary", fileCheck("node-binary", helper));

// --- the state directory is proven writable ----------------------------------
const state = join(root, "state");
const stateResult = stateDirCheck(state);
check("a new state directory passes", stateResult.status === "pass", stateResult);
check("the state directory is created", existsSync(state), state);
check("the probe file is removed again", readdirSync(state).filter((name) => name.startsWith(".self-check-")).length === 0, readdirSync(state));
check("the state row keeps the path", stateResult.detail === state, stateResult.detail);

const blocked = join(root, "blocked");
writeFileSync(blocked, "not a directory", "utf8");
const blockedResult = stateDirCheck(blocked);
check("a file in the directory slot fails", blockedResult.status === "fail", blockedResult);
check("the failure keeps the system code", blockedResult.error === "EEXIST", blockedResult);
check("an empty state path fails", stateDirCheck("").status === "fail", stateDirCheck(""));

// --- the host log folder is read only ---------------------------------------
const missingLogs = logsDirCheck(join(root, "no-logs"));
check("a missing log folder only warns", missingLogs.status === "warn" && missingLogs.error === "missing", missingLogs);
check("a missing log folder counts zero", missingLogs.count === 0, missingLogs.count);

const logs = join(root, "logs");
mkdirSync(logs, { recursive: true });
writeFileSync(join(logs, "startup-1.log"), "a\n", "utf8");
writeFileSync(join(logs, "startup-2.LOG"), "b\n", "utf8");
writeFileSync(join(logs, "notes.txt"), "c\n", "utf8");
const logsResult = logsDirCheck(logs);
check("an existing log folder passes", logsResult.status === "pass", logsResult);
check("only log files are counted", logsResult.count === 2, logsResult.count);
check("the log row keeps the path", logsResult.detail === logs, logsResult.detail);

// --- the port every link points at ------------------------------------------
const port = portCheck(18082, "http://127.0.0.1:18082");
check("a live port passes", port.status === "pass", port);
check("the port row keeps the origin", port.origin === "http://127.0.0.1:18082", port.origin);
check("a port without an origin fails", portCheck(18082, "").error === "no-origin", portCheck(18082, ""));
check("a zero port fails", portCheck(0, "http://127.0.0.1:1").error === "missing", portCheck(0, "http://127.0.0.1:1"));
check("an out of range port fails", portCheck(70000, "http://127.0.0.1:1").status === "fail", portCheck(70000, "http://127.0.0.1:1"));
check("a missing port fails", portCheck(null, "http://127.0.0.1:1").status === "fail", portCheck(null, "http://127.0.0.1:1"));

// --- history and preferences -------------------------------------------------
const noHistory = historyCheck(join(root, "empty-state"));
check("a missing history passes", noHistory.status === "pass", noHistory);
check("a missing history is flagged as such", noHistory.missing === true, noHistory);

const historyDir = join(root, "with-history");
mkdirSync(historyDir, { recursive: true });
writeFileSync(join(historyDir, "history.json"), JSON.stringify({ version: 1, entries: [{ id: "a" }, { id: "b" }, { id: "c" }] }), "utf8");
const historyResult = historyCheck(historyDir);
check("a readable history passes", historyResult.status === "pass", historyResult);
check("the history row counts entries", historyResult.count === 3, historyResult.count);

writeFileSync(join(historyDir, "settings.json"), JSON.stringify({ version: 1, channel: "rc", pin: null }), "utf8");
check("readable preferences pass", prefsCheck(historyDir).status === "pass", prefsCheck(historyDir));

const corruptDir = join(root, "corrupt");
mkdirSync(corruptDir, { recursive: true });
writeFileSync(join(corruptDir, "history.json"), "{not json", "utf8");
writeFileSync(join(corruptDir, "settings.json"), "{not json", "utf8");
const corruptHistory = historyCheck(corruptDir);
check("a corrupt history only warns", corruptHistory.status === "warn" && corruptHistory.error === "corrupt", corruptHistory);
const corruptPrefs = prefsCheck(corruptDir);
check("corrupt preferences only warn", corruptPrefs.status === "warn" && corruptPrefs.corrupt === true, corruptPrefs);

// --- disk space --------------------------------------------------------------
const disk = diskCheck(state);
check("disk space is measured or excused", disk.status === "pass" || disk.status === "warn", disk);
if (disk.status === "pass") check("a measured disk reports bytes", typeof disk.bytes === "number" && disk.bytes > 0, disk.bytes);
check("a disk check without a directory warns", diskCheck("").status === "warn", diskCheck(""));

// --- the whole report --------------------------------------------------------
const full = runSelfCheck({
	stateDir: state,
	logsDir: logs,
	nodeVersion: process.version,
	nodeBinary: process.execPath,
	helperPath: helper,
	port: 18082,
	origin: "http://127.0.0.1:18082",
	minimumMajor: MIN_NODE_MAJOR
});
const ids = full.checks.map((entry) => entry.id);
const expectedIds = ["node", "node-binary", "helper", "state-dir", "logs-dir", "port", "history", "prefs", "disk"];
check("the report keeps the documented order", ids.join(",") === expectedIds.join(","), ids);
check("every check has a status", full.checks.every((entry) => entry.status === "pass" || entry.status === "warn" || entry.status === "fail"), full.checks);
check("a healthy report is ok", full.ok === true, full.summary);
check("a healthy report has no failures", full.summary.fail === 0, full.summary);
check("the summary counts every check", full.summary.pass + full.summary.warn + full.summary.fail === full.checks.length, full.summary);
check("the report is timestamped", Number.isFinite(Date.parse(full.checkedAt)), full.checkedAt);
check("the probes leave no probe file behind", readdirSync(state).filter((name) => name.startsWith(".self-check-")).length === 0, readdirSync(state));

const ranged = runSelfCheck({
	stateDir: state,
	logsDir: logs,
	nodeVersion: "v24.0.0",
	nodeBinary: process.execPath,
	helperPath: helper,
	port: 18082,
	origin: "http://127.0.0.1:18082",
	nodeRequirement: HOST_NODE_RANGE
});
const rangedNode = ranged.checks.find((entry) => entry.id === "node");
check("the report applies the host node range", rangedNode.status === "fail" && rangedNode.error === "range" && rangedNode.minimum === HOST_NODE_RANGE, rangedNode);
check("a failing node range makes the report not ok", ranged.ok === false && ranged.summary.fail >= 1, ranged.summary);

const broken = runSelfCheck({
	stateDir: blocked,
	logsDir: "",
	nodeVersion: "v18.0.0",
	nodeBinary: join(root, "nope-node"),
	helperPath: join(root, "nope-helper.mjs"),
	port: 0,
	origin: "",
	minimumMajor: 20
});
check("a broken install is not ok", broken.ok === false, broken.summary);
check("a broken install counts the failures", broken.summary.fail >= 5, broken.summary);
const byId = Object.fromEntries(broken.checks.map((entry) => [entry.id, entry]));
check("the node failure is reported", byId.node.status === "fail" && byId.node.error === "too-old", byId.node);
check("the missing node binary is reported", byId["node-binary"].status === "fail" && byId["node-binary"].error === "missing", byId["node-binary"]);
check("the missing helper is reported", byId.helper.status === "fail" && byId.helper.error === "missing", byId.helper);
check("the blocked state directory is reported", byId["state-dir"].status === "fail", byId["state-dir"]);
check("the missing log folder is only a warning", byId["logs-dir"].status === "warn", byId["logs-dir"]);
check("the missing port is reported", byId.port.status === "fail" && byId.port.error === "missing", byId.port);
check("a broken report still lists every check", broken.checks.length === expectedIds.length, broken.checks.length);

rmSync(root, { recursive: true, force: true });

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("self check unit: OK (" + expectedIds.length + " checks)");
process.exit(0);
