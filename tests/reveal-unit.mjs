import { EventEmitter } from "node:events";
import { ACTIVATE_TIMEOUT_MS, reveal, revealCommand, windowsActivateScript } from "../lib/reveal.js";

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
	if (condition) {
		passed += 1;
		return;
	}
	failed += 1;
	console.log("FAIL " + name + (detail === undefined ? "" : ": " + detail));
}

class FakeChild extends EventEmitter {
	constructor() {
		super();
		this.pid = 4242;
		this.unrefCalls = 0;
	}
	unref() {
		this.unrefCalls += 1;
	}
}

/**
 * behaviour: "spawn" (starts, never exits), "exit" (starts and exits 0),
 * "error" (fails to start), "never" (no event at all).
 */
function fakeSpawn(behaviours) {
	const calls = [];
	const children = [];
	const spawnFn = function (command, args, options) {
		const child = new FakeChild();
		const plan = (behaviours && behaviours[command]) || "spawn";
		calls.push({ command: command, args: args, options: options, child: child, plan: plan });
		children.push(child);
		if (plan === "error") {
			queueMicrotask(function () {
				const error = new Error("spawn " + command + " ENOENT");
				error.code = "ENOENT";
				child.emit("error", error);
			});
		} else if (plan === "exit") {
			queueMicrotask(function () {
				child.emit("spawn");
				child.emit("exit", 0);
			});
		} else if (plan === "spawn") {
			queueMicrotask(function () {
				child.emit("spawn");
			});
		}
		return child;
	};
	return { spawnFn: spawnFn, calls: calls, children: children };
}

// --- the command per platform ------------------------------------------------
{
	const win = revealCommand("win32", "C:\\logs");
	check("win32 uses explorer.exe", win.command === "explorer.exe", win.command);
	check("win32 passes the folder through", win.args.length === 1 && win.args[0] === "C:\\logs", JSON.stringify(win.args));
	const mac = revealCommand("darwin", "/tmp/logs");
	check("darwin uses open", mac.command === "open" && mac.args[0] === "/tmp/logs", JSON.stringify(mac));
	const linux = revealCommand("linux", "/var/log/dsh");
	check("linux uses xdg-open", linux.command === "xdg-open" && linux.args[0] === "/var/log/dsh", JSON.stringify(linux));
	const spaced = revealCommand("win32", "C:\\Program Files\\a b");
	check("spaces survive untouched", spaced.args[0] === "C:\\Program Files\\a b", spaced.args[0]);
}

// --- the activation script ---------------------------------------------------
{
	const script = windowsActivateScript("C:\\Users\\me\\.dsh\\logs");
	check("script compares forward slashes", script.includes("$target = 'C:/Users/me/.dsh/logs'"), script.split("\n")[1]);
	check("script declares the target once", script.split("$target = ").length === 2);
	check("script attaches to the foreground thread", script.includes("AttachThreadInput($myThread, $fgThread, $true)"));
	check("script detaches again", script.includes("AttachThreadInput($myThread, $fgThread, $false)"));
	check("script restores the window", script.includes("ShowWindow($handle, 9)"));
	check("script raises it", script.includes("SetForegroundWindow($handle)"));
	check("script keeps an ALT fallback", script.includes("keybd_event(0x12, 0, 0"));
	check("script releases ALT", script.includes("keybd_event(0x12, 0, 2"));
	check("script polls fifteen times", script.includes("$i -lt 15") && script.includes("Start-Sleep -Milliseconds 120"));
	check("script matches the location url", script.includes("-replace '^file:///'") && script.includes("[uri]::UnescapeDataString($loc)"));
	check("script never throws", script.includes("$ErrorActionPreference = 'SilentlyContinue'"));
	const quoted = windowsActivateScript("C:\\it's here");
	check("single quotes are doubled", quoted.includes("$target = 'C:/it''s here'"), quoted.split("\n")[1]);
	const empty = windowsActivateScript("");
	check("empty target still builds", empty.includes("$target = ''"), empty.split("\n")[1]);
}

// --- reveal on Windows -------------------------------------------------------
{
	const fake = fakeSpawn({ "explorer.exe": "spawn", "powershell.exe": "exit" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("windows open succeeds", result.ok === true && result.path === "C:\\logs", JSON.stringify(result));
	check("windows raises the window", result.raised === true && result.timedOut === false, JSON.stringify(result));
	check("windows starts explorer first", fake.calls[0].command === "explorer.exe" && fake.calls[0].args[0] === "C:\\logs", JSON.stringify(fake.calls[0].args));
	check("windows starts one helper", fake.calls.length === 2, String(fake.calls.length));
	const helper = fake.calls[1];
	check("helper is powershell", helper.command === "powershell.exe", helper.command);
	check("helper runs headless", helper.args.includes("-NoProfile") && helper.args.includes("-NonInteractive") && helper.args.includes("Hidden"));
	check("helper receives the script", helper.args[helper.args.length - 2] === "-Command" && helper.args[helper.args.length - 1].includes("SetForegroundWindow"));
	check("both children are detached", fake.calls.every((call) => call.options.detached === true && call.options.stdio === "ignore"));
	check("both children are unreferenced", fake.children.every((child) => child.unrefCalls >= 1), JSON.stringify(fake.children.map((c) => c.unrefCalls)));
}

// --- the raise is bounded and best effort ------------------------------------
{
	const fake = fakeSpawn({ "explorer.exe": "spawn", "powershell.exe": "never" });
	const startedAt = Date.now();
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 60 });
	const elapsed = Date.now() - startedAt;
	check("a stuck helper does not hang the request", elapsed < 1500, String(elapsed));
	check("a stuck helper is reported", result.ok === true && result.timedOut === true && result.raised === false, JSON.stringify(result));
}
{
	const fake = fakeSpawn({ "explorer.exe": "spawn", "powershell.exe": "error" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("a missing powershell is not a failure", result.ok === true && result.raised === false, JSON.stringify(result));
}
{
	const fake = fakeSpawn({ "explorer.exe": "error" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn });
	check("a missing explorer fails the open", result.ok === false && /ENOENT/.test(result.message), JSON.stringify(result));
	check("a failed open never starts the helper", fake.calls.length === 1, String(fake.calls.length));
}

// --- other platforms ---------------------------------------------------------
{
	const fake = fakeSpawn({ open: "spawn" });
	const result = await reveal("/tmp/logs", { platform: "darwin", spawn: fake.spawnFn });
	check("darwin opens once", fake.calls.length === 1 && fake.calls[0].command === "open", JSON.stringify(fake.calls.map((c) => c.command)));
	check("darwin reports success", result.ok === true && result.path === "/tmp/logs" && result.raised === undefined, JSON.stringify(result));
}
{
	const fake = fakeSpawn({ "xdg-open": "spawn" });
	const result = await reveal("/var/log/dsh", { platform: "linux", spawn: fake.spawnFn });
	check("linux opens once", fake.calls.length === 1 && fake.calls[0].command === "xdg-open", JSON.stringify(fake.calls.map((c) => c.command)));
	check("linux reports success", result.ok === true && result.path === "/var/log/dsh", JSON.stringify(result));
}
{
	const fake = fakeSpawn({ "xdg-open": "error" });
	const result = await reveal("/var/log/dsh", { platform: "linux", spawn: fake.spawnFn });
	check("linux open failure is reported", result.ok === false && /ENOENT/.test(result.message), JSON.stringify(result));
}

// --- defaults ---------------------------------------------------------------
check("the activation budget is generous but finite", ACTIVATE_TIMEOUT_MS === 2500, String(ACTIVATE_TIMEOUT_MS));
{
	const fake = fakeSpawn({ "explorer.exe": "spawn", "powershell.exe": "exit" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn });
	check("the default budget applies", result.ok === true && result.raised === true, JSON.stringify(result));
}

if (failed > 0) {
	console.log("reveal unit: " + failed + " failed, " + passed + " passed");
	process.exitCode = 1;
} else {
	console.log("reveal unit: OK (" + passed + " assertions)");
}
