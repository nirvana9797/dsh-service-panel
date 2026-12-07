/**
 * Relaunch-helper test: runs the real helper against throwaway processes.
 *
 * Each scenario starts a victim that holds the plan port, then asserts that the
 * helper waited for the socket to close (never for the pid alone), relaunched
 * the recorded command line, and reported what it did in its log.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
const { appendFileSync } = require("node:fs");
appendFileSync(process.argv[2], "relaunched\\n");
appendFileSync(process.argv[2], process.argv.includes("--no-open") ? "no-open\\n" : "open\\n");
console.log("dsh web: http://127.0.0.1:" + process.argv[3] + "/?token=test-token");
console.log("dsh web: opening the default browser; pass --no-open to disable");
`;

async function scenario(label, { mode, update, exitTimeoutMs, returnTo, relativeEntry, expectUpdateSkipped }) {
	const dir = mkdtempSync(join(tmpdir(), "dsc-helper-"));
	const port = await freePort();
	const logPath = join(dir, "helper.log");
	const markerPath = join(dir, "marker.txt");
	const victimPath = join(dir, "victim.cjs");
	const targetPath = join(dir, "target.cjs");
	writeFileSync(victimPath, victimSource, "utf8");
	writeFileSync(targetPath, relaunchSource, "utf8");
	writeFileSync(markerPath, "", "utf8");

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
		args: [relativeEntry ? "target.cjs" : targetPath, markerPath, String(port)],
		cwd: dir,
		env: { ...process.env, DSH_SERVICE_CONTROL_NO_BROWSER: "1" },
		port,
		log: logPath,
		update: update || null,
		returnTo: returnTo || null,
		exitTimeoutMs: exitTimeoutMs,
		readyTimeoutMs: 1500,
	};
	const planPath = join(dir, "plan.json");
	writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf8");

	const helper = spawn(process.execPath, [helperPath, planPath], {
		stdio: "ignore",
		env: {
			...process.env,
			DSH_SERVICE_CONTROL_NO_BROWSER: "1",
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

	check(label + ": helper exited cleanly", code === 0, code);
	check(label + ": helper logged its start", log.includes("helper started for pid " + victim.pid), log.slice(0, 300));
	check(label + ": helper saw the old process go away", /is gone after|force-stopped/.test(log), log);
	check(label + ": helper relaunched the command line", log.includes("relaunched pid "), log);
	check(label + ": helper finished", log.includes("helper finished"), log);
	check(label + ": a progress page listened", log.includes("progress page listening at http://127.0.0.1:"), log.slice(0, 500));
	const helperStartedAt = logTime(log, "helper started");
	const progressListeningAt = logTime(log, "progress page listening");
	check(label + ": the progress page is up within two seconds", helperStartedAt !== null && progressListeningAt !== null && progressListeningAt - helperStartedAt <= 2000, { helperStartedAt, progressListeningAt });
	check(label + ": the progress page reached ready", log.includes("progress ready at "), log.slice(-500));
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
			check(label + ": a failed update is reported, not fatal", log.includes("update failed"), log);
		}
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
console.log("helper smoke: OK (6 scenarios)");
