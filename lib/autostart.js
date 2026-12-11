/**
 * Opt-in autostart, written as exactly one file per platform.
 *
 * Minimum privilege, again: this module only ever touches one file inside the
 * current user's own profile, and turning the switch off deletes just that file.
 * No registry key, no scheduled task, no system service, no process scan.
 *
 *   Windows  %APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\dsh-service-panel.cmd
 *   macOS    ~/Library/LaunchAgents/dev.dsh-service-panel.plist
 *   Linux    $XDG_CONFIG_HOME/autostart/dsh-service-panel.desktop
 *
 * Each file repeats the running host's own command line plus the user's choice
 * about opening a browser page, so a later login starts the same harness.
 *
 * Paths are resolved on every call so a test (or a host started with a
 * different profile) never inherits a stale location.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const WINDOWS_FILE = "dsh-service-panel.cmd";
const MAC_LABEL = "dev.dsh-service-panel";
const MAC_FILE = MAC_LABEL + ".plist";
const LINUX_FILE = "dsh-service-panel.desktop";
/** Longest command line this module is willing to store. */
const MAX_COMMAND = 4000;

/** The platforms autostart is wired for, or null elsewhere. */
export function autostartFormat(platform) {
	const host = platform === undefined ? process.platform : platform;
	if (host === "win32") return "cmd";
	if (host === "darwin") return "plist";
	if (host === "linux") return "desktop";
	return null;
}

/** The Linux config root, honoring XDG_CONFIG_HOME the way desktop sessions do. */
function configHome() {
	const xdg = process.env.XDG_CONFIG_HOME;
	if (typeof xdg === "string" && xdg !== "") return xdg;
	return join(homedir(), ".config");
}

/** Startup location for the current platform, or null where there is none. */
function startupDir(format) {
	if (format === "cmd") {
		const appData = typeof process.env.APPDATA === "string" && process.env.APPDATA !== ""
			? process.env.APPDATA
			: join(homedir(), "AppData", "Roaming");
		return join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
	}
	if (format === "plist") return join(homedir(), "Library", "LaunchAgents");
	if (format === "desktop") return join(configHome(), "autostart");
	return null;
}

function fileName(format) {
	if (format === "cmd") return WINDOWS_FILE;
	if (format === "plist") return MAC_FILE;
	if (format === "desktop") return LINUX_FILE;
	return null;
}

/** The one file this plugin owns; null when the platform has no startup slot. */
export function autostartPath(platform) {
	const format = autostartFormat(platform);
	if (format === null) return null;
	return join(startupDir(format), fileName(format));
}

// --- shared argument handling ------------------------------------------------

/**
 * True when a stored command already asks the harness not to open a browser.
 * All three formats quote the flag, so it appears as "--no-open".
 */
function hasNoOpenFlag(command) {
	return typeof command === "string" && /(?:^|\s)"?--no-open"?(?=\s|$)/.test(command);
}

/**
 * Apply the browser choice to the argument list. A launch without an explicit
 * choice keeps its arguments untouched; true/false add or remove --no-open.
 */
function withOpenBrowser(args, openBrowser) {
	if (typeof openBrowser !== "boolean") return args;
	const next = args.filter(function (arg) { return arg !== "--no-open"; });
	if (!openBrowser) next.push("--no-open");
	return next;
}

/** The validated pieces of one launch, or a thrown message describing the gap. */
function launchParts(launch) {
	const node = launch && launch.node;
	const args = launch && Array.isArray(launch.args) ? launch.args : null;
	if (typeof node !== "string" || node === "") throw new Error("the node binary is unknown");
	if (args === null || args.length === 0) throw new Error("the harness command line is unknown");
	const all = [node].concat(withOpenBrowser(args, launch.openBrowser));
	// Control characters are refused for all three formats: XML 1.0 cannot carry
	// them at all, and a tab would split an Exec argument.
	if (all.some((value) => typeof value !== "string" || value === "" || /[\u0000-\u001F\u007F]/.test(value))) {
		throw new Error("the harness command line cannot be stored on this platform");
	}
	const cwd = typeof launch.cwd === "string" && launch.cwd !== "" ? launch.cwd : null;
	if (cwd !== null && /[\u0000-\u001F\u007F]/.test(cwd)) throw new Error("the working directory cannot be stored on this platform");
	return { node: node, args: withOpenBrowser(args, launch.openBrowser), cwd: cwd };
}

// --- Windows: one .cmd -------------------------------------------------------

/**
 * Quote one argument for cmd.exe. cmd has no escape for a double quote inside a
 * quoted argument, so a value carrying one is refused instead of mangled.
 */
function quoteCmd(value) {
	if (typeof value !== "string" || value === "") return null;
	if (value.indexOf('"') !== -1 || /[\r\n]/.test(value)) return null;
	// cmd expands %VAR% even inside quotes; a literal percent must be doubled.
	return '"' + value.replace(/%/g, "%%") + '"';
}

function buildCmd(launch) {
	const parts = launchParts(launch);
	const node = quoteCmd(parts.node);
	const quoted = parts.args.map(quoteCmd);
	if (node === null || quoted.some((item) => item === null)) {
		throw new Error("the harness command line cannot be quoted for cmd");
	}
	const command = [node].concat(quoted).join(" ");
	if (command.length > MAX_COMMAND) throw new Error("the harness command line is too long to store");
	const cwd = parts.cwd === null ? null : quoteCmd(parts.cwd);
	if (parts.cwd !== null && cwd === null) throw new Error("the working directory cannot be quoted for cmd");
	const lines = ["@echo off"];
	if (cwd !== null) lines.push("cd /d " + cwd);
	lines.push(command);
	return lines.join("\r\n") + "\r\n";
}

function readCmd(text) {
	const lines = text.split(/\r?\n/);
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.charAt(0) === "@" || /^cd\s/i.test(trimmed)) continue;
		// quoteCmd doubled literal percent signs for cmd; the readable command
		// shows the path the way the user typed it, not the escaped form.
		return trimmed.replace(/%%/g, "%");
	}
	return null;
}

// --- macOS: one LaunchAgent plist -------------------------------------------

/** Escape text for an XML element body (plists carry paths and arguments). */
function escapeXml(value) {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildPlist(launch) {
	const parts = launchParts(launch);
	const command = parts.args.map((value) => '"' + value + '"').join(" ");
	if ((parts.node + " " + command).length > MAX_COMMAND) {
		throw new Error("the harness command line is too long to store");
	}
	const lines = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		"<dict>",
		"\t<key>Label</key>",
		"\t<string>" + MAC_LABEL + "</string>",
		"\t<key>ProgramArguments</key>",
		"\t<array>"
	];
	for (const value of [parts.node].concat(parts.args)) {
		lines.push("\t\t<string>" + escapeXml(value) + "</string>");
	}
	lines.push("\t</array>");
	if (parts.cwd !== null) {
		lines.push("\t<key>WorkingDirectory</key>");
		lines.push("\t<string>" + escapeXml(parts.cwd) + "</string>");
	}
	// RunAtLoad starts the agent at login; KeepAlive stays off so a deliberate
	// stop is not immediately undone by launchd.
	lines.push("\t<key>RunAtLoad</key>");
	lines.push("\t<true/>");
	lines.push("\t<key>KeepAlive</key>");
	lines.push("\t<false/>");
	lines.push("</dict>");
	lines.push("</plist>");
	return lines.join("\n") + "\n";
}

function unescapeXml(value) {
	return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function readPlist(text) {
	const block = /<key>\s*ProgramArguments\s*<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text);
	if (block === null) return null;
	const values = [];
	const strings = /<string>([\s\S]*?)<\/string>/g;
	let match;
	while ((match = strings.exec(block[1])) !== null) values.push(unescapeXml(match[1]));
	if (values.length === 0) return null;
	// Read back the same shape the Windows branch reports: every element quoted,
	// joined by spaces, so --no-open stays detectable and the value stays legible.
	return values.map(function (value) { return '"' + value + '"'; }).join(" ");
}

// --- Linux: one XDG autostart entry -----------------------------------------

/** Quote one Exec argument per the Desktop Entry spec (no shell is involved). */
function quoteExec(value) {
	if (typeof value !== "string" || value === "") return null;
	if (/[\r\n]/.test(value)) return null;
	// A literal percent is a field code in Exec and must be doubled.
	value = value.replace(/%/g, "%%");
	// Inside double quotes the spec reserves " ` $ \ ; escape them with a
	// backslash, and escape the backslash itself.
	const escaped = value.replace(/([\\"`$])/g, "\\$1");
	return '"' + escaped + '"';
}

function unquoteExec(text) {
	const values = [];
	const pattern = /"((?:[^"\\]|\\.)*)"/g;
	let match;
	while ((match = pattern.exec(text)) !== null) {
		// Unescape the spec's backslash escapes, then undo quoteExec's doubled
		// percent signs so the stored command reads back as the original path.
		values.push(match[1].replace(/\\(.)/g, "$1").replace(/%%/g, "%"));
	}
	return values;
}

function buildDesktop(launch) {
	const parts = launchParts(launch);
	const exec = [parts.node].concat(parts.args).map(quoteExec);
	if (exec.some((item) => item === null)) throw new Error("the harness command line cannot be quoted for a desktop entry");
	const line = exec.join(" ");
	if (line.length > MAX_COMMAND) throw new Error("the harness command line is too long to store");
	const lines = [
		"[Desktop Entry]",
		"Type=Application",
		"Name=DSH Service Panel",
		"Comment=Start the DSH service at login",
		"Exec=" + line
	];
	if (parts.cwd !== null) lines.push("Path=" + parts.cwd);
	lines.push("Terminal=false");
	// GNOME reads this key; other desktops simply ignore it.
	lines.push("X-GNOME-Autostart-enabled=true");
	lines.push("NoDisplay=false");
	return lines.join("\n") + "\n";
}

function readDesktop(text) {
	const match = /^Exec\s*=\s*(.+)$/m.exec(text);
	if (match === null) return null;
	const values = unquoteExec(match[1]);
	if (values.length === 0) return null;
	return values.map(function (value) { return '"' + value + '"'; }).join(" ");
}

// --- public API --------------------------------------------------------------

/**
 * The startup file body for one launch command, in the current platform's
 * format. Throws a readable message when the launch cannot be represented.
 */
export function buildCommand(launch, platform) {
	const format = autostartFormat(platform);
	if (format === null) throw new Error("autostart is not supported on this platform");
	if (format === "cmd") return buildCmd(launch);
	if (format === "plist") return buildPlist(launch);
	return buildDesktop(launch);
}

/**
 * Parse a stored startup file back into a readable command. Exported so the
 * three formats can be exercised (and round-tripped) on any host, not only the
 * one whose profile is being written.
 */
export function parseAutostart(text, format) {
	let command = null;
	if (format === "cmd") command = readCmd(text);
	else if (format === "plist") command = readPlist(text);
	else if (format === "desktop") command = readDesktop(text);
	return { command: command, openBrowser: command === null ? true : !hasNoOpenFlag(command) };
}

/** Current autostart state: whether the file exists and what it runs. */
export function readAutostart(platform) {
	const format = autostartFormat(platform);
	const path = autostartPath(platform);
	if (format === null || path === null) {
		return { supported: false, enabled: false, path: null, command: null, openBrowser: true, format: null };
	}
	if (!existsSync(path)) {
		return { supported: true, enabled: false, path: path, command: null, openBrowser: true, format: format };
	}
	let parsed = { command: null, openBrowser: true };
	try {
		parsed = parseAutostart(readFileSync(path, "utf8"), format);
	} catch {
		/* An unreadable file still counts as enabled; only the command is unknown. */
	}
	return {
		supported: true,
		enabled: true,
		path: path,
		command: parsed.command,
		openBrowser: parsed.openBrowser,
		format: format
	};
}

/**
 * Turn autostart on (writing the file) or off (deleting it), then report the
 * resulting state. Throws with a readable message on any failure.
 */
export function writeAutostart(enabled, launch, platform) {
	const format = autostartFormat(platform);
	const path = autostartPath(platform);
	if (format === null || path === null) throw new Error("autostart is not supported on this platform");
	if (!enabled) {
		if (existsSync(path)) rmSync(path, { force: true });
		return readAutostart(platform);
	}
	const content = buildCommand(launch, platform);
	mkdirSync(dirname(path), { recursive: true });
	const temp = path + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 10);
	try {
		writeFileSync(temp, content, { encoding: "utf8", mode: 0o600 });
		renameSync(temp, path);
	} catch (error) {
		try {
			rmSync(temp, { force: true });
		} catch {
			/* best effort */
		}
		throw error;
	}
	return readAutostart(platform);
}
