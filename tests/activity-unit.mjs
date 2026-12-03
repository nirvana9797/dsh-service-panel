/**
 * Unit tests for the active-work probe.
 *
 * The probe decides whether a restart or a stop is refused, so the cases that
 * matter are: both registries present, only one present, none reachable, and a
 * registry that throws. An unreachable registry must never block the user.
 */
import { collectActivity, describeActivity } from "../lib/activity.js";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

/** A ctx shaped like cordis: reflect.get(name, strict) resolves optional services. */
function ctxWith(services) {
	return {
		reflect: {
			get(name) {
				return services[name];
			}
		}
	};
}

// --- both registries, work in flight -----------------------------------------
const busy = collectActivity(ctxWith({
	agents: { list: () => [{ session: { id: "sess-1" }, status: "running" }, { session: { id: "sess-2" }, status: "idle" }] },
	jobs: { list: () => [{ id: "job-1", label: "npm test", status: "running" }, { id: "job-2", status: "completed" }] }
}));
check("busy: probe is checked", busy.checked === true, busy.checked);
check("busy: work is detected", busy.active === true, busy);
check("busy: only running agents counted", busy.agents.length === 1 && busy.agents[0].id === "sess-1", busy.agents);
check("busy: only live jobs counted", busy.jobs.length === 1 && busy.jobs[0].id === "job-1", busy.jobs);
check("busy: items carry a kind", busy.items.length === 2 && busy.items[0].kind === "agent" && busy.items[1].kind === "job", busy.items);
check("busy: sources list both", busy.sources.join(",") === "agents,jobs", busy.sources);
check("busy: summary names both counts", describeActivity(busy) === "1 running agent(s) and 1 background job(s)", describeActivity(busy));

// --- stopping jobs still hold work -------------------------------------------
const stopping = collectActivity(ctxWith({ jobs: { list: () => [{ id: "job-3", status: "stopping" }] } }));
check("stopping: a stopping job still counts", stopping.active === true, stopping);

// --- only the job registry is reachable --------------------------------------
const jobsOnly = collectActivity(ctxWith({ jobs: { list: () => [] } }));
check("jobs only: probe is checked", jobsOnly.checked === true, jobsOnly);
check("jobs only: nothing is active", jobsOnly.active === false, jobsOnly);
check("jobs only: one source", jobsOnly.sources.join(",") === "jobs", jobsOnly.sources);
check("idle: summary says so", describeActivity(jobsOnly) === "no active work", describeActivity(jobsOnly));

// --- nothing reachable: unknown never blocks ---------------------------------
const blind = collectActivity({});
check("blind: probe reports unchecked", blind.checked === false, blind.checked);
check("blind: unknown does not count as work", blind.active === false, blind);
check("blind: the reason is explained", blind.error === "no activity registry is reachable", blind.error);
check("blind: summary is empty", describeActivity(blind) === "no active work", describeActivity(blind));

// --- a throwing property read must not escape --------------------------------
const hostile = {
	get reflect() {
		throw new Error("inactive context");
	},
	get agents() {
		throw new Error("cannot get property \"agents\" without inject");
	}
};
let escaped = null;
let hostileResult = null;
try {
	hostileResult = collectActivity(hostile);
} catch (error) {
	escaped = error;
}
check("hostile: no exception escapes", escaped === null, escaped && escaped.message);
check("hostile: reported as unchecked", hostileResult !== null && hostileResult.checked === false, hostileResult);

// --- a registry without list(), or list() throwing ---------------------------
const brokenList = collectActivity(ctxWith({ agents: { list: () => { throw new Error("boom"); } }, jobs: { notAList: true } }));
check("broken registry: no exception", brokenList.checked === false, brokenList);

// --- an agent without a session id still counts ------------------------------
const anonymous = collectActivity(ctxWith({ agents: { list: () => [{ status: "running" }] } }));
check("anonymous agent: still active", anonymous.active === true, anonymous);
check("anonymous agent: id falls back", anonymous.agents[0].id === "?", anonymous.agents);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("activity unit: OK");
