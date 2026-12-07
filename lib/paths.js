/**
 * Profile locations shared by the host and the restart history.
 *
 * One place decides where the panel keeps its own state, so the host and the
 * history module can never drift apart. Nothing outside the current user's
 * profile is ever used.
 *
 *   Windows  %LOCALAPPDATA%\dsh-service-panel
 *   macOS    ~/Library/Application Support/dsh-service-panel
 *   Linux    $XDG_STATE_HOME/dsh-service-panel   (default ~/.local/state/...)
 */
import { homedir } from "node:os";
import { join } from "node:path";

const APP_DIR = "dsh-service-panel";

/** Base directory for per-user application state on the current platform. */
export function stateBase(platform) {
	const host = platform === undefined ? process.platform : platform;
	if (host === "win32") {
		return process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
	}
	if (host === "darwin") {
		return join(homedir(), "Library", "Application Support");
	}
	const xdg = process.env.XDG_STATE_HOME;
	if (typeof xdg === "string" && xdg !== "") return xdg;
	return join(homedir(), ".local", "state");
}

/** State directory for the helper plan, its logs, and the restart history. */
export function stateDir(platform) {
	return join(stateBase(platform), APP_DIR);
}

/** Directory where the harness writes its own logs. */
export function logsDir() {
	const base = typeof process.env.DSH_HOME === "string" && process.env.DSH_HOME.trim() !== ""
		? process.env.DSH_HOME.trim()
		: join(homedir(), ".dsh");
	return join(base, "logs");
}
