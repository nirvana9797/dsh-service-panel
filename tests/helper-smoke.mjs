/**
 * Relaunch-helper test: runs the real helper against throwaway processes.
 *
 * Each scenario starts a victim that holds the plan port, then asserts that the
 * helper waited for the socket to close (never for the pid alone), relaunched
 * the recorded command line, and reported what it did in its log.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const helperPath = join(here, "..", "lib", "relaunch-helper.mjs");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

function freePort() {
	return new Promise((resolve) => {
		const server = createServer();
		server.listen(0, "127.0.0.1", () => {
			const port = server.address().port;
			server.close(() => resolve(port));
		});
	});
}

function waitFor(predicate, timeoutMs, intervalMs = 100) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve) => {
		const tick = () => {
			if (predicate()) return resolve(true);
			if (Date.now() > deadline) return resolve(false);
			setTimeout(tick, intervalMs);
		};
		tick();
	});
}

function logTime(log, needle) {
	for (const line of log.split(/\r?\n/)) {
		if (!line.includes(needle)) continue;
		const stamped = /^\[([^\]]+)\]/.exec(line);
		if (stamped !== null && Number.isFinite(Date.parse(stamped[1]))) return Date.parse(stamped[1]);
	}
	return null;
}

async function listening(port) {
	try {
		await fetch("http://127.0.0.1:" + port + "/", { signal: AbortSignal.timeout(500) });
		return true;
	} catch {
		return false;
	}
}

const victimSource = `
const http = require("node:http");
const port = Number(process.argv[2]);
const mode = process.argv[3];
const server = http.createServer((req, res) => res.end("ok"));
server.listen(port, "127.0.0.1", () => {
	if (mode === "exit") setTimeout(() => process.exit(0), 1200);
});
process.on("SIGTERM", () => {});
process.on("SIGINT", () => {});
`;

// Prints the same token line the harness prints, so announce() reaches the
// browser step and the suppression flag can be observed.
const relaunchSource = `
const { appendFileSync, readFileSync } = require("node:fs");
const marker = process.argv[2];
appendFileSync(marker, "relaunched\\n");
appendFileSync(marker, process.argv.includes("--no-open") ? "no-open\\n" : "open\\n");
const mode = process.argv[4] || "ready";
const runs = readFileSync(marker, "utf8").split("relaunched").length - 1;
const ready = mode === "ready" || (mode === "second" && runs >= 2);
if (ready) {
	console.log("dsh web: http://127.0.0.1:" + process.argv[3] + "/?token=test-token");
	console.log("dsh web: opening the default browser; pass --no-open to disable");
}
`;

async function scenario(label, { mode, update, rollback, exitTimeoutMs, returnTo, relativeEntry, expectUpdateSkipped, expectRollback, relaunchMode, fakeNpm }) {
	const dir = mkdtempSync(join(tmpdir(), "dsc-helper-"));
	const port = await freePort();
	const logPath = join(dir, "helper.log");
	const markerPath = join(dir, "marker.txt");
	const victimPath = join(dir, "victim.cjs");
	const targetPath = join(dir, "target.cjs");
	writeFileSync(victimPath, victimSource, "utf8");
	writeFileSync(targetPath, relaunchSource, "utf8");
	writeFileSync(markerPath, "", "utf8");

	// A stand-in npm keeps the rollback scenario offline: it records the install
	// lines and succeeds, so the helper's own rollback logic is what gets tested.
	let fakeDir = null;
	if (fakeNpm) {
		fakeDir = join(dir, "bin");
		mkdirSync(fakeDir, { recursive: true });
		const callsPath = join(dir, "npm-calls.txt");
		writeFileSync(callsPath, "", "utf8");
		if (process.platform === "win32") {
			writeFileSync(join(fakeDir, "npm.cmd"), '@echo %* >> "' + callsPath + '"\r\n@exit /b 0\r\n', "utf8");
		} else {
			writeFileSync(join(fakeDir, "npm"), '#!/bin/sh\necho "$@" >> "' + callsPath + '"\nexit 0\n', { encoding: "utf8", mode: 0o755 });
		}
	}

	const victim = spawn(process.execPath, [victimPath, String(port), mode], { stdio: "ignore" });
	// Wait for the victim to actually hold the port before the helper starts.
	let ready = false;
	const readyDeadline = Date.now() + 5000;
	while (!ready && Date.now() < readyDeadline) {
		ready = await listening(port);
		if (!ready) await new Promise((resolve) => setTimeout(resolve, 100));
	}
	check(label + ": victim is listening", ready, port);

	const plan = {
		pid: victim.pid,
		node: process.execPath,
		args: [relativeEntry ? "target.cjs" : targetPath, markerPath, String(port), relaunchMode || "ready"],
		cwd: dir,
		env: { ...process.env, DSH_SERVICE_CONTROL_NO_BROWSER: "1" },
		port,
		log: logPath,
		update: update || null,
		rollback: rollback || null,
		returnTo: returnTo || null,
		exitTimeoutMs: exitTimeoutMs,
		readyTimeoutMs: 1500,
	};
	const planPath = join(dir, "plan.json");
	writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf8");

	// A stand-in npm is prepended to the helper's own PATH: installVersion runs
	// npm as a child of the helper, so plan.env is the wrong place for it.
	const helperEnv = { ...process.env, DSH_SERVICE_CONTROL_NO_BROWSER: "1" };
	if (fakeDir !== null) {
		for (const key of Object.keys(helperEnv)) {
			if (key.toLowerCase() === "path") delete helperEnv[key];
		}
		helperEnv.PATH = fakeDir + delimiter + process.env.PATH;
	}
	const helper = spawn(process.execPath, [helperPath, planPath], {
		stdio: "ignore",
		env: {
			...helperEnv,
			// Keep a real npm install out of the test: an unreachable registry fails fast.
			npm_config_registry: "http://127.0.0.1:1/",
			npm_config_fetch_retries: "0",
			npm_config_fetch_timeout: "2000",
		},
	});
	const code = await new Promise((resolve) => {
		const timer = setTimeout(() => {
			helper.kill();
			resolve("timeout");
		}, 60000);
		helper.once("exit", (exitCode) => {
			clearTimeout(timer);
			resolve(exitCode);
		});
	});

	const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
	const marker = existsSync(markerPath) ? readFileSync(markerPath, "utf8") : "";
	if (!victim.killed) {
		try {
			victim.kill();
		} catch {
			/* already gone */
		}
	}

	// A restart whose service never came up is a failure: the helper must say so
	// with the same bracketed marker every other abort uses, and exit non-zero.
	const expectReady = expectRollback === undefined || expectRollback === "ok";
	check(label + ": helper exited cleanly", expectReady ? code === 0 : code !== 0 && code !== "timeout", code);
	check(label + ": helper logged its start", log.includes("helper started for pid " + victim.pid), log.slice(0, 300));
	check(label + ": helper saw the old process go away", /is gone after|force-stopped/.test(log), log);
	check(label + ": helper relaunched the command line", log.includes("relaunched pid "), log);
	if (expectReady) {
		check(label + ": helper finished", log.includes("helper finished"), log);
	} else {
		check(label + ": a failed restart is not a finish", !log.includes("helper finished"), log);
		check(label + ": a failed restart leaves a failure marker", log.includes("aborted: [relaunch-failed]"), log);
	}
	check(label + ": a progress page listened", log.includes("progress page listening at http://127.0.0.1:"), log.slice(0, 500));
	const helperStartedAt = logTime(log, "helper started");
	const progressListeningAt = logTime(log, "progress page listening");
	check(label + ": the progress page is up within two seconds", helperStartedAt !== null && progressListeningAt !== null && progressListeningAt - helperStartedAt <= 2000, { helperStartedAt, progressListeningAt });
	if (expectReady) {
		check(label + ": the progress page reached ready", log.includes("progress ready at "), log.slice(-500));
	}
	const browserTargets = log.split(/\r?\n/).filter((line) => line.includes("browser suppressed by") || line.includes("browser opened at"));
	check(label + ": exactly one browser target is opened", browserTargets.length === 1, browserTargets);
	check(label + ": relaunched process ran", marker.includes("relaunched"), marker);
	check(label + ": the relaunch suppresses the harness browser launch", marker.includes("no-open"), marker);
	check(label + ": the browser was suppressed, not launched", log.includes("browser suppressed") && !log.includes("browser opened at"), log.slice(-400));
	check(label + ": the plan file is removed once it is read", existsSync(planPath) === false, planPath);
	if (mode === "stubborn") {
		check(label + ": stubborn process was force-stopped", log.includes("force-stopped") || log.includes("forcing termination"), log);
	}
	if (update) {
		if (expectUpdateSkipped) {
			check(label + ": an invalid update target is skipped", log.includes("update skipped"), log);
			check(label + ": nothing was installed for an invalid target", !log.includes("installing "), log);
		} else {
			check(label + ": update was attempted", log.includes("installing "), log);
			// The offline scenarios use a stand-in npm, so the install succeeds and
			// the failure under test is the one after it (a server that never answers).
			if (fakeNpm) {
				check(label + ": the update installed", log.includes("update installed: " + update.package + "@" + update.version), log);
			} else {
				check(label + ": a failed update is reported, not fatal", log.includes("update failed"), log);
			}
		}
	}

	// The rollback is the whole point of these scenarios: an update that installs
	// but never answers must restore the previous version exactly once.
	const rollbackStarts = log.split(/\r?\n/).filter((line) => line.includes("auto rollback started")).length;
	const npmCalls = fakeNpm && existsSync(join(dir, "npm-calls.txt")) ? readFileSync(join(dir, "npm-calls.txt"), "utf8") : "";
	if (expectRollback === "ok") {
		check(label + ": the update installed first", log.includes("update installed: " + update.package + "@" + update.version), log);
		check(label + ": the rollback names the previous version", log.includes("auto rollback started: restoring " + rollback.package + "@" + rollback.version), log);
		check(label + ": the previous version was installed", log.includes("auto rollback installed: " + rollback.package + "@" + rollback.version), log);
		check(label + ": the restored version came up", log.includes("progress ready at "), log.slice(-500));
		check(label + ": the rollback runs once", rollbackStarts === 1, rollbackStarts);
		const updateAt = npmCalls.indexOf(update.package + "@" + update.version);
		const backAt = npmCalls.indexOf(rollback.package + "@" + rollback.version);
		check(label + ": npm installed both versions", updateAt >= 0 && backAt >= 0, npmCalls);
		check(label + ": the rollback came after the update", updateAt >= 0 && backAt > updateAt, npmCalls);
	}
	if (expectRollback === "failed") {
		check(label + ": the rollback was attempted exactly once", rollbackStarts === 1, rollbackStarts);
		check(label + ": the previous version was installed", log.includes("auto rollback installed: " + rollback.package + "@" + rollback.version), log);
		check(label + ": a second failure is reported", log.includes("auto rollback failed: the restored version did not become ready"), log.slice(-600));
		check(label + ": a failed rollback never claims readiness", !log.includes("progress ready at "), log.slice(-400));
	}
	if (expectRollback === "none") {
		check(label + ": no rollback without a target", !log.includes("auto rollback started"), log.slice(-400));
		// Either explanation is honest: a process that exits is reported as such, and
		// one that stays up but never binds is reported as a timeout.
		check(label + ": the timeout is still explained", log.includes("never answered on port") || log.includes("exited before it was ready"), log.slice(-400));
	}
	if (returnTo) {
		// The token comes from the new process; everything else from the plan.
		const expected = "http://127.0.0.1:" + port + "/settings?token=test-token&tab=2#top";
		check(label + ": the recorded view is restored", log.includes(expected), log.slice(-500));
		check(label + ": the fresh token is kept", log.includes("token=test-token"), log.slice(-500));
		// A broken restore would point the page at the bare root instead of the recorded view.


		check(label + ": exactly one browser target is opened", browserTargets.length === 1, browserTargets);
		check(label + ": the bare root is not opened", browserTargets.every((line) => !line.includes(":" + port + "/?token=test-token")), browserTargets);
	}
	rmSync(dir, { recursive: true, force: true });
}

await scenario("graceful exit", { mode: "exit", exitTimeoutMs: 6000 });
await scenario("stubborn process", { mode: "ignore", exitTimeoutMs: 3000 });
await scenario("failed update", {
	mode: "exit",
	update: { package: "@deepseek-ai/dsh", version: "0.0.0-does-not-exist", distTag: "latest" },
	exitTimeoutMs: 6000,
});
await scenario("restored view", { mode: "exit", exitTimeoutMs: 6000, returnTo: "/settings?tab=2#top" });
await scenario("relative entry", { mode: "exit", exitTimeoutMs: 6000, relativeEntry: true });
// A tampered plan must never reach the shell: an invalid package is skipped.
await scenario("invalid update target", {
	mode: "exit",
	update: { package: "foo & calc", version: "1.0.0", distTag: "latest" },
	exitTimeoutMs: 6000,
	expectUpdateSkipped: true,
});

// An update that installs but never answers rolls back to the recorded version.
await scenario("auto rollback", {
	mode: "exit",
	update: { package: "@deepseek-ai/dsh", version: "0.15.0", distTag: "latest" },
	rollback: { package: "@deepseek-ai/dsh", version: "0.14.2" },
	fakeNpm: true,
	relaunchMode: "second",
	exitTimeoutMs: 6000,
	expectRollback: "ok",
});
await scenario("auto rollback fails", {
	mode: "exit",
	update: { package: "@deepseek-ai/dsh", version: "0.15.0", distTag: "latest" },
	rollback: { package: "@deepseek-ai/dsh", version: "0.14.2" },
	fakeNpm: true,
	relaunchMode: "silent",
	exitTimeoutMs: 6000,
	expectRollback: "failed",
});
await scenario("no rollback without a target", {
	mode: "exit",
	update: { package: "@deepseek-ai/dsh", version: "0.15.0", distTag: "latest" },
	fakeNpm: true,
	relaunchMode: "silent",
	exitTimeoutMs: 6000,
	expectRollback: "none",
});

// A damaged plan must leave a diagnosable failure instead of a silent crash.
const brokenDir = mkdtempSync(join(tmpdir(), "dsc-helper-broken-"));
const brokenPlanPath = join(brokenDir, "restart-broken.json");
const brokenLogPath = join(brokenDir, "restart-broken.log");
writeFileSync(brokenPlanPath, "{not json", "utf8");
const brokenHelper = spawn(process.execPath, [helperPath, brokenPlanPath], { stdio: "ignore" });
const brokenCode = await new Promise((resolve) => {
	const timer = setTimeout(() => {
		brokenHelper.kill();
		resolve("timeout");
	}, 10000);
	brokenHelper.once("exit", (exitCode) => {
		clearTimeout(timer);
		resolve(exitCode);
	});
});
const brokenLog = existsSync(brokenLogPath) ? readFileSync(brokenLogPath, "utf8") : "";
check("a damaged plan exits non-zero", brokenCode !== 0 && brokenCode !== "timeout", brokenCode);
check("a damaged plan leaves a failure marker", brokenLog.includes("aborted: [plan-invalid]"), brokenLog);
rmSync(brokenDir, { recursive: true, force: true });

// A syntactically valid but incomplete plan must fail the same readable way.
const incompleteDir = mkdtempSync(join(tmpdir(), "dsc-helper-incomplete-"));
const incompletePlanPath = join(incompleteDir, "restart-incomplete.json");
const incompleteLogPath = join(incompleteDir, "restart-incomplete.log");
writeFileSync(incompletePlanPath, "{}", "utf8");
const incompleteHelper = spawn(process.execPath, [helperPath, incompletePlanPath], { stdio: "ignore" });
const incompleteCode = await new Promise((resolve) => {
	const timer = setTimeout(() => {
		incompleteHelper.kill();
		resolve("timeout");
	}, 10000);
	incompleteHelper.once("exit", (exitCode) => {
		clearTimeout(timer);
		resolve(exitCode);
	});
});
const incompleteLog = existsSync(incompleteLogPath) ? readFileSync(incompleteLogPath, "utf8") : "";
check("an incomplete plan exits non-zero", incompleteCode !== 0 && incompleteCode !== "timeout", incompleteCode);
check("an incomplete plan leaves a failure marker", incompleteLog.includes("aborted: [plan-invalid]"), incompleteLog);
rmSync(incompleteDir, { recursive: true, force: true });

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("helper smoke: OK (9 scenarios)");
