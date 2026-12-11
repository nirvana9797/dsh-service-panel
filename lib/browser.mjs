/**
 * Build a native browser launcher that never goes through a command shell.
 *
 * On Windows cmd.exe treats an unquoted "&" as a command separator. A restart
 * URL can carry "?tab=2&x=1", so passing it as a plain argv to cmd.exe would
 * silently truncate it and open the wrong page. rundll32 hands the full URL to
 * the registered protocol handler through CreateProcess, with no shell parsing.
 */
export function browserCommand(url, platform) {
	const target = typeof url === "string" ? url : String(url);
	// The URL ends up at a system protocol handler, which would happily open a
	// file:// or javascript: target. Only the loopback HTTP URLs this helper
	// builds are ever meant to reach a browser.
	if (!/^https?:\/\//i.test(target)) throw new TypeError("browserCommand only opens http(s) URLs: " + target);
	const host = platform === undefined ? process.platform : platform;
	if (host === "win32") {
		return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", target] };
	}
	if (host === "darwin") {
		return { command: "open", args: [target] };
	}
	return { command: "xdg-open", args: [target] };
}
