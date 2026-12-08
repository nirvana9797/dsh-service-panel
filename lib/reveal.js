/**
 * Show a folder in the desktop file manager - and actually bring it forward.
 *
 * explorer.exe starts fine from the host, but Windows does not let a background
 * process take the foreground: the new window opens behind whatever the user is
 * looking at, so a click that "worked" looks like nothing happened. A helper
 * then finds the window Explorer just opened and raises it. AttachThreadInput
 * is what releases the foreground lock; a synthetic ALT tap is only the
 * fallback for hosts that refuse the attach.
 *
 * The window is identified by being NEW, not by its title: Explorer titles a
 * folder window with the folder name plus a localised suffix, but it sometimes
 * opens the parent instead, and Shell.Application does not list every window at
 * all. Snapshotting the Explorer windows before opening, then raising the one
 * that was not there before, survives all of that.
 *
 * The helper must NOT be detached: a detached PowerShell runs to completion
 * with exit code 0 and does nothing at all (no window station, so COM and
 * user32 are dead). It is therefore a plain hidden child, and the caller waits
 * for it - bounded, because a stuck helper is worth ignoring but never worth a
 * stuck request.
 *
 * Add-Type compiles with an old C# version, so the source below sticks to
 * C# 5: no inline out declarations, no interpolation, no expression bodies.
 */
import { spawn } from "node:child_process";

export const ACTIVATE_TIMEOUT_MS = 6000;

/** How many 100 ms polls the helper makes while the window is being created. */
export const ACTIVATE_ATTEMPTS = 20;

/** The command that shows a folder in the desktop file manager. */
export function revealCommand(platform, target) {
	if (platform === "win32") return { command: "explorer.exe", args: [target] };
	if (platform === "darwin") return { command: "open", args: [target] };
	return { command: "xdg-open", args: [target] };
}

/** The window title Explorer gives a folder: its name, then a localised suffix. */
export function folderName(target) {
	const parts = String(target).split(/[\\/]/).filter(function (part) {
		return part.length > 0;
	});
	return parts.length === 0 ? "" : parts[parts.length - 1];
}

/**
 * The C# the helper compiles with Add-Type.
 *
 * Kept separate from the PowerShell around it so a test can compile exactly
 * this text: a compile error would otherwise be swallowed by the silent error
 * preference and show up only as a missing verdict.
 */
export function activateClassSource() {
	return [
		"using System;",
		"using System.Text;",
		"using System.Diagnostics;",
		"using System.Collections.Generic;",
		"using System.Runtime.InteropServices;",
		"public class DshReveal {",
		"  public delegate bool Proc(IntPtr h, IntPtr l);",
		'  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc cb, IntPtr l);',
		'  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
		'  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);',
		'  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
		'  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
		'  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);',
		'  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
		'  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);',
		'  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);',
		'  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
		"  public static string Title(IntPtr h) {",
		"    StringBuilder text = new StringBuilder(512);",
		"    GetWindowText(h, text, 512);",
		"    return text.ToString();",
		"  }",
		"  static HashSet<int> ExplorerPids() {",
		"    HashSet<int> pids = new HashSet<int>();",
		'    foreach (Process process in Process.GetProcessesByName("explorer")) pids.Add(process.Id);',
		"    return pids;",
		"  }",
		"  public static List<long> Windows() {",
		"    HashSet<int> pids = ExplorerPids();",
		"    List<long> list = new List<long>();",
		"    EnumWindows(delegate(IntPtr h, IntPtr l) {",
		"      if (!IsWindowVisible(h)) return true;",
		"      uint pid;",
		"      GetWindowThreadProcessId(h, out pid);",
		"      if (!pids.Contains((int)pid)) return true;",
		"      if (Title(h).Length == 0) return true;",
		"      list.Add(h.ToInt64());",
		"      return true;",
		"    }, IntPtr.Zero);",
		"    return list;",
		"  }",
		"  public static long ByTitle(string name) {",
		"    HashSet<int> pids = ExplorerPids();",
		"    long hit = 0;",
		"    EnumWindows(delegate(IntPtr h, IntPtr l) {",
		"      if (!IsWindowVisible(h)) return true;",
		"      uint pid;",
		"      GetWindowThreadProcessId(h, out pid);",
		"      if (!pids.Contains((int)pid)) return true;",
		"      string title = Title(h);",
		'      bool matches = string.Equals(title, name, StringComparison.OrdinalIgnoreCase)',
		'        || title.StartsWith(name + " - ", StringComparison.OrdinalIgnoreCase);',
		"      if (!matches) return true;",
		"      hit = h.ToInt64();",
		"      return false;",
		"    }, IntPtr.Zero);",
		"    return hit;",
		"  }",
		"  public static bool Raise(long raw) {",
		"    IntPtr handle = new IntPtr(raw);",
		"    uint fgPid;",
		"    uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out fgPid);",
		"    uint myThread = GetCurrentThreadId();",
		"    AttachThreadInput(myThread, fgThread, true);",
		"    ShowWindow(handle, 9);",
		"    bool raised = SetForegroundWindow(handle);",
		"    AttachThreadInput(myThread, fgThread, false);",
		"    if (!raised) {",
		"      keybd_event(0x12, 0, 0, UIntPtr.Zero);",
		"      System.Threading.Thread.Sleep(40);",
		"      keybd_event(0x12, 0, 2, UIntPtr.Zero);",
		"      raised = SetForegroundWindow(handle);",
		"    }",
		"    return raised;",
		"  }",
		"  public static string Front() {",
		"    return Title(GetForegroundWindow());",
		"  }",
		"}",
	].join("\n");
}

/**
 * PowerShell that opens `target` and raises the window it produced.
 *
 * The verdict line is what the caller reads: the helper must never be trusted
 * to fail loudly, only to say what happened. `found` is the poll on which the
 * new window appeared, -2 when only the title matched (an existing window was
 * reused) and -1 when no window could be found.
 */
export function windowsActivateScript(target) {
	const quotedPath = "'" + String(target).replace(/\//g, "\\").replace(/'/g, "''") + "'";
	const quotedName = "'" + folderName(target).replace(/'/g, "''") + "'";
	return [
		"$ErrorActionPreference = 'SilentlyContinue'",
		"$targetPath = " + quotedPath,
		"$targetName = " + quotedName,
		"$raised = $false",
		"$found = -1",
		"$handle = [long]0",
		'Add-Type -TypeDefinition @"',
		activateClassSource(),
		'"@',
		"$before = @{}",
		"foreach ($window in [DshReveal]::Windows()) { $before[[string]$window] = $true }",
		"Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"' + $targetPath + '\"')",
		// Proof the folder was opened, emitted before the polling loop: a helper
		// killed during Add-Type compilation never reaches Start-Process, and the
		// caller must be able to tell that apart from a slow raise.
		"Write-Output 'OPENED'",
		"for ($i = 0; $i -lt " + ACTIVATE_ATTEMPTS + "; $i++) {",
		"  $fresh = @(@([DshReveal]::Windows()) | Where-Object { -not $before.ContainsKey([string]$_) })",
		"  if ($fresh.Count -gt 0) { $handle = [long]$fresh[0]; $found = $i; break }",
		"  Start-Sleep -Milliseconds 100",
		"}",
		"if ($handle -eq 0) {",
		"  $handle = [DshReveal]::ByTitle($targetName)",
		"  if ($handle -ne 0) { $found = -2 }",
		"}",
		"if ($handle -ne 0) { $raised = [DshReveal]::Raise($handle) }",
		"Write-Output ('VERDICT raised=' + $raised + ' found=' + $found + ' front=' + [DshReveal]::Front())",
	].join("\n");
}

/** Read the helper's verdict line out of its output. */
export function readVerdict(output) {
	const text = typeof output === "string" ? output : "";
	const match = /VERDICT raised=(True|False) found=(-?\d+)/i.exec(text);
	if (match === null) return { reported: false, raised: false, found: null };
	return { reported: true, raised: match[1].toLowerCase() === "true", found: Number(match[2]) };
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
 * Run the raise script as a hidden child and wait for its verdict, but never
 * longer than `timeoutMs`. A helper that overruns is killed, not left behind.
 */
function runHelper(command, args, spawnFn, timeoutMs) {
	return new Promise(function (resolvePromise) {
		let child;
		let output = "";
		let settled = false;
		let timer = null;
		const settle = function (result) {
			if (settled) return;
			settled = true;
			if (timer !== null) clearTimeout(timer);
			resolvePromise(result);
		};
		try {
			child = spawnFn(command, args, { detached: false, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
		} catch (error) {
			settle({ ran: false, timedOut: false, opened: false, verdict: readVerdict(""), error: error });
			return;
		}
		if (child.stdout && typeof child.stdout.on === "function") {
			child.stdout.on("data", function (chunk) {
				output += String(chunk);
			});
		}
		child.once("error", function (error) {
			settle({ ran: false, timedOut: false, opened: output.includes("OPENED"), verdict: readVerdict(output), error: error });
		});
		child.once("exit", function (code) {
			settle({ ran: true, timedOut: false, opened: output.includes("OPENED"), code: code, verdict: readVerdict(output), error: null });
		});
		timer = setTimeout(function () {
			try {
				if (typeof child.kill === "function") child.kill();
			} catch {
				// Nothing left to kill; the timeout result stands either way.
			}
			settle({ ran: true, timedOut: true, opened: output.includes("OPENED"), code: null, verdict: readVerdict(output), error: null });
		}, timeoutMs);
	});
}

/**
 * Open `target` in the desktop file manager.
 *
 * On Windows the helper both opens the folder and raises its window, because
 * the snapshot has to be taken before the window exists. If the helper cannot
 * even start - or ran but never proved it opened the folder (a timeout during
 * Add-Type compilation kills it before Start-Process) - the folder is opened
 * directly so the click still does something. Raising is best effort: `raised`
 * reports what happened, but a helper that is missing, slow or refuses can
 * never turn a working open into a failure.
 */
export async function reveal(target, options) {
	const settings = options || {};
	const platform = settings.platform || process.platform;
	const spawnFn = settings.spawn || spawn;
	const timeoutMs = typeof settings.activateTimeoutMs === "number" ? settings.activateTimeoutMs : ACTIVATE_TIMEOUT_MS;
	if (platform === "win32") {
		const helper = await runHelper(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", windowsActivateScript(target)],
			spawnFn,
			timeoutMs
		);
		// The verdict implies the whole script ran, OPENED line included. Without
		// either proof the folder may never have been opened at all.
		const confirmedOpen = helper.verdict.reported === true || helper.opened === true;
		if (helper.ran === false || !confirmedOpen) {
			const plan = revealCommand(platform, target);
			const fallback = await launch(plan.command, plan.args, spawnFn);
			if (fallback.error) {
				const message = fallback.error.message ? fallback.error.message : String(fallback.error);
				return { ok: false, message: message };
			}
			if (fallback.child && typeof fallback.child.unref === "function") fallback.child.unref();
			return { ok: true, path: target, raised: false, reported: false, timedOut: helper.timedOut === true };
		}
		return {
			ok: true,
			path: target,
			raised: helper.verdict.reported === true && helper.verdict.raised === true,
			reported: helper.verdict.reported,
			timedOut: helper.timedOut === true,
		};
	}
	const plan = revealCommand(platform, target);
	const opened = await launch(plan.command, plan.args, spawnFn);
	if (opened.error) {
		const message = opened.error.message ? opened.error.message : String(opened.error);
		return { ok: false, message: message };
	}
	if (opened.child && typeof opened.child.unref === "function") opened.child.unref();
	return { ok: true, path: target };
}
