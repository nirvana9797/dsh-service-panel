import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import {
	ACTIVATE_ATTEMPTS,
	ACTIVATE_TIMEOUT_MS,
	activateClassSource,
	folderName,
	readVerdict,
	reveal,
	revealCommand,
	windowsActivateScript,
} from "../lib/reveal.js";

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
		this.killed = false;
		this.stdout = new EventEmitter();
	}
	unref() {
		this.unrefCalls += 1;
	}
	kill() {
		this.killed = true;
	}
}

/**
 * behaviour: "spawn" (starts, never exits), "exit" (starts and exits 0 with no
 * output), "raised" (reports the window was raised), "unraised" (reports it was
 * found but would not come forward), "error" (fails to start), "never" (no
 * event at all), "opened" (confirms the folder opened, then never exits).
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
		} else if (plan === "raised" || plan === "unraised") {
			queueMicrotask(function () {
				child.emit("spawn");
				child.stdout.emit("data", "VERDICT raised=" + (plan === "raised" ? "True" : "False") + " found=3 front=logs - 文件资源管理器\n");
				child.emit("exit", 0);
			});
		} else if (plan === "opened") {
			queueMicrotask(function () {
				child.emit("spawn");
				child.stdout.emit("data", "OPENED\n");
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

// --- the folder name ---------------------------------------------------------
check("a windows path yields its last segment", folderName("C:\\Users\\me\\.dsh\\logs") === "logs", folderName("C:\\Users\\me\\.dsh\\logs"));
check("a posix path yields its last segment", folderName("/var/log/dsh") === "dsh", folderName("/var/log/dsh"));
check("a trailing separator is ignored", folderName("C:\\logs\\") === "logs", folderName("C:\\logs\\"));
check("an empty target yields an empty name", folderName("") === "", JSON.stringify(folderName("")));

// --- the compiled class ------------------------------------------------------
{
	const source = activateClassSource();
	check("the class is named", source.includes("public class DshReveal {"));
	check("the class enumerates windows", source.includes("EnumWindows"));
	check("the class lists explorer windows", source.includes("GetProcessesByName(\"explorer\")"));
	check("the class can match a title", source.includes("public static long ByTitle(string name)"));
	check("the class attaches to the foreground thread", source.includes("AttachThreadInput(myThread, fgThread, true)"));
	check("the class detaches again", source.includes("AttachThreadInput(myThread, fgThread, false)"));
	check("the class restores the window", source.includes("ShowWindow(handle, 9)"));
	check("the class raises it", source.includes("SetForegroundWindow(handle)"));
	check("the class keeps an ALT fallback", source.includes("keybd_event(0x12, 0, 0"));
	check("the class releases ALT", source.includes("keybd_event(0x12, 0, 2"));
	check("the class reports the foreground", source.includes("public static string Front()"));
	// Add-Type compiles with C# 5, so inline out declarations and interpolation are out.
	const inlineOut = source.split("\n").filter(function (line) {
		return line.includes("[DllImport") === false;
	}).some(function (line) {
		return /,\s*out\s+(uint|int|long)\s+\w+\s*\)/.test(line);
	});
	check("no inline out declarations", inlineOut === false);
	check("no interpolated strings", source.includes('$"') === false);
	check("no expression-bodied members", source.includes("=>") === false);
}

// --- the activation script ---------------------------------------------------
{
	const script = windowsActivateScript("C:\\Users\\me\\.dsh\\logs");
	check("script uses a backslash path", script.includes("$targetPath = 'C:\\Users\\me\\.dsh\\logs'"), script.split("\n")[1]);
	check("script declares the target path once", script.split("$targetPath = ").length === 2);
	check("script declares the window name", script.includes("$targetName = 'logs'"), script.split("\n")[2]);
	check("script embeds the compiled class", script.includes("public class DshReveal {"));
	check("script snapshots the windows first", script.includes("$before = @{}") && script.includes("$before[[string]$window] = $true"));
	check("script opens the folder itself", script.includes("Start-Process -FilePath 'explorer.exe'"));
	check("script quotes the path for explorer", script.includes("-ArgumentList ('\"' + $targetPath + '\"')"));
	check("script confirms the folder opened", script.includes("Write-Output 'OPENED'"));
	check("the open confirmation follows Start-Process", script.indexOf("Start-Process") < script.indexOf("Write-Output 'OPENED'"));
	check("script looks for the new window", script.includes("$fresh = @(@([DshReveal]::Windows())") && script.includes("-not $before.ContainsKey"));
	check("script falls back to the title", script.includes("[DshReveal]::ByTitle($targetName)"));
	check("script marks a reused window", script.includes("$found = -2"));
	check("script polls " + ACTIVATE_ATTEMPTS + " times", script.includes("$i -lt " + ACTIVATE_ATTEMPTS) && script.includes("Start-Sleep -Milliseconds 100"));
	check("script reports a verdict", script.includes("Write-Output ('VERDICT raised='"));
	check("script never throws", script.includes("$ErrorActionPreference = 'SilentlyContinue'"));
	const quoted = windowsActivateScript("C:\\it's here");
	check("single quotes are doubled", quoted.includes("$targetPath = 'C:\\it''s here'"), quoted.split("\n")[1]);
	const forward = windowsActivateScript("C:/Users/me/logs");
	check("forward slashes are normalised", forward.includes("$targetPath = 'C:\\Users\\me\\logs'"), forward.split("\n")[1]);
	const empty = windowsActivateScript("");
	check("empty target still builds", empty.includes("$targetPath = ''"), empty.split("\n")[1]);
	check("the polling budget is finite", ACTIVATE_ATTEMPTS > 0 && ACTIVATE_ATTEMPTS <= 40, String(ACTIVATE_ATTEMPTS));
}

// --- the class really compiles ----------------------------------------------
// A compile error is the one failure the helper cannot report: the silent error
// preference swallows it and the verdict simply never arrives. So compile it.
if (process.platform === "win32") {
	const compiled = spawnSync(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-Command", "Add-Type -TypeDefinition @'\n" + activateClassSource() + "\n'@; Write-Output 'COMPILED'"],
		{ encoding: "utf8", timeout: 60000 }
	);
	const output = (compiled.stdout || "") + (compiled.stderr || "");
	check("the activation class compiles", /COMPILED/.test(compiled.stdout || ""), output.slice(0, 400));
}

// --- the verdict line --------------------------------------------------------
{
	const raised = readVerdict("noise\nVERDICT raised=True found=3 front=logs - 文件资源管理器\n");
	check("a raised verdict is read", raised.reported === true && raised.raised === true && raised.found === 3, JSON.stringify(raised));
	const unraised = readVerdict("VERDICT raised=False found=-1 front=微信");
	check("an unraised verdict is read", unraised.reported === true && unraised.raised === false && unraised.found === -1, JSON.stringify(unraised));
	const reused = readVerdict("VERDICT raised=True found=-2 front=logs - 文件资源管理器");
	check("a reused window is read", reused.reported === true && reused.raised === true && reused.found === -2, JSON.stringify(reused));
	const missing = readVerdict("nothing here");
	check("missing output reports nothing", missing.reported === false && missing.raised === false, JSON.stringify(missing));
	const broken = readVerdict("");
	check("empty output reports nothing", broken.reported === false && broken.found === null, JSON.stringify(broken));
	check("non-strings are tolerated", readVerdict(null).reported === false && readVerdict(undefined).reported === false);
}

// --- reveal on Windows -------------------------------------------------------
{
	const fake = fakeSpawn({ "powershell.exe": "raised" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("windows open succeeds", result.ok === true && result.path === "C:\\logs", JSON.stringify(result));
	check("windows raises the window", result.raised === true && result.reported === true && result.timedOut === false, JSON.stringify(result));
	check("windows starts one helper", fake.calls.length === 1, String(fake.calls.length));
	const helper = fake.calls[0];
	check("helper is powershell", helper.command === "powershell.exe", helper.command);
	check("helper runs headless", helper.args.includes("-NoProfile") && helper.args.includes("-NonInteractive") && helper.args.includes("Hidden"));
	check("helper receives the script", helper.args[helper.args.length - 2] === "-Command" && helper.args[helper.args.length - 1].includes("SetForegroundWindow"));
	check("the helper is NOT detached", helper.options.detached !== true, JSON.stringify(helper.options));
	check("the helper keeps stdout", Array.isArray(helper.options.stdio) && helper.options.stdio[1] === "pipe", JSON.stringify(helper.options.stdio));
	check("the helper is hidden", helper.options.windowsHide === true);
}
{
	const fake = fakeSpawn({ "powershell.exe": "unraised" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("a refused raise still opens", result.ok === true && result.raised === false && result.reported === true, JSON.stringify(result));
}
{
	const fake = fakeSpawn({ "powershell.exe": "exit" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("a silent helper is not a raise", result.ok === true && result.raised === false && result.reported === false && result.timedOut === false, JSON.stringify(result));
	check("a silent helper falls back to a direct open", fake.calls.length === 2 && fake.calls[1].command === "explorer.exe", JSON.stringify(fake.calls.map((c) => c.command)));
}

// --- a helper that cannot start still opens the folder -----------------------
{
	const fake = fakeSpawn({ "powershell.exe": "error", "explorer.exe": "spawn" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("a missing powershell falls back to explorer", result.ok === true && result.raised === false && result.reported === false, JSON.stringify(result));
	check("the fallback opens the folder", fake.calls.length === 2 && fake.calls[1].command === "explorer.exe" && fake.calls[1].args[0] === "C:\\logs", JSON.stringify(fake.calls.map((c) => c.command)));
	check("the fallback is detached and unreferenced", fake.calls[1].options.detached === true && fake.calls[1].child.unrefCalls >= 1);
}
{
	const fake = fakeSpawn({ "powershell.exe": "error", "explorer.exe": "error" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 500 });
	check("a missing explorer fails the open", result.ok === false && /ENOENT/.test(result.message), JSON.stringify(result));
}

// --- the raise is bounded ----------------------------------------------------
{
	const fake = fakeSpawn({ "powershell.exe": "never" });
	const startedAt = Date.now();
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 60 });
	const elapsed = Date.now() - startedAt;
	check("a stuck helper does not hang the request", elapsed < 1500, String(elapsed));
	check("a stuck helper is reported", result.ok === true && result.timedOut === true && result.raised === false, JSON.stringify(result));
	check("a stuck helper is killed", fake.calls[0].child.killed === true);
	// A helper killed before Start-Process (slow Add-Type compilation) never
	// opened anything: the fallback must still open the folder.
	check("a timeout before the open still opens the folder", fake.calls.length === 2 && fake.calls[1].command === "explorer.exe" && fake.calls[1].args[0] === "C:\\logs", JSON.stringify(fake.calls.map((c) => c.command)));
}

// --- a timeout after the open must not open a second window ------------------
{
	const fake = fakeSpawn({ "powershell.exe": "opened" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn, activateTimeoutMs: 60 });
	check("a confirmed open survives a timeout", result.ok === true && result.timedOut === true && result.raised === false && result.reported === false, JSON.stringify(result));
	check("no second window is opened", fake.calls.length === 1, JSON.stringify(fake.calls.map((c) => c.command)));
	check("the slow helper is still killed", fake.calls[0].child.killed === true);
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
check("the activation budget is generous but finite", ACTIVATE_TIMEOUT_MS === 6000, String(ACTIVATE_TIMEOUT_MS));
{
	const fake = fakeSpawn({ "powershell.exe": "raised" });
	const result = await reveal("C:\\logs", { platform: "win32", spawn: fake.spawnFn });
	check("the default budget applies", result.ok === true && result.raised === true, JSON.stringify(result));
}

if (failed > 0) {
	console.log("reveal unit: " + failed + " failed, " + passed + " passed");
	process.exitCode = 1;
} else {
	console.log("reveal unit: OK (" + passed + " assertions)");
}
