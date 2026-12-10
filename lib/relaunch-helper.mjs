/**
 * Relaunch helper for dsh-service-panel.
 *
 * Runs detached from the harness process: opens a local progress page, waits
 * for the old process to disappear, starts the exact same command line again,
 * then points the progress page at the fresh token URL printed by the new
 * process - at the view the user was looking at before the restart when the
 * plan carries one.
 *
 * Never spawn this through a shell. On Windows a /bin/sh launch fails with
 * ENOENT, and an unhandled 'error' event would take the harness down with it,
 * so everything here uses process.execPath and explicit error listeners.
 *
 * Privilege: the only pid this file ever signals is plan.pid, the harness that
 * wrote the plan. It never enumerates, scans, or terminates any other process.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { browserCommand } from "./browser.mjs";
import { startProgressServer } from "./progress-page.mjs";
import { parseVersion } from "./version.js";

const planPath = process.argv[2];
// A missing or damaged plan must not turn into a silent helper crash: the old
// process has already been told to exit, so leave the same restart log with a
// failure marker the history reader can diagnose.
function usablePlan(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	if (typeof value.pid !== "number" || !Number.isInteger(value.pid) || value.pid <= 0) return false;
	if (typeof value.node !== "string" || value.node === "") return false;
	if (!Array.isArray(value.args) || !value.args.every(function (arg) { return typeof arg === "string"; })) return false;
	if (typeof value.cwd !== "string" || value.cwd === "") return false;
	if (typeof value.log !== "string" || value.log === "") return false;
	if (value.env === null || typeof value.env !== "object" || Array.isArray(value.env)) return false;
	return true;
}
let plan;
try {
	const parsed = JSON.parse(readFileSync(planPath, "utf8"));
	if (!usablePlan(parsed)) throw new Error("the plan is missing required fields");
	plan = parsed;
} catch (error) {
	try {
		const fallback = typeof planPath === "string" && planPath.endsWith(".json")
			? planPath.slice(0, -5) + ".log"
			: "dsh-service-panel-helper.log";
		appendFileSync(fallback, "[" + new Date().toISOString() + "] aborted: [plan-invalid] " + (error && error.message ? error.message : String(error)) + "\n");
	} catch {
		/* nowhere left to write */
	}
	process.exit(1);
}
// The plan carries a full copy of the process environment, secrets included.
// Read it once, then remove it: the log keeps the operational record.
try {
	rmSync(planPath, { force: true });
} catch {
	/* a locked plan is removed by a later restart's pruning pass */
}
// The helper's own readiness probes are loopback-only. On Node builds that
// honour proxy environment variables, an inherited proxy must never intercept
// 127.0.0.1 (that would read as "server gone" while it is still serving). npm
// install still gets the proxy for the registry; only loopback is exempted.
process.env.NO_PROXY = "127.0.0.1,localhost,::1";
process.env.no_proxy = process.env.NO_PROXY;
const startedAt = Date.now();
// Set once the loopback progress page is listening; fail() uses it to explain
// a late error to the browser instead of leaving the tab on the last stage.
let progress = null;

function log(line) {
	try {
		appendFileSync(plan.log, "[" + new Date().toISOString() + "] " + line + "\n");
	} catch {
		/* logging must never take the helper down */
	}
}

function delay(ms) {
	return new Promise(function (done) {
		setTimeout(done, ms);
	});
}

function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return Boolean(error) && error.code === "EPERM";
	}
}

function describe(error) {
	return error && error.message ? error.message : String(error);
}

/**
 * Abort with a machine-readable reason.
 *
 * The bracketed code is what the panel's history reads back to diagnose a
 * failed restart, so it must stay stable: cwd-missing, node-missing,
 * args-missing, entry-missing, stop-failed, relaunch-failed.
 */
function fail(code, reason) {
	log("aborted: [" + code + "] " + reason);
	if (progress !== null) {
		try {
			progress.setFailed(code + ": " + reason);
		} catch {
			/* the page is best effort */
		}
	}
	const error = new Error(reason);
	error.serviceControlAbort = true;
	throw error;
}

/**
 * The URL to open: the fresh token URL, moved onto the recorded view.
 *
 * The token is minted per boot and must come from the new process; everything
 * else (path, query without the token, hash) is restored from the plan so a
 * restart lands on the same session or settings page instead of the root.
 */
function restoreView(tokenUrl) {
	const returnTo = typeof plan.returnTo === "string" && plan.returnTo !== "" ? plan.returnTo : null;
	if (returnTo === null) return tokenUrl;
	let base;
	let view;
	try {
		base = new URL(tokenUrl);
		view = new URL(returnTo, base);
	} catch {
		return tokenUrl;
	}
	const params = new URLSearchParams();
	const token = base.searchParams.get("token");
	if (token !== null) params.set("token", token);
	for (const pair of view.searchParams) {
		if (pair[0] === "token") continue;
		params.append(pair[0], pair[1]);
	}
	const query = params.toString();
	base.pathname = view.pathname === "" ? "/" : view.pathname;
	base.search = query === "" ? "" : "?" + query;
	base.hash = view.hash;
	return base.toString();
}

function openInBrowser(url) {
	// Headless runs (CI, smoke tests) must not pop a browser window.
	if (process.env.DSH_SERVICE_CONTROL_NO_BROWSER === "1") {
		log("browser suppressed by DSH_SERVICE_CONTROL_NO_BROWSER: " + url);
		return;
	}
	const launch = browserCommand(url);
	try {
		const child = spawn(launch.command, launch.args, { detached: true, stdio: "ignore", windowsHide: true });
		child.on("error", function (error) {
			log("browser launcher failed: " + describe(error));
		});
		child.unref();
		log("browser opened at " + url);
	} catch (error) {
		log("browser launcher threw: " + describe(error));
	}
}

async function probe(url) {
	try {
		const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2500) });
		return { status: response.status, error: null };
	} catch (error) {
		return { status: 0, error };
	}
}

// The log also receives the relaunched harness's stdout, so it can grow far
// beyond the token line. Scan only the bytes appended since the previous poll
// and remember the last real URL seen, instead of re-reading the whole file on
// every beat of announce().
let logScannedBytes = 0;
let logCarry = "";
let lastTokenUrl = null;
function tokenUrlFromLog() {
	let fd;
	try {
		fd = openSync(plan.log, "r");
	} catch {
		return lastTokenUrl;
	}
	try {
		const size = fstatSync(fd).size;
		if (size < logScannedBytes) {
			// The file was truncated or replaced: start the scan over.
			logScannedBytes = 0;
			logCarry = "";
			lastTokenUrl = null;
		}
		const length = size - logScannedBytes;
		if (length > 0) {
			const buffer = Buffer.alloc(length);
			readSync(fd, buffer, 0, length, logScannedBytes);
			logScannedBytes = size;
			const lines = (logCarry + buffer.toString("utf8")).split(/\r?\n/);
			// The last piece may be a half-written line; keep it for the next poll.
			logCarry = lines.pop();
			// The harness may print other "dsh web:" lines after the token line, for
			// example "dsh web: opening the default browser; pass --no-open to disable".
			// Keep the last occurrence that actually carries a URL.
			const pattern = /dsh web:\s*(https?:\/\/[^\s]+)/g;
			for (const line of lines) {
				let match;
				pattern.lastIndex = 0;
				while ((match = pattern.exec(line)) !== null) lastTokenUrl = match[1];
			}
		}
		return lastTokenUrl;
	} catch {
		return lastTokenUrl;
	} finally {
		try {
			closeSync(fd);
		} catch {
			/* already closed */
		}
	}
}

/** True once the old server has stopped answering, i.e. its socket is closed. */
async function serverGone(target) {
	if (!plan.port) return !alive(plan.pid);
	const result = await probe(target);
	if (result.status !== 0) return false;
	// A timeout says nothing about the socket: the old process may merely be
	// busy. Only a refused/reset connection proves the listener is closed.
	const code = result.error && ((result.error.cause && result.error.cause.code) || result.error.code);
	return code === "ECONNREFUSED" || code === "ECONNRESET";
}

async function waitForExit() {
	const target = "http://127.0.0.1:" + plan.port + "/";
	const deadline = Date.now() + (plan.exitTimeoutMs || 20000);
	while (Date.now() < deadline) {
		// A terminated process can linger in the Windows process table while its
		// parent still holds a handle, so pid liveness alone never proves the
		// server is down. The closed listening socket is the real signal.
		if (!alive(plan.pid) || (await serverGone(target))) {
			log("old process " + plan.pid + " is gone after " + (Date.now() - startedAt) + "ms");
			return;
		}
		await delay(250);
	}
	log("old process still serving after the grace period; forcing termination");
	try {
		// plan.pid is the only pid this helper ever signals. On Windows no /T: this
		// helper is itself a child of the process being killed, so a tree kill would
		// take the helper down with it and nothing would relaunch. A POSIX SIGKILL
		// to that single pid likewise leaves the helper alive.
		if (process.platform === "win32") {
			spawnSync("taskkill", ["/PID", String(plan.pid), "/F"], { windowsHide: true, timeout: 8000 });
		} else {
			process.kill(plan.pid, "SIGKILL");
		}
	} catch (error) {
		log("force-stop failed: " + describe(error));
	}
	const hardDeadline = Date.now() + 8000;
	while (Date.now() < hardDeadline) {
		if (!alive(plan.pid) || (await serverGone(target))) {
			log("old process " + plan.pid + " force-stopped");
			return;
		}
		await delay(250);
	}
	fail("stop-failed", "could not stop pid " + plan.pid);
}

/**
 * Install the requested harness version while no harness process is running.
 *
 * Windows keeps the running process's files locked, so npm can only replace
 * them after the old process is gone - which is exactly where this runs.
 */
function installVersion(spec) {
	if (spec === null || typeof spec !== "object" || typeof spec.version !== "string") return false;
	// The plan lives in a user-writable directory and npm runs through a shell on
	// Windows, so the target is re-validated here: only a plain npm package name
	// and a semver version may reach the command line. A tampered plan is skipped,
	// never executed.
	const targetPackage = typeof spec.package === "string" ? spec.package : "";
	const validPackage = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(targetPackage);
	if (!validPackage || parseVersion(spec.version) === null) {
		log("update skipped: invalid package or version");
		return false;
	}
	// Windows resolves npm through the shell only, and an args array with
	// shell:true is deprecated (DEP0190); the package and version are validated
	// literals, so a single command string is safe here.
	const windows = process.platform === "win32";
	const target = targetPackage + "@" + spec.version;
	// With shell:true the shell owns the command line, so Windows must receive the
	// whole command as the file name and no arguments; otherwise npm reads the
	// joined string as a subcommand and answers "Unknown command".
	const command = windows ? "npm install -g " + target : "npm";
	const args = windows ? [] : ["install", "-g", target];
	log("installing " + target);
	let result = null;
	try {
		result = spawnSync(command, args, {
			windowsHide: true,
			shell: windows,
			timeout: 300000,
			encoding: "utf8"
		});
	} catch (error) {
		log("update spawn failed: " + describe(error));
		return false;
	}
	const output = ((result && (result.stderr || result.stdout)) || "").trim().slice(-800);
	if (!result || result.status !== 0) {
		log("update failed (code " + (result ? result.status : "?") + "): " + output);
		return false;
	}
	log("update installed: " + target);
	return true;
}

/** Install the version the plan asked for, if any. */
function applyUpdate() {
	if (!plan.update || typeof plan.update.version !== "string") return false;
	return installVersion(plan.update);
}

async function relaunch() {
	let out;
	try {
		mkdirSync(dirname(plan.log), { recursive: true });
		out = openSync(plan.log, "a");
	} catch (error) {
		fail("relaunch-failed", "could not open the relaunch log: " + describe(error));
	}
	// The helper already owns the visible browser flow (the progress page then
	// the fresh token URL). Suppress the harness's own browser launch so a
	// restart does not leave a second, unrelated tab behind.
	const args = plan.args.slice();
	if (!args.includes("--no-open")) args.push("--no-open");
	let child;
	try {
		child = spawn(plan.node, args, {
			cwd: plan.cwd,
			env: plan.env,
			detached: true,
			stdio: ["ignore", out, out],
			windowsHide: true
		});
	} catch (error) {
		fail("relaunch-failed", "relaunch spawn threw: " + describe(error));
	}
	const spawned = await new Promise(function (done) {
		let settled = false;
		child.once("spawn", function () {
			if (settled) return;
			settled = true;
			done(null);
		});
		child.once("error", function (error) {
			if (settled) return;
			settled = true;
			done(error);
		});
	});
	if (spawned !== null) fail("relaunch-failed", "relaunch failed: " + describe(spawned));
	child.unref();
	log("relaunched pid " + (child.pid === undefined ? "?" : child.pid));
	return child;
}

async function announce(page, options) {
	// A failed announce may be followed by an automatic rollback, so the page has
	// to keep saying "starting" instead of flashing a failure it can recover from.
	const mayRecover = Boolean(options && options.mayRecover === true);
	const target = "http://127.0.0.1:" + plan.port + "/";
	const deadline = Date.now() + (plan.readyTimeoutMs || 90000);
	let answered = false;
	while (Date.now() < deadline) {
		await delay(700);
		const tokenUrl = tokenUrlFromLog();
		if (tokenUrl !== null) {
			const url = restoreView(tokenUrl);
			log("progress ready at " + url);
			if (page !== null) {
				page.setReady(url);
				return url;
			}
			openInBrowser(url);
			return url;
		}
		if (!answered) {
			const probeResult = await probe(target);
			if (probeResult.status === 200 || probeResult.status === 401 || probeResult.status === 303) answered = true;
		}
	}
	if (answered) {
		log("the new server answers but printed no token URL; using the bare origin");
		if (page !== null) {
			page.setReady(target);
			return target;
		}
		openInBrowser(target);
		return target;
	}
	log("the new server never answered on port " + plan.port + "; see this log for its output");
	if (page !== null && !mayRecover) {
		page.setFailed("the new server never answered on port " + plan.port);
		await delay(2000);
	}
	return null;
}

/**
 * Keep the progress tab alive long enough to read the final state.
 *
 * A normal restart has a browser attached, so the page polls every 400ms and
 * navigates as soon as the helper publishes the token URL. If the launcher
 * never produced a page (for example a headless service), fall back to opening
 * the token URL directly, exactly like the old helper did.
 */
async function waitForProgressClient(page, readyUrl) {
	if (page === null || readyUrl === null) return;
	if (process.env.DSH_SERVICE_CONTROL_NO_BROWSER === "1") return;
	if (page.clientCount() > 0) {
		await delay(1200);
		return;
	}
	const seen = await Promise.race([
		page.firstClient.then(function () { return true; }),
		delay(5000).then(function () { return false; })
	]);
	if (!seen) {
		log("progress page was never loaded; opening the token URL directly");
		openInBrowser(readyUrl);
		return;
	}
	await delay(1200);
}

/**
 * The version to fall back to when the update never becomes ready.
 *
 * The plan carries it explicitly: the helper never guesses from history, and a
 * restart without an update has nothing to roll back to.
 */
function rollbackTarget() {
	const rollback = plan.rollback;
	if (rollback === null || typeof rollback !== "object" || Array.isArray(rollback)) return null;
	if (typeof rollback.version !== "string" || parseVersion(rollback.version) === null) return null;
	if (plan.update === null || typeof plan.update !== "object") return null;
	if (rollback.version === plan.update.version) return null;
	const targetPackage = typeof rollback.package === "string" ? rollback.package : "";
	if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(targetPackage)) return null;
	return { package: targetPackage, version: rollback.version };
}

/**
 * Stop the process this helper just started.
 *
 * The privilege rule stays "only pids this helper owns": plan.pid was recorded
 * by the harness, and this child was spawned here. Nothing else is signalled.
 * Windows needs taskkill because a detached child ignores a plain signal.
 */
async function stopChild(child) {
	const pid = child && typeof child.pid === "number" ? child.pid : null;
	if (pid === null) return;
	try {
		if (process.platform === "win32") {
			spawnSync("taskkill", ["/PID", String(pid), "/F"], { windowsHide: true, stdio: "ignore" });
		} else {
			try {
				process.kill(pid, "SIGTERM");
			} catch {
				/* already gone */
			}
		}
	} catch (error) {
		log("could not stop the failed process: " + describe(error));
	}
	const deadline = Date.now() + 8000;
	// Windows already force-killed; a POSIX child that ignores SIGTERM must not
	// keep holding the port into the rollback, so escalate halfway through.
	let escalated = process.platform === "win32";
	while (Date.now() < deadline) {
		if (!alive(pid)) return;
		if (!escalated && Date.now() >= deadline - 4000) {
			escalated = true;
			try {
				process.kill(pid, "SIGKILL");
				log("the failed process " + pid + " ignored SIGTERM; forcing termination");
			} catch {
				/* already gone */
			}
		}
		await delay(200);
	}
	log("the failed process " + pid + " is still running");
}

/**
 * Put the previous version back, once.
 *
 * Called only after an update installed and then never answered. It installs
 * the recorded version, starts the service again and waits for its token URL.
 * There is no retry loop: a second failure is reported, never chained.
 */
async function rollbackOnce(page, target) {
	log("auto rollback started: restoring " + target.package + "@" + target.version);
	if (page !== null) page.setStage("rolling-back", "");
	if (!installVersion(target)) {
		log("auto rollback failed: the previous version did not install");
		if (page !== null) page.setFailed("the previous version did not install");
		return null;
	}
	log("auto rollback installed: " + target.package + "@" + target.version);
	if (page !== null) page.setStage("starting", "");
	let readyUrl;
	try {
		await relaunch();
		readyUrl = await announce(page);
	} catch (error) {
		log("auto rollback failed: the restored version could not start: " + describe(error));
		if (page !== null) page.setFailed("the restored version could not start either");
		return null;
	}
	if (readyUrl === null) {
		log("auto rollback failed: the restored version did not become ready");
		if (page !== null) page.setFailed("the restored version did not become ready either");
	}
	return readyUrl;
}

async function main() {
	log("helper started for pid " + plan.pid + " on port " + plan.port);
	if (!existsSync(plan.cwd)) fail("cwd-missing", "working directory is missing: " + plan.cwd);
	if (!existsSync(plan.node)) fail("node-missing", "node binary is missing: " + plan.node);
	if (!Array.isArray(plan.args) || plan.args.length === 0) fail("args-missing", "no command line to relaunch");
	const entryPath = resolve(plan.cwd, plan.args[0]);
	if (!existsSync(entryPath)) fail("entry-missing", "harness entry is missing: " + entryPath);
	// Open a progress page before the old process has even exited. The user
	// gets a live tab immediately instead of staring at a dead one for the
	// 30-60 seconds the new plugin tree takes to load.
	try {
		progress = await startProgressServer({ logPath: plan.log });
		log("progress page listening at " + progress.url);
		openInBrowser(progress.url);
	} catch (error) {
		if (progress !== null) {
			try {
				progress.close();
			} catch {
				/* best effort */
			}
		}
		progress = null;
		log("progress page failed to start: " + describe(error));
	}
	if (progress !== null) progress.setStage("stopping", "");
	// There is no useful work for the helper while the new process boots, so
	// skip the old fixed 900ms pause: every millisecond here delays the relaunch.
	await waitForExit();
	if (progress !== null && plan.update && typeof plan.update.version === "string") progress.setStage("updating", "");
	applyUpdate();
	if (progress !== null) progress.setStage("starting", "");
	const child = await relaunch();
	// An update that installs but never boots leaves the user with no service at
	// all. Rolling back once - never in a loop - turns that into a restart that
	// merely kept the old version.
	const rollback = rollbackTarget();
	let readyUrl = await announce(progress, { mayRecover: rollback !== null });
	if (readyUrl === null && rollback !== null) {
		await stopChild(child);
		readyUrl = await rollbackOnce(progress, rollback);
	}
	await waitForProgressClient(progress, readyUrl);
	if (readyUrl === null) {
		// A restart whose service never came up is a failure, not a finish. Give an
		// attached progress tab a moment to read the failure state, then leave the
		// same bracketed marker every other abort uses: the history reader turns it
		// into a named diagnosis instead of recording a dead service as a success.
		if (progress !== null) {
			await delay(1500);
			progress.close();
		}
		log("aborted: [relaunch-failed] the service never became ready after the restart");
		process.exit(1);
	}
	if (progress !== null) progress.close();
	log("helper finished");
}

main().then(
	function () {
		process.exit(0);
	},
	function (error) {
		// A deliberate abort already logged its bracketed code; only an
		// unexpected exception needs the "helper crashed" marker.
		if (!(error && error.serviceControlAbort)) log("helper crashed: " + describe(error));
		if (progress !== null) {
			setTimeout(function () {
				process.exit(1);
			}, 1500);
			return;
		}
		process.exit(1);
	}
);
