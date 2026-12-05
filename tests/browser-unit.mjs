/** Unit tests for the shell-free browser launcher. */
import { browserCommand } from "../lib/browser.mjs";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const url = "http://127.0.0.1:18082/?token=abc&tab=2#top";

const windows = browserCommand(url, "win32");
check("windows does not start cmd.exe", windows.command !== "cmd.exe", windows.command);
check("windows uses the protocol handler", windows.command === "rundll32.exe", windows.command);
check("windows passes the URL as one argument", windows.args.length === 2 && windows.args[1] === url, windows.args);
check("windows keeps both query parameters in one argument", windows.args[1].includes("token=abc&tab=2"), windows.args);

const mac = browserCommand(url, "darwin");
check("mac uses open", mac.command === "open" && mac.args[0] === url, mac);

const linux = browserCommand(url, "linux");
check("linux uses xdg-open", linux.command === "xdg-open" && linux.args[0] === url, linux);

const defaulted = browserCommand(url);
check("the current platform has a launcher", typeof defaulted.command === "string" && defaulted.command.length > 0, defaulted);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("browser unit: OK");
