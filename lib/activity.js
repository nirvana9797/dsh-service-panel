/**
 * Active-work probe for the restart / stop safety gate.
 *
 * The panel's default rule is deny: a restart or a stop is refused while the
 * harness is still doing something the user would lose. Two registries answer
 * that question, and both are optional dependencies of this plugin, so they are
 * read through ctx.reflect instead of being declared in inject - a host without
 * them must keep loading the panel rather than fail the whole composition.
 *
 *   ctx.agents  live agents; `status === "running"` means a turn is executing
 *   ctx.jobs    background jobs; `running` / `stopping` mean work in flight
 *
 * When neither registry is reachable the probe reports `checked: false` and
 * `active: false`: an unknown state never blocks the user's own request.
 */

/** Job states that still hold work the process would lose. */
const LIVE_JOB_STATUSES = new Set(["running", "stopping"]);

/** Read an optional service without making it a hard inject dependency. */
function optionalService(ctx, name) {
	if (!ctx) return null;
	try {
		const reflect = ctx.reflect;
		if (reflect && typeof reflect.get === "function") {
			const value = reflect.get(name, false);
			if (value !== undefined && value !== null) return value;
		}
	} catch {
		/* an inactive context must not break the probe */
	}
	try {
		// Fall back to a plain property read: cordis throws here when the plugin
		// never declared the inject, which is exactly the case this guards.
		const value = ctx[name];
		return value === undefined ? null : value;
	} catch {
		return null;
	}
}

function listOf(registry) {
	if (!registry || typeof registry.list !== "function") return null;
	try {
		const value = registry.list();
		return Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

/**
 * Describe what is running right now.
 *
 * @returns {{
 *   checked: boolean,
 *   active: boolean,
 *   agents: Array<{id: string, label: string|null}>,
 *   jobs: Array<{id: string, label: string|null, status: string}>,
 *   items: Array<{kind: string, id: string, label: string|null}>,
 *   sources: string[],
 *   error: string|null
 * }}
 */
export function collectActivity(ctx) {
	const result = { checked: false, active: false, agents: [], jobs: [], items: [], sources: [], error: null };

	const agents = listOf(optionalService(ctx, "agents"));
	const jobs = listOf(optionalService(ctx, "jobs"));
	if (agents !== null) result.sources.push("agents");
	if (jobs !== null) result.sources.push("jobs");
	result.checked = result.sources.length > 0;
	if (!result.checked) {
		result.error = "no activity registry is reachable";
		return result;
	}

	if (agents !== null) {
		for (const agent of agents) {
			if (!agent || agent.status !== "running") continue;
			const id = identifierOf(agent);
			result.agents.push({ id: id, label: null });
			result.items.push({ kind: "agent", id: id, label: null });
		}
	}

	if (jobs !== null) {
		for (const job of jobs) {
			if (!job || !LIVE_JOB_STATUSES.has(job.status)) continue;
			const id = typeof job.id === "string" ? job.id : "?";
			const label = typeof job.label === "string" && job.label !== "" ? job.label : null;
			result.jobs.push({ id: id, label: label, status: job.status });
			result.items.push({ kind: "job", id: id, label: label });
		}
	}

	result.active = result.items.length > 0;
	return result;
}

function identifierOf(agent) {
	try {
		const session = agent.session;
		if (session && typeof session.id === "string") return session.id;
	} catch {
		/* a detached session is still an active agent */
	}
	if (typeof agent.id === "string") return agent.id;
	return "?";
}

/** One-line summary the host returns with a refused action. */
export function describeActivity(activity) {
	if (!activity || !activity.active) return "no active work";
	const parts = [];
	if (activity.agents.length > 0) parts.push(activity.agents.length + " running agent(s)");
	if (activity.jobs.length > 0) parts.push(activity.jobs.length + " background job(s)");
	return parts.join(" and ");
}
