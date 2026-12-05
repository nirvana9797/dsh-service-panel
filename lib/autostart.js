/**
 * Opt-in autostart, written as exactly one shortcut file.
 *
 * Minimum privilege, again: the only thing this module ever touches is
 * %APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\dsh-service-panel.cmd.
 * No registry key, no scheduled task, no service, no process scan. Turning the
 * switch off deletes that one file. The command it writes is the running host's
 * own command line plus the user's choice about opening a browser page, so a
 * later boot starts the same harness.
 *
 * The path is resolved on every call so a test (or a host started with a
 * different APPDATA) never inherits a stale location.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const FILE_NAME = "dsh-service-panel.cmd";
/** Longest command line this module is willing to store. */
const MAX_COMMAND = 4000;

/** Startup folder of the current user, or null on a platform without one. */
function startupDir() {
	if (process.platform !== "win32") return null;
	const appData = typeof process.env.APPDATA === "string" && process.env.APPDATA !== ""
		? process.env.APPDATA
		: join(homedir(), "AppData", "Roaming");
	return join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
}

/** The one file this plugin owns; null when the platform has no Startup folder. */
export function autostartPath() {
	const dir = startupDir();
	return dir === null ? null : join(dir, FILE_NAME);
}

/**
 * Quote one argument for cmd.exe. cmd has no escape for a double quote inside a
 * quoted argument, so a value carrying one is refused instead of mangled.
 */
function quote(value) {
	if (typeof value !== "string" || value === "") return null;
	if (value.indexOf('"') !== -1 || /[\r\n]/.test(value)) return null;
	return '"' + value + '"';
}

/**
 * True when a stored command already asks the harness not to open a browser.
 * Arguments are quoted one by one, so the flag appears as "--no-open".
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

/**
 * The shortcut body for one launch command: the same node binary, entry and
 * arguments this process was started with, in the same working directory.
 */
export function buildCommand(launch) {
	const node = quote(launch && launch.node);
	const cwd = quote(launch && launch.cwd);
	const args = launch && Array.isArray(launch.args) ? launch.args : null;
	if (node === null) throw new Error("the node binary is unknown");
	if (args === null || args.length === 0) throw new Error("the harness command line is unknown");
	const quoted = withOpenBrowser(args, launch.openBrowser).map(quote);
	if (quoted.some((item) => item === null)) {
		throw new Error("the harness command line cannot be quoted for cmd");
	}
	const command = [node].concat(quoted).join(" ");
	if (command.length > MAX_COMMAND) throw new Error("the harness command line is too long to store");
	// A directory that cannot be quoted is refused rather than dropped: silently
	// losing the cd would start the harness somewhere else entirely.
	const wantsCwd = typeof launch.cwd === "string" && launch.cwd !== "";
	if (wantsCwd && cwd === null) throw new Error("the working directory cannot be quoted for cmd");
	const lines = ["@echo off"];
	if (cwd !== null) lines.push("cd /d " + cwd);
	lines.push(command);
	return lines.join("\r\n") + "\r\n";
}

/** Current autostart state: whether the shortcut exists and what it runs. */
export function readAutostart() {
	const path = autostartPath();
	if (path === null) return { supported: false, enabled: false, path: null, command: null, openBrowser: true };
	if (!existsSync(path)) return { supported: true, enabled: false, path: path, command: null, openBrowser: true };
	let command = null;
	try {
		const lines = readFileSync(path, "utf8").split(/\r?\n/);
		for (const line of lines) {
			const trimmed = line.trim();
			if (trimmed === "" || trimmed.charAt(0) === "@" || /^cd\s/i.test(trimmed)) continue;
			command = trimmed;
			break;
		}
	} catch {
		/* An unreadable shortcut still counts as enabled; only the command is unknown. */
	}
	return { supported: true, enabled: true, path: path, command: command, openBrowser: command === null ? true : !hasNoOpenFlag(command) };
}

/**
 * Turn autostart on (writing the shortcut) or off (deleting it), then report
 * the resulting state. Throws with a readable message on any failure.
 */
export function writeAutostart(enabled, launch) {
	const path = autostartPath();
	if (path === null) throw new Error("autostart is only wired for Windows");
	if (!enabled) {
		if (existsSync(path)) rmSync(path, { force: true });
		return readAutostart();
	}
	const content = buildCommand(launch);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content, "utf8");
	return readAutostart();
}
