/**
 * Behaviour tests for the safety gate and the scheduled stop.
 *
 * Each case runs a real child harness process (tests/fixtures/host-child.mjs)
 * that loads lib/index.js with a fake ctx holding one running agent, then drives
 * one RPC through the real HTTP handler. The assertions are about what the host
 * half decides and what it leaves behind on disk, not about its internals.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CHILD = fileURLToPath(new URL("./fixtures/host-child.mjs", import.meta.url));
const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

/** Run one child mode and return its parsed output. */
function runChild(mode) {
	const started = spawnSync(process.execPath, [CHILD, mode], {
		encoding: "utf8",
		timeout: 30000,
		env: Object.assign({}, process.env, { DSH_SERVICE_CONTROL_NO_BROWSER: "1" })
	});
	const out = String(started.stdout || "");
	const line = (prefix) => {
		for (const raw of out.split(/\r?\n/)) {
			if (raw.startsWith(prefix + " ")) return raw.slice(prefix.length + 1);
		}
		return null;
	};
	const parse = (prefix) => {
		const text = line(prefix);
		if (text === null) return null;
		try {
			return JSON.parse(text);
		} catch {
			return null;
		}
	};
	return { code: started.status, out: out, err: String(started.stderr || ""), state: line("STATE"), result: parse("RESULT"), status: parse("STATUS"), refused: parse("REFUSED") };
}

function historyOf(state) {
	if (state === null) return null;
	const path = state + "/dsh-service-panel/history.json";
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

// --- a restart is refused while a turn is running ----------------------------
{
	const run = runChild("refuse");
	check("refuse: the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	check("refuse: restart reports ok false", run.result !== null && run.result.ok === false, run.result);
	check("refuse: restart is refused as active-work", run.result !== null && run.result.error.code === "active-work", run.result && run.result.error);
	check("refuse: the refusal names the running agent", run.result !== null && /1 running agent/.test(run.result.error.message), run.result && run.result.error.message);
	check("refuse: the refusal lists what is running", run.result !== null && run.result.error.details.agents.length === 1 && run.result.error.details.agents[0].id === "sess-1", run.result && run.result.error.details);
	check("refuse: the refusal offers the two ways forward", run.result !== null && typeof run.result.error.details.hint === "string" && /force/.test(run.result.error.details.hint), run.result && run.result.error.details);
	const history = historyOf(run.state);
	check("refuse: the refusal is recorded", history !== null && history.entries.length === 1, history);
	check("refuse: the recorded entry names the cause", history !== null && history.entries[0].errorCode === "active-work", history && history.entries[0]);
	check("refuse: the recorded entry keeps the trigger", history !== null && history.entries[0].trigger === "manual", history && history.entries[0]);
}

// --- a stop is refused too ---------------------------------------------------
{
	const run = runChild("refuse-stop");
	check("refuse-stop: the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	check("refuse-stop: stop is refused as active-work", run.result !== null && run.result.ok === false && run.result.error.code === "active-work", run.result);
	const history = historyOf(run.state);
	check("refuse-stop: the refusal is recorded as a stop", history !== null && history.entries[0].action === "stop", history && history.entries[0]);
}

// --- a refused manual action leaves an armed timer alone ---------------------
for (const mode of ["schedule-refuse", "schedule-stop-refuse"]) {
	const run = runChild(mode);
	check(mode + ": the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	check(mode + ": the schedule was accepted first", run.result !== null && run.result.ok === true && run.result.scheduled === true, run.result);
	check(mode + ": the manual action is refused", run.refused !== null && run.refused.ok === false && run.refused.error.code === "active-work", run.refused);
	check(mode + ": the user timer survives the refusal", run.status !== null && run.status.scheduledRestart !== null && typeof run.status.scheduledRestart.dueAt === "string", run.status && run.status.scheduledRestart);
}

// --- force is the documented way past the gate -------------------------------
{
	const run = runChild("force");
	check("force: the child exits through the shutdown path", run.code === 0, { code: run.code, err: run.err });
	check("force: the stop is accepted", run.result !== null && run.result.ok === true && run.result.action === "stop", run.result);
	const history = historyOf(run.state);
	check("force: the accepted stop is recorded as forced", history !== null && history.entries[0].forced === true, history && history.entries[0]);
}

// --- a delayed stop answers first and leaves later ---------------------------
{
	const run = runChild("delay");
	check("delay: the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	check("delay: the stop is accepted as scheduled", run.result !== null && run.result.ok === true && run.result.scheduled === true, run.result);
	check("delay: the mode is delay", run.result !== null && run.result.mode === "delay", run.result && run.result.mode);
	check("delay: a due time is reported", run.result !== null && typeof run.result.dueAt === "string" && run.result.dueAt.length > 0, run.result && run.result.dueAt);
	check("delay: the message names the wait", run.result !== null && /will stop in/.test(run.result.message), run.result && run.result.message);
	const history = historyOf(run.state);
	check("delay: the scheduled stop is recorded", history !== null && history.entries[0].mode === "delay" && typeof history.entries[0].dueAt === "string", history && history.entries[0]);
}

// --- with the safety gate off, live work must not cancel a delayed stop ------
{
	const run = runChild("delay-safety-off");
	check("delay-safety-off: the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	const history = historyOf(run.state);
	check("delay-safety-off: the stop actually fired", history !== null && typeof history.entries[0].firedAt === "string", history && history.entries[0]);
	check("delay-safety-off: the stop was not cancelled", history !== null && history.entries[0].outcome !== "cancelled", history && history.entries[0]);
}

// --- an idle stop leaves as soon as the harness is free ----------------------
{
	const run = runChild("idle");
	check("idle: the child exits cleanly", run.code === 0, { code: run.code, err: run.err });
	check("idle: the stop is accepted as scheduled", run.result !== null && run.result.ok === true && run.result.scheduled === true, run.result);
	check("idle: the mode is idle", run.result !== null && run.result.mode === "idle" && run.result.waitForIdle === true, run.result);
	check("idle: an idle stop has no due time", run.result !== null && run.result.dueAt === null, run.result && run.result.dueAt);
	check("idle: the message explains the wait", run.result !== null && /as soon as its work is finished/.test(run.result.message), run.result && run.result.message);
}

// --- an idle stop that never becomes idle is cancelled, not forced -----------
{
	const run = runChild("idle-timeout");
	check("idle-timeout: the child stays alive to report", run.code === 0, { code: run.code, err: run.err });
	check("idle-timeout: the stop was accepted first", run.result !== null && run.result.ok === true && run.result.mode === "idle", run.result);
	check("idle-timeout: the process is still running", run.status !== null && typeof run.status.pid === "number", run.status);
	check("idle-timeout: nothing is scheduled any more", run.status !== null && run.status.scheduledStop === null, run.status && run.status.scheduledStop);
	check("idle-timeout: nothing is pending any more", run.status !== null && run.status.pending === null, run.status && run.status.pending);
	check("idle-timeout: the cancellation is explained", run.status !== null && run.status.lastStop !== null && run.status.lastStop.outcome === "deferred", run.status && run.status.lastStop);
	check("idle-timeout: the cancellation names active work", run.status !== null && run.status.lastStop.detail === "active-work", run.status && run.status.lastStop);
	check("idle-timeout: the status still reports the running agent", run.status !== null && run.status.activity.active === true && run.status.activity.items.length === 1, run.status && run.status.activity);
	const history = historyOf(run.state);
	check("idle-timeout: the cancelled stop is settled", history !== null && history.entries[0].outcome === "cancelled", history && history.entries[0]);
	check("idle-timeout: the cancelled stop names active work", history !== null && history.entries[0].detail === "active-work", history && history.entries[0]);
}

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("safety gate: OK (9 modes)");
