/**
 * The macOS autostart branch, exercised from any host.
 *
 * On macOS this is the real thing: the real ~/Library/LaunchAgents path, the
 * real plist, and a plutil -lint pass over the file launchd will read. On
 * Windows and Linux the same code path runs with the profile pointed at a temp
 * dir, so the write / read / delete contract is still covered instead of only
 * string-building the plist.
 *
 * The one thing a non-Mac host cannot prove is launchd actually loading the
 * agent at login; that is what the macOS CI job is for.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

// Point every profile variable a platform might use at one temp root.
const root = mkdtempSync(join(tmpdir(), "dsc-darwin-"));
process.env.HOME = root;
process.env.USERPROFILE = root;
process.env.APPDATA = join(root, "AppData", "Roaming");
process.env.LOCALAPPDATA = join(root, "AppData", "Local");
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.XDG_STATE_HOME = join(root, "state");

const { autostartFormat, autostartPath, buildCommand, parseAutostart, readAutostart, writeAutostart } =
	await import("../lib/autostart.js");

check("darwin maps to the plist format", autostartFormat("darwin") === "plist", autostartFormat("darwin"));

const path = autostartPath("darwin");
check("the agent lives in LaunchAgents", typeof path === "string" && path.endsWith(join("Library", "LaunchAgents", "dev.dsh-service-panel.plist")), path);

const fresh = readAutostart("darwin");
check("a missing agent reads as off", fresh.supported === true && fresh.enabled === false && fresh.format === "plist", fresh);

// A path with spaces, an ampersand and angle brackets: all three have to
// survive the XML round trip, or launchd would start something else.
const launch = {
	node: "/Applications/DSH & Tools/node",
	args: ["/Users/u/Library/Application Support/dsh/bin.js", "web", "--profile=<main>"],
	cwd: "/Users/u/My Work"
};

const on = writeAutostart(true, launch, "darwin");
check("enabling writes the agent", existsSync(path), path);
check("enabling reports the new state", on.enabled === true && on.supported === true && on.format === "plist", on);

const text = readFileSync(path, "utf8");
check("the file is an XML plist", text.startsWith('<?xml version="1.0" encoding="UTF-8"?>') && text.includes("<plist version=\"1.0\">"), text.slice(0, 120));
check("the file names the agent label", text.includes("<key>Label</key>") && text.includes("<string>dev.dsh-service-panel</string>"), "label missing");
check("the file lists every program argument", text.includes("<key>ProgramArguments</key>") && text.includes("<array>"), "arguments missing");
check("the node binary is escaped", text.includes("<string>/Applications/DSH &amp; Tools/node</string>"), text);
check("angle brackets in arguments are escaped", text.includes("--profile=&lt;main&gt;"), text);
check("the working directory is stored", text.includes("<key>WorkingDirectory</key>") && text.includes("<string>/Users/u/My Work</string>"), text);
check("the agent runs at login and is not kept alive", text.includes("<key>RunAtLoad</key>\n\t<true/>") && text.includes("<key>KeepAlive</key>\n\t<false/>"), text);
check("the plist uses unix line endings", text.includes("\r") === false && text.endsWith("\n"), "line endings");

const parsed = parseAutostart(text, "plist");
check("the stored command reads back", typeof parsed.command === "string" && parsed.command.includes("bin.js"), parsed);
check("escaped characters decode back to the original", parsed.command.includes("DSH & Tools") && parsed.command.includes("--profile=<main>"), parsed.command);
check("the default choice opens the browser", parsed.openBrowser === true, parsed);

// The browser switch must round-trip through the file, not just in memory.
const quiet = writeAutostart(true, { ...launch, openBrowser: false }, "darwin");
check("the agent records a closed browser", quiet.openBrowser === false, quiet);
check("--no-open is a real argument in the plist", readFileSync(path, "utf8").includes("<string>--no-open</string>"), "flag missing");
const loud = writeAutostart(true, { ...launch, openBrowser: true }, "darwin");
check("the agent records an open browser", loud.openBrowser === true && readFileSync(path, "utf8").includes("--no-open") === false, loud);
const agents = readdirSync(join(root, "Library", "LaunchAgents")).filter((name) => name.endsWith(".plist"));
check("exactly one agent file is written", agents.length === 1 && agents[0] === "dev.dsh-service-panel.plist", agents);

// Only one plist is ever written, and disabling removes exactly that one.
const off = writeAutostart(false, launch, "darwin");
check("disabling deletes the agent", existsSync(path) === false, path);
check("disabling reports the new state", off.enabled === false && off.format === "plist", off);
check("disabling twice is harmless", writeAutostart(false, launch, "darwin").enabled === false, "second disable");

// A plist must not be mistaken for another format.
check("a plist does not parse as a desktop entry", parseAutostart(text, "desktop").command === null, parseAutostart(text, "desktop"));

// XML 1.0 cannot carry control characters; refuse them instead of writing a
// file launchd would reject.
let refused = false;
try {
	buildCommand({ node: "/opt/node", args: ["bad\u0001arg"], cwd: root }, "darwin");
} catch {
	refused = true;
}
check("control characters are refused", refused === true, refused);

// On the real macOS host (and its CI job) launchd's own parser gets a say.
if (process.platform === "darwin") {
	writeAutostart(true, launch, "darwin");
	const lint = spawnSync("plutil", ["-lint", path], { encoding: "utf8" });
	check("plutil accepts the plist", lint.status === 0 && /OK/.test(lint.stdout || ""), (lint.stdout || "") + (lint.stderr || ""));
	rmSync(path, { force: true });
}

if (failures.length > 0) {
	for (const failure of failures) console.error("FAIL\n - " + failure);
	process.exit(1);
}

console.log("darwin autostart: OK (" + (process.platform === "darwin" ? "plutil verified" : "profile simulated on " + process.platform) + ")");
