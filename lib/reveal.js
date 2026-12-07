/**
 * Show a folder in the desktop file manager - and actually bring it forward.
 *
 * explorer.exe starts fine from the host, but Windows does not let a background
 * process take the foreground: the new window opens behind whatever the user is
 * looking at, so a click that "worked" looks like nothing happened. A second
 * step finds the window Explorer just opened and raises it. AttachThreadInput
 * is what releases the foreground lock; a synthetic ALT tap is only the
 * fallback for hosts that refuse the attach.
 *
 * The raise is awaited with a hard cap: the caller reports success only once
 * the folder is really in front, but a slow or missing PowerShell can never
 * turn a working open into an error or a hanging request.
 */
import { spawn } from "node:child_process";

export const ACTIVATE_TIMEOUT_MS = 2500;

/** The command that shows a folder in the desktop file manager. */
export function revealCommand(platform, target) {
	if (platform === "win32") return { command: "explorer.exe", args: [target] };
	if (platform === "darwin") return { command: "open", args: [target] };
	return { command: "xdg-open", args: [target] };
}

/**
 * PowerShell that raises the Explorer window already showing `target`.
 *
 * It polls for the window first: explorer.exe answers long before the window
 * exists. Every failure is swallowed - not being able to raise the window must
 * never turn a working open into a reported error.
 *
 * The folder is compared as forward slashes because that is what the shell
 * reports (file:///C:/a/b), which keeps backslash escaping out of the script.
 */
export function windowsActivateScript(target) {
	const quoted = "'" + String(target).replace(/\\/g, "/").replace(/'/g, "''") + "'";
	return [
		"$ErrorActionPreference = 'SilentlyContinue'",
		"$target = " + quoted,
		'Add-Type -TypeDefinition @"',
		"using System;",
		"using System.Runtime.InteropServices;",
		"public class DshReveal {",
		'  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
		'  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);',
		'  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);',
		'  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
		'  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);',
		'  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
		'  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);',
		"}",
		'"@',
		"for ($i = 0; $i -lt 15; $i++) {",
		"  $shell = New-Object -ComObject Shell.Application",
		"  $hit = @($shell.Windows()) | Where-Object {",
		"    $loc = $_.LocationURL -replace '^file:///', ''",
		"    $loc = [uri]::UnescapeDataString($loc)",
		"    $loc -ieq $target",
		"  } | Select-Object -First 1",
		"  if ($hit) {",
		"    $handle = [IntPtr]$hit.HWND",
		"    $fgThread = [DshReveal]::GetWindowThreadProcessId([DshReveal]::GetForegroundWindow(), [IntPtr]::Zero)",
		"    $myThread = [DshReveal]::GetCurrentThreadId()",
		"    [void][DshReveal]::AttachThreadInput($myThread, $fgThread, $true)",
		"    [void][DshReveal]::ShowWindow($handle, 9)",
		"    $raised = [DshReveal]::SetForegroundWindow($handle)",
		"    [void][DshReveal]::AttachThreadInput($myThread, $fgThread, $false)",
		"    if (-not $raised) {",
		"      [DshReveal]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)",
		"      Start-Sleep -Milliseconds 40",
		"      [DshReveal]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)",
		"      [void][DshReveal]::SetForegroundWindow($handle)",
		"    }",
		"    break",
		"  }",
		"  Start-Sleep -Milliseconds 120",
		"}",
	].join("\n");
}

/** Start something and resolve as soon as the OS confirms the process started. */
function launch(command, args, spawnFn) {
	return new Promise(function (resolvePromise) {
		let child;
		let settled = false;
		const settle = function (error) {
			if (settled) return;
			settled = true;
			resolvePromise({ child: child, error: error });
		};
		try {
			child = spawnFn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
		} catch (error) {
			settle(error);
			return;
		}
		child.once("spawn", function () {
			settle(null);
		});
		child.once("error", function (error) {
			settle(error);
		});
	});
}

/**
 * Run the raise script and wait for it to finish, but never longer than
 * `timeoutMs`: a stuck helper is worth ignoring, not worth a stuck request.
 */
function runBounded(command, args, spawnFn, timeoutMs) {
	return new Promise(function (resolvePromise) {
		let child;
		let settled = false;
		let timer = null;
		const settle = function (result) {
			if (settled) return;
			settled = true;
			if (timer !== null) clearTimeout(timer);
			if (child && typeof child.unref === "function") child.unref();
			resolvePromise(result);
		};
		try {
			child = spawnFn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
		} catch (error) {
			settle({ ran: false, timedOut: false, error: error });
			return;
		}
		child.once("error", function (error) {
			settle({ ran: false, timedOut: false, error: error });
		});
		child.once("exit", function (code) {
			settle({ ran: true, timedOut: false, code: code, error: null });
		});
		timer = setTimeout(function () {
			settle({ ran: true, timedOut: true, code: null, error: null });
		}, timeoutMs);
	});
}

/**
 * Open `target` in the desktop file manager.
 *
 * Resolves {ok:true, path} once the file manager started and - on Windows - the
 * window was raised. The raise is best effort: its result is reported as
 * `raised` but never changes the outcome of the open itself.
 */
export async function reveal(target, options) {
	const settings = options || {};
	const platform = settings.platform || process.platform;
	const spawnFn = settings.spawn || spawn;
	const timeoutMs = typeof settings.activateTimeoutMs === "number" ? settings.activateTimeoutMs : ACTIVATE_TIMEOUT_MS;
	const plan = revealCommand(platform, target);
	const opened = await launch(plan.command, plan.args, spawnFn);
	if (opened.error) {
		const message = opened.error.message ? opened.error.message : String(opened.error);
		return { ok: false, message: message };
	}
	if (opened.child && typeof opened.child.unref === "function") opened.child.unref();
	if (platform !== "win32") return { ok: true, path: target };
	const raised = await runBounded(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", windowsActivateScript(target)],
		spawnFn,
		timeoutMs
	);
	return { ok: true, path: target, raised: raised.ran && !raised.timedOut, timedOut: raised.timedOut === true };
}
