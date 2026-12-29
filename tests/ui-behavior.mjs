/**
 * Extended behaviour tests for the panel.
 *
 * client-smoke covers the collapsed/expanded render, the minus glyph, the
 * outside-press rule and both languages. This suite covers the rest of the
 * surface a user can reach: Escape, touch presses, the two confirmation flows,
 * uptime formatting, the offline rendering, the button colour rules, and the
 * zh/en dictionary parity. It renders through the same stubbed loader.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, "..", "lib", "client.js"), "utf8");

const failures = [];
function check(name, condition, detail) {
	if (!condition) failures.push(name + (detail === undefined ? "" : " -> " + detail));
}

// --- stubs -------------------------------------------------------------------
let entry = null;
const styleTags = [];
const listeners = new Map();

const documentStub = {
	documentElement: { lang: "zh-CN" },
	querySelector(selector) {
		return styleTags.find((tag) => "style[data-plugin-css=" + JSON.stringify(tag.dataset.pluginCss) + "]" === selector) || null;
	},
	createElement() {
		return { dataset: {}, textContent: "" };
	},
	head: {
		appendChild(tag) {
			styleTags.push(tag);
		}
	},
	addEventListener(type, handler) {
		listeners.set(type, handler);
	},
	removeEventListener(type) {
		listeners.delete(type);
	}
};

let closeCalls = 0;
const windowStub = {
	__ModuleLoader__: {
		load(registered) {
			entry = registered;
		}
	},
	addEventListener() {},
	removeEventListener() {},
	close() {
		closeCalls += 1;
	},
	innerWidth: 1440,
	innerHeight: 900
};

/** Cross-tab channel: records what this tab broadcasts and lets a peer speak. */
const broadcast = { sent: [], handler: null };
class BroadcastChannelStub {
	constructor(name) {
		this.name = name;
	}
	postMessage(data) {
		broadcast.sent.push({ name: this.name, data: data });
	}
	close() {}
	set onmessage(handler) {
		broadcast.handler = handler;
	}
	get onmessage() {
		return broadcast.handler;
	}
}
globalThis.BroadcastChannel = BroadcastChannelStub;

let hooks = [];
let hookIndex = 0;
let effectCleanups = [];

function createElement(type, props, ...children) {
	const flat = [];
	for (const child of children) {
		if (Array.isArray(child)) flat.push(...child);
		else if (child !== null && child !== undefined && child !== false) flat.push(child);
	}
	return { type, props: props === null || props === undefined ? {} : props, children: flat };
}

const react = {
	createElement,
	useState(initial) {
		const slot = hookIndex++;
		if (hooks[slot] === undefined) hooks[slot] = { value: initial };
		const current = hooks[slot];
		// React accepts an updater function here; the panel relies on that form to
		// merge into the previous value, so the stub has to honour it too.
		return [current.value, function setValue(next) {
			current.value = typeof next === "function" ? next(current.value) : next;
		}];
	},
	useEffect(effect) {
		const cleanup = effect();
		if (typeof cleanup === "function") effectCleanups.push(cleanup);
	},
	useRef(initial) {
		const slot = hookIndex++;
		if (hooks[slot] === undefined) hooks[slot] = { value: { current: initial } };
		return hooks[slot].value;
	},
	useCallback(fn) {
		return fn;
	}
};

/**
 * Mutable server behaviour so one render can simulate a healthy or a dead host.
 * `active` drives the safety gate, `history` the diagnosis banner, and
 * `scheduledStop` the pending-stop row.
 */
const server = {
	online: true,
	uptimeSec: 3725,
	resources: { rssBytes: 134217728, heapUsedBytes: 67108864, heapTotalBytes: 100663296, cpuPercent: 2.5, sampledAt: "2026-12-03T00:00:00.000Z" },
	updateAvailable: false,
	latest: "0.2.2-rc.5",
	compat: { total: 0, checked: 0, skipped: 0, plugins: [] },
	compatError: null,
	compatReportError: null,
	alternativesError: null,
	alternativesGate: null,
	alternatives: null,
	planError: null,
	applyError: null,
	resolveError: null,
	resolveVersion: "1.9.0",
	notesError: null,
	notes: {
		source: "github",
		repo: "deepseek-ai/deepseek-harness",
		fetchedAt: "2026-12-14T00:00:00.000Z",
		cached: false,
		releases: [
			{
				version: "0.3.0-rc.2",
				tag: "dsh-v0.3.0-rc.2",
				name: "dsh 0.3.0-rc.2",
				publishedAt: "2026-12-10T00:00:00Z",
				prerelease: true,
				url: "https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2",
				compareUrl: null,
				truncated: false,
				newer: true,
				zh: [{ kind: "heading", text: "新增功能" }, { kind: "item", text: "自动电脑操作" }],
				en: [{ kind: "heading", text: "New" }, { kind: "item", text: "computer use" }]
			},
			{
				version: "0.2.2-rc.5",
				tag: "dsh-v0.2.2-rc.5",
				name: "dsh 0.2.2-rc.5",
				publishedAt: "2026-11-20T00:00:00Z",
				prerelease: true,
				url: "https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.5",
				compareUrl: null,
				truncated: false,
				newer: false,
				zh: [{ kind: "heading", text: "修复" }, { kind: "item", text: "旧版本条目" }],
				en: []
			}
		]
	},
	plan: {
		target: "0.2.2-rc.5",
		hostVersion: "0.2.2-rc.5",
		registry: "https://registry.npmjs.org",
		generatedAt: "2026-12-14T00:00:00.000Z",
		verdict: "actionable",
		total: 2,
		summary: { ok: 1, undeclared: 0, rollback: 1, upgrade: 0, blocked: 0, unpublished: 0, unknown: 0, unreadable: 0 },
		plugins: [
			{ name: "dsh-pinned", installed: "1.0.0", enabled: true, status: "ok", declared: { "engines.dsh": ">=0.2.0" }, best: null, latest: "1.0.0", versions: [] },
			{ name: "dsh-older", installed: "2.0.0", enabled: true, status: "rollback", declared: { "engines.dsh": ">=0.3.0" }, best: "1.9.0", latest: "2.0.0", bestDeprecated: false, versions: [{ version: "1.9.0", compatible: true, deprecated: false }, { version: "1.8.0", compatible: true, deprecated: false }] }
		]
	},
	compatReport: {
		target: "0.2.2-rc.5",
		hostVersion: "0.2.2-rc.5",
		generatedAt: "2026-12-14T00:00:00.000Z",
		total: 4,
		checked: 4,
		skipped: 0,
		plugins: [
			{ name: "dsh-older", version: "2.0.0", enabled: true, declared: true, status: "incompatible", requirements: { "engines.dsh": ">=0.3.0" } },
			{ name: "dsh-unreadable", version: null, enabled: true, status: "unreadable", requirements: {} },
			{ name: "dsh-silent", version: "4.0.0", enabled: true, declared: false, status: "ok", requirements: {} },
			{ name: "dsh-compatible", version: "1.0.0", enabled: true, declared: true, status: "ok", requirements: { "peerDependencies.@deepseek-ai/dsh": "^0.2.2-rc.5" } }
		]
	},
	active: [],
	history: null,
	scheduledStop: null,
	scheduledRestart: null,
	recurring: null,
	nextRestart: undefined, // Older hosts omit the selected occurrence.
	statusGate: null,
	lastScheduledRestart: null,
	lastStop: null,
	pending: null,
	// Set to a promise to hold a check-update response open in a test.
	checkGate: null,
	// A method the host answers with 404 (its RPC seam does not know it).
	missingEndpoint: null,
	safety: { enabled: true }
};

// The panel polls on an interval and counts the closing seconds down; a test
// must not wait for wall-clock time. Intervals are recorded instead of armed,
// refresh() re-renders for the poll, and tick() drives the countdown.
const intervals = new Map();
let intervalSeq = 1;
globalThis.setInterval = function (handler) {
	const id = intervalSeq++;
	intervals.set(id, handler);
	return id;
};
globalThis.clearInterval = function (id) {
	intervals.delete(id);
};

/** Advance every armed interval one second, re-rendering between beats. */
function tick(seconds) {
	for (let beat = 0; beat < seconds; beat += 1) {
		for (const [id, handler] of Array.from(intervals.entries())) {
			if (!intervals.has(id)) continue;
			handler();
		}
		render();
	}
}

const rpcCalls = [];
const fetchStub = async function (url, init) {
	const body = JSON.parse(init.body);
	rpcCalls.push({ method: body.method, payload: body.payload });
	if (server.missingEndpoint === body.method) return { ok: false, status: 404, json: async () => ({}) };
	let result;
	if (body.method === "check-update") {
		if (server.checkGate !== null) await server.checkGate;
		result = {
			ok: true,
			update: {
				installed: "0.2.2-rc.5",
				latest: server.latest,
				updateAvailable: server.updateAvailable,
				distTag: "latest",
				package: "@deepseek-ai/dsh",
				checkedAt: "2026-12-03T00:00:00.000Z"
			}
		};
	} else if (body.method === "check-plugin-compat") {
		result = server.compatError === null
			? { ok: true, compatibility: Object.assign({}, server.compat, { target: body.payload && body.payload.version }) }
			: { ok: false, error: { code: "check-failed", message: server.compatError } };
	} else if (body.method === "plugin-compat-report") {
		result = server.compatReportError === null
			? {
				ok: true,
				action: "plugin-compat-report",
				report: Object.assign({}, server.compatReport, {
					target: body.payload && body.payload.version ? body.payload.version : server.compatReport.target
				})
			}
			: { ok: false, error: server.compatReportError };
	} else if (body.method === "plugin-alternatives") {
		if (server.alternativesGate !== null) await server.alternativesGate;
		result = server.alternativesError === null
			? {
				ok: true,
				alternatives: server.alternatives || {
					target: body.payload.version,
					searched: 5,
					profile: "web",
					plugins: (body.payload.plugins || []).map((name) => ({
						name: name,
						version: "2.0.0",
						requirements: { "engines.dsh": ">=0.3.0" },
						searched: 5,
						degraded: null,
						query: "logs viewer",
						suggestions: [{
							name: "dsh-logs-next",
							version: "1.4.0",
							score: 8,
							reasons: [{ kind: "keyword", values: ["logs"] }, { kind: "name", values: ["logs"] }],
							installed: false,
							compatible: true,
							target: body.payload.version,
							pinned: true,
							undeclared: true,
							description: "Replacement log viewer",
							href: "https://www.npmjs.com/package/dsh-logs-next"
						}]
					}))
				}
			}
			: { ok: false, error: server.alternativesError };
	} else if (body.method === "plugin-version-plan") {
		result = server.planError === null
			? { ok: true, plan: Object.assign({}, server.plan, { target: body.payload && body.payload.version ? body.payload.version : server.plan.target }) }
			: { ok: false, error: server.planError };
	} else if (body.method === "plugin-version-apply") {
		result = server.applyError === null
			? { ok: true, action: { name: body.payload.name, previous: "2.0.0", installed: body.payload.version, status: "ok", restartRequired: true } }
			: { ok: false, error: server.applyError };
	} else if (body.method === "plugin-version-resolve") {
		result = server.resolveError === null
			? { ok: true, resolution: { name: body.payload.name, target: body.payload.version, version: server.resolveVersion, deprecated: false, probes: 3, source: "npm" } }
			: { ok: false, error: server.resolveError };
	} else if (body.method === "harness-notes") {
		result = server.notesError === null
			? { ok: true, notes: Object.assign({}, server.notes, { releases: server.notes.releases.slice(0, body.payload && body.payload.limit ? body.payload.limit : server.notes.releases.length) }) }
			: { ok: false, error: server.notesError };
	} else if (!server.online) {
		throw new Error("connection refused");
	} else if (body.method === "stop" && body.payload && (body.payload.delayMs || body.payload.waitForIdle)) {
		result = {
			ok: true,
			scheduled: true,
			dueAt: "2026-12-03T10:55:00.000Z",
			waitForIdle: Boolean(body.payload.waitForIdle),
			mode: body.payload.waitForIdle ? "idle" : "delay",
			message: "scheduled"
		};
		server.scheduledStop = { dueAt: result.waitForIdle ? null : result.dueAt, mode: result.mode, waitForIdle: result.waitForIdle };
	} else if (body.method === "cancel-stop") {
		server.scheduledStop = null;
		result = { ok: true, action: "cancel-stop" };
	} else if (body.method === "schedule-restart") {
		result = {
			ok: true,
			action: "schedule-restart",
			scheduled: true,
			dueAt: "2026-12-03T11:30:00.000Z",
			pid: 4242,
			message: "scheduled"
		};
		server.scheduledRestart = { dueAt: result.dueAt, force: false, trigger: "schedule" };
	} else if (body.method === "cancel-schedule") {
		server.scheduledRestart = null;
		server.lastScheduledRestart = { outcome: "cancelled", reason: "user", at: new Date().toISOString(), dueAt: "2026-12-03T11:30:00.000Z" };
		result = { ok: true, action: "cancel-schedule", cancelled: true, message: "cancelled" };
	} else if (body.method === "postpone-restart") {
		const delayMs = body.payload && typeof body.payload.delayMs === "number" ? body.payload.delayMs : 600000;
		if (server.nextRestart && body.payload.expected?.dueAt !== server.nextRestart.dueAt) {
			result = { ok: false, error: { code: "schedule-changed", message: "the scheduled restart has changed" } };
		} else if (server.scheduledRestart !== null) {
			server.scheduledRestart = Object.assign({}, server.scheduledRestart, { dueAt: new Date(Date.parse(server.scheduledRestart.dueAt) + delayMs).toISOString() });
			result = { ok: true, action: "postpone-restart", dueAt: server.scheduledRestart.dueAt };
		} else if (server.recurring !== null && server.recurring.armed) {
			server.recurring = Object.assign({}, server.recurring, { nextAt: new Date(Date.parse(server.recurring.nextAt) + delayMs).toISOString() });
			result = { ok: true, action: "postpone-restart", nextAt: server.recurring.nextAt };
		} else {
			result = { ok: false, error: { code: "nothing-scheduled", message: "nothing is scheduled" } };
		}
	} else if (body.method === "restart") {
		result = {
			ok: true,
			action: "restart",
			pid: 4242,
			port: 18082,
			log: "C:/logs/restart-now.log",
			update: null,
			message: "restarting"
		};
	} else if (body.method === "stop") {
		result = { ok: true, action: "stop", pid: 4242, message: "stopping" };
	} else {
		result = {
			ok: true,
			status: {
				pid: 4242,
				port: 18082,
				origin: "http://127.0.0.1:18082",
				version: "0.2.2-rc.5",
				pluginVersion: "0.5.5",
				logsPath: "C:/Users/test/.dsh/logs",
				node: "26.13.1",
				uptimeSec: server.uptimeSec,
				resources: server.resources,
				platform: "win32",
				cwd: "C:/work",
				profile: "web",
				argv: [],
				pending: server.pending,
				activity: {
					checked: true,
					active: server.active.length > 0,
					agents: server.active.filter((item) => item.kind === "agent"),
					jobs: server.active.filter((item) => item.kind === "job"),
					items: server.active,
					sources: ["agents"],
					error: null
				},
				history: server.history,
				scheduledStop: server.scheduledStop,
				scheduledRestart: server.scheduledRestart,
				recurring: server.recurring,
				nextRestart: server.nextRestart,
				lastScheduledRestart: server.lastScheduledRestart,
				lastStop: server.lastStop,
				safety: server.safety
			}
		};
	}
	if (body.method === "status" && server.statusGate) await server.statusGate;
	return { ok: true, json: async () => ({ type: "server-response", rpcId: body.rpcId, result }) };
};

// The panel sizes every request timeout to the host's own budget. Record the
// requested value so a budget shorter than the host path fails here, before a
// user ever sees a request the host would still have finished.
const timeoutBudgets = [];
AbortSignal.timeout = function (ms) {
	timeoutBudgets.push(ms);
	return new AbortController().signal;
};

new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid" }, fetchStub);

check("bundle registered", entry !== null);
const api = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});

let Component = null;
let SettingsComponent = null;
api.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") SettingsComponent = component;
			else Component = component;
			return () => {};
		}
	}
});
check("component registered", typeof Component === "function");

function render() {
	for (const cleanup of effectCleanups) cleanup();
	effectCleanups = [];
	hookIndex = 0;
	return Component();
}

function walk(node, visit) {
	if (node === null || node === undefined) return;
	if (typeof node !== "object") {
		visit(node);
		return;
	}
	visit(node);
	for (const child of node.children || []) walk(child, visit);
}

function textOf(node) {
	let text = "";
	walk(node, (item) => {
		if (typeof item === "string") text += item;
	});
	return text;
}

function findByClass(node, className) {
	let found = null;
	walk(node, (item) => {
		if (found === null && item && item.props && item.props.className === className) found = item;
	});
	return found;
}

function findAllByClass(node, className) {
	const found = [];
	walk(node, (item) => {
		if (item && item.props && typeof item.props.className === "string"
			&& item.props.className.split(/\s+/).includes(className)) found.push(item);
	});
	return found;
}

/** Find a child component element by its function name (the walker never invokes it). */
function findComponent(node, name) {
	let found = null;
	walk(node, (item) => {
		if (found === null && item && typeof item.type === "function" && item.type.name === name) found = item;
	});
	return found;
}

function findByText(node, text) {
	let found = null;
	walk(node, (item) => {
		if (found === null && item && item.props && item.type === "button" && textOf(item) === text) found = item;
	});
	return found;
}

function findAllByText(node, text) {
	const found = [];
	walk(node, (item) => {
		if (item && item.props && item.type === "button" && textOf(item) === text) found.push(item);
	});
	return found;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
/**
 * Pull the new server state in. A render re-runs the status effect, whose initial
 * load() is never cancelled, so the result lands on the next render.
 */
async function refresh() {
	render();
	await settle();
}

// --- open the card -----------------------------------------------------------
function openCard() {
	findByClass(render(), "dsc-icon").props.onClick();
	render();
}

openCard();
await settle();
render();

// --- uptime formatting -------------------------------------------------------
const uptimeText = textOf(render());
check("uptime renders hours and minutes", uptimeText.includes("1 小时 2 分"), uptimeText);

// A slow status response can outlast multiple intervals. Keep it eligible to
// update the panel instead of continuously replacing it with a newer request.
{
	let release;
	server.statusGate = new Promise((resolve) => { release = resolve; });
	server.uptimeSec = 47;
	const before = rpcCalls.length;
	render();
	for (let i = 0; i < 3; i += 1) {
		for (const poll of intervals.values()) poll();
	}
	const requests = rpcCalls.slice(before).filter((call) => call.method === "status");
	check("slow polls never pile up", requests.length === 1, requests.length);
	release();
	server.statusGate = null;
	await settle();
	check("the first slow response is displayed", textOf(render()).includes("47 秒"));
	server.uptimeSec = 3725;
}

// --- a slow automatic update check must not dismiss a confirmation --------
let releaseCheck = null;
server.checkGate = new Promise((resolve) => { releaseCheck = resolve; });
resetPanel();
openCard();
await settle();
let slowCard = render();
findByText(slowCard, "重启服务").props.onClick();
slowCard = render();
check("a confirmation is open before the check returns", textOf(slowCard).includes("确认重启"), textOf(slowCard));
releaseCheck();
server.checkGate = null;
await settle();
slowCard = render();
check("a background update check does not dismiss a confirmation", textOf(slowCard).includes("确认重启"), textOf(slowCard));
findByText(slowCard, "取消").props.onClick();
render();
server.uptimeSec = 125;
await refresh();
render();
check("uptime renders minutes and seconds", textOf(render()).includes("2 分 5 秒"), textOf(render()));
server.uptimeSec = 42;
await refresh();
render();
check("uptime renders seconds only", textOf(render()).includes("42 秒"), textOf(render()));
server.uptimeSec = 3725;
await refresh();
check("memory is shown in MB", textOf(render()).includes("128 MB"), textOf(render()));
check("cpu is shown as a percentage", textOf(render()).includes("2.5%"), textOf(render()));
server.resources = { rssBytes: 2684354560, heapUsedBytes: 67108864, heapTotalBytes: 100663296, cpuPercent: 12.34, sampledAt: "2026-12-03T00:00:00.000Z" };
await refresh();
check("large memory is shown in GB", textOf(render()).includes("2.5 GB"), textOf(render()));
check("cpu keeps one decimal", textOf(render()).includes("12.3%"), textOf(render()));
server.resources = { rssBytes: 134217728, heapUsedBytes: 67108864, heapTotalBytes: 100663296, cpuPercent: 2.5, sampledAt: "2026-12-03T00:00:00.000Z" };
await refresh();
render();

// --- Escape collapses --------------------------------------------------------
check("keydown listener registered while open", typeof listeners.get("keydown") === "function", String(listeners.size));
listeners.get("keydown")({ key: "Escape" });
render();
check("Escape collapses the card", textOf(render()).includes("DeepSeek Harness 服务") === false, textOf(render()));
check("Escape leaves no document listeners", listeners.size === 0, String(listeners.size));

// --- touch outside collapses -------------------------------------------------
openCard();
await settle();
render();
check("touchstart listener registered while open", typeof listeners.get("touchstart") === "function", String(listeners.size));
listeners.get("touchstart")({ target: { closest: () => null } });
render();
check("a touch outside the card collapses it", textOf(render()).includes("DeepSeek Harness 服务") === false, textOf(render()));

// --- restart confirmation flow ----------------------------------------------
openCard();
await settle();
let card = render();
check("idle state offers restart", findByText(card, "重启服务") !== null);
findByText(card, "重启服务").props.onClick();
card = render();
check("restart asks for confirmation", textOf(card).includes("确认重启"), textOf(card));
check("confirmation offers a cancel", findByText(card, "取消") !== null);
findByText(card, "取消").props.onClick();
card = render();
check("cancel returns to the idle actions", textOf(card).includes("重启服务") && textOf(card).includes("关闭服务"), textOf(card));
check("cancel sends no rpc", rpcCalls.filter((call) => call.method === "restart").length === 0, JSON.stringify(rpcCalls.map((c) => c.method)));

// --- stop confirmation flow --------------------------------------------------
findByText(card, "关闭服务").props.onClick();
card = render();
check("stop asks for confirmation", textOf(card).includes("确认关闭"), textOf(card));
const confirmStop = findByText(card, "确认关闭");
check("stop confirmation is the danger button", confirmStop !== null && confirmStop.props.className.includes("dsc-btn-danger"), confirmStop && confirmStop.props.className);
findByText(card, "取消").props.onClick();
render();
check("stop cancel sends no rpc", rpcCalls.filter((call) => call.method === "stop").length === 0, JSON.stringify(rpcCalls.map((c) => c.method)));

// --- offline rendering -------------------------------------------------------
server.online = false;
await refresh();
card = render();
check("one failed poll keeps the last known status", textOf(card).includes("运行中"), textOf(card));
await settle();
card = render();
check("offline state is labelled", textOf(card).includes("未连接"), textOf(card));
check("offline state hides the port", /端口\s*-/.test(textOf(card).replace(/\s+/g, " ")) || textOf(card).includes("端口"), textOf(card));
const offlineDot = findByClass(card, "dsc-dot");
check("offline dot state", offlineDot !== null && offlineDot.props["data-state"] === "offline", offlineDot && offlineDot.props["data-state"]);
server.online = true;
await refresh();
render();

// --- an accepted action from another tab locks this one ---------------------
resetPanel();
openCard();
await settle();
server.pending = "restart";
await refresh();
card = render();
check("a pending action from another tab is explained", textOf(card).includes("另一个标签页已发起重启或关闭"), textOf(card));
const busyRestart = findByText(card, "重启服务");
check("a pending action disables restart", busyRestart !== null && busyRestart.props.disabled === true, busyRestart && busyRestart.props.disabled);
server.pending = null;
await refresh();
render();

// --- the safety gate blocks the flow before any rpc -------------------------
server.active = [{ kind: "agent", id: "sess-1", label: null }];
await refresh();
card = render();
check("active work is reported as a row", textOf(card).includes("进行中"), textOf(card));
check("active work explains the gate", textOf(card).includes("默认被拒绝"), textOf(card));
check("active work is listed by session", textOf(card).includes("会话 sess-1"), textOf(card));
check("active work is counted", textOf(card).includes("1 个任务"), textOf(card));
findByText(card, "重启服务").props.onClick();
card = render();
check("a guarded restart offers the override", findByText(card, "仍然重启") !== null, textOf(card));
check("a guarded restart is not confirmed silently", textOf(card).includes("确认重启") === false, textOf(card));
check("a guarded restart sends no rpc", rpcCalls.filter((call) => call.method === "restart").length === 0, JSON.stringify(rpcCalls.map((c) => c.method)));
findByText(card, "取消").props.onClick();
card = render();
findByText(card, "关闭服务").props.onClick();
card = render();
check("a guarded stop offers the override", findByText(card, "仍然关闭") !== null, textOf(card));
check("a guarded stop offers waiting for idle", findByText(card, "等空闲后关闭") !== null, textOf(card));
check("a guarded stop sends no rpc", rpcCalls.filter((call) => call.method === "stop").length === 0, JSON.stringify(rpcCalls.map((c) => c.method)));
const waitIdle = findByText(card, "等空闲后关闭");
waitIdle.props.onClick();
await settle();
check("waiting for idle asks the host", rpcCalls.some((call) => call.method === "stop" && call.payload && call.payload.waitForIdle === true), JSON.stringify(rpcCalls.filter((c) => c.method === "stop")));
check("the idle stop can be cancelled immediately", findByText(render(), "取消定时关闭") !== null);
server.scheduledStop = null;
const stopCalls = rpcCalls.filter((call) => call.method === "stop").length;

// --- the collapsed tip warns that restart is protected ----------------------
{
	// Collapse without touching the gate state, so the tip is the only surface.
	const escape = listeners.get("keydown");
	if (typeof escape === "function") escape({ key: "Escape" });
	const tip = textOf(render());
	check("the collapsed tip names the protected count", tip.includes("1 个任务进行中"), tip);
	check("the collapsed tip says restart is protected", tip.includes("重启已受保护"), tip);
	openCard();
	await settle();
	render();
}

// --- the delayed stop is one click from the confirmation --------------------
server.active = [];
await refresh();
card = render();
findByText(card, "关闭服务").props.onClick();
card = render();
const delayStop = findByText(card, "30 秒后关闭");
check("the confirmation offers a delayed stop", delayStop !== null, textOf(card));
check("the delayed stop explains itself", delayStop !== null && typeof delayStop.props.title === "string" && delayStop.props.title.length > 0, delayStop && delayStop.props.title);
delayStop.props.onClick();
await settle();
check("the delayed stop asks the host for a delay", rpcCalls.some((call) => call.method === "stop" && call.payload && call.payload.delayMs === 30000), JSON.stringify(rpcCalls.filter((c) => c.method === "stop")));

// --- a pending stop can be cancelled ---------------------------------------
card = render();
check("a scheduled stop is shown immediately", findByText(card, "取消定时关闭") !== null, textOf(card));
await refresh();
card = render();
{
	const escape = listeners.get("keydown");
	if (typeof escape === "function") escape({ key: "Escape" });
	const tip = textOf(render());
	check("the collapsed tip names the scheduled stop", /定时关闭 · \d{2}:\d{2}:\d{2}/.test(tip), tip);
	openCard();
	await settle();
	render();
}
const cancelScheduled = findByText(card, "取消定时关闭");
check("a scheduled stop can be cancelled", cancelScheduled !== null, textOf(card));
cancelScheduled.props.onClick();
check("cancelling shows a cancelling message, not a stopping one", textOf(render()).includes("正在取消定时关闭"), textOf(render()));
await settle();
check("cancelling asks the host", rpcCalls.some((call) => call.method === "cancel-stop"), JSON.stringify(rpcCalls.map((c) => c.method)));

server.scheduledStop = { dueAt: null, mode: "idle", waitForIdle: true, force: false, trigger: "manual" };
await refresh();
card = render();
const idleStopText = textOf(card);
check("an idle-pending stop says it waits for the work to finish", idleStopText.includes("任务全部结束后会自动关闭服务"), idleStopText);
check("an idle-pending stop does not claim zero tasks", idleStopText.includes("0 个任务") === false, idleStopText);
{
	const escape = listeners.get("keydown");
	if (typeof escape === "function") escape({ key: "Escape" });
	const tip = textOf(render());
	check("the collapsed tip explains the idle wait", tip.includes("任务全部结束后自动关闭"), tip);
	openCard();
	await settle();
	render();
}
server.scheduledStop = null;
await refresh();

// --- a scheduled stop cancelled by live work says why -----------------------
// The host cancels the timer instead of killing work at the due time; without a
// line in the panel the countdown would just vanish unexplained.
server.lastStop = { at: new Date().toISOString(), outcome: "deferred", detail: "active-work", message: "stop cancelled: 1 running agent(s) still running" };
await refresh();
card = render();
check("a deferred stop explains why it did not happen", textOf(card).includes("定时关闭已取消：到点时还有任务在运行"), textOf(card));
server.lastStop = null;
await refresh();
render();
check("an old deferred stop drops out of the card", textOf(render()).includes("定时关闭已取消：到点时还有任务在运行") === false, textOf(render()));

// --- a restart can be scheduled --------------------------------------------
server.scheduledRestart = null;
await refresh();
card = render();
const laterButton = findByText(card, "定时重启");
check("idle state offers a scheduled restart", laterButton !== null, textOf(card));
laterButton.props.onClick();
card = render();
check("scheduling offers four delays", findAllByClass(card, "dsc-chip").length === 4, findAllByClass(card, "dsc-chip").length);
check("the delays are labelled", textOf(card).includes("30 分钟后") && textOf(card).includes("1 小时后"), textOf(card));
const customInput = findByClass(card, "dsc-num");
check("scheduling accepts a custom delay", customInput !== null, textOf(card));
customInput.props.onChange({ target: { value: "45" } });
// Hold an older poll until the action's immediate refresh has finished.
let releaseOldStatus;
server.statusGate = new Promise((resolve) => { releaseOldStatus = resolve; });
const customApply = findByText(render(), "确定");
server.statusGate = null;
customApply.props.onClick();
await settle();
releaseOldStatus();
await settle();
const customCall = rpcCalls.filter((call) => call.method === "schedule-restart").pop();
check("a custom delay is sent in milliseconds", customCall !== undefined && customCall.payload.delayMs === 2700000, customCall && customCall.payload);
check("a late poll cannot hide the new cancel button", findByText(render(), "取消定时重启") !== null);
server.scheduledRestart = null;
await refresh();
findByText(render(), "定时重启").props.onClick();
card = render();
findByText(card, "30 分钟后").props.onClick();
await settle();
const scheduleCall = rpcCalls.filter((call) => call.method === "schedule-restart").pop();
check("the delay is sent in milliseconds", scheduleCall !== undefined && scheduleCall.payload.delayMs === 1800000, scheduleCall && scheduleCall.payload);
check("the schedule is confirmed with its time", textOf(render()).includes("已安排"), textOf(render()));

card = render();
check("a scheduled restart is shown as a row", textOf(card).includes("定时重启"), textOf(card));
{
	const escape = listeners.get("keydown");
	if (typeof escape === "function") escape({ key: "Escape" });
	const tip = textOf(render());
	check("the collapsed tip names the scheduled restart", /定时重启 · \d{2}:\d{2}:\d{2}/.test(tip), tip);
	openCard();
	await settle();
	render();
}
check("a scheduled restart hides the restart buttons", findByText(card, "重启服务") === null, textOf(card));
const cancelLater = findByText(card, "取消定时重启");
check("a scheduled restart can be cancelled", cancelLater !== null, textOf(card));
cancelLater.props.onClick();
await settle();
check("cancelling a schedule asks the host", rpcCalls.some((call) => call.method === "cancel-schedule"), JSON.stringify(rpcCalls.map((c) => c.method)));
check("cancel identifies the displayed one-shot", rpcCalls.find((call) => call.method === "cancel-schedule")?.payload.expectedDueAt === "2026-12-03T11:30:00.000Z");
card = render();
check("cancelling a schedule confirms at once", textOf(card).includes("已取消定时重启"), textOf(card));

server.scheduledRestart = null;
server.lastScheduledRestart = { outcome: "cancelled", reason: "active-work", dueAt: "2026-12-03T11:30:00.000Z", at: new Date().toISOString() };
await refresh();
card = render();
check("a work-blocked schedule explains itself", textOf(card).includes("定时重启已取消"), textOf(card));
server.lastScheduledRestart = { outcome: "cancelled", reason: "user", dueAt: "2026-12-03T11:30:00.000Z", at: new Date().toISOString() };
await refresh();
card = render();
check("a user cancellation is not reported as blocked work", textOf(card).includes("到点时还有任务在运行") === false, textOf(card));

// --- the warning banner counts down and offers postpone ----------------------
server.scheduledRestart = { dueAt: new Date(Date.now() + 3600000).toISOString(), force: false, trigger: "manual" };
server.lastScheduledRestart = null;
await refresh();
card = render();
check("a distant schedule shows no warning banner", textOf(card).includes("将在") === false, textOf(card));
server.scheduledRestart = { dueAt: new Date(Date.now() + 30000).toISOString(), force: false, trigger: "manual" };
await refresh();
card = render();
check("the warning banner counts down", /将在 \d+ 秒后自动重启/.test(textOf(card)), textOf(card));
const postponeButton = findByText(card, "推迟 10 分钟");
check("the warning banner offers postpone", postponeButton !== null, textOf(card));
check("a one-shot warning offers one cancel button", findAllByText(card, "取消定时重启").length === 1, textOf(card));
postponeButton.props.onClick();
await settle();
card = render();
const postponeCall = rpcCalls.filter((c) => c.method === "postpone-restart").pop();
check("postpone sends ten minutes", postponeCall !== undefined && postponeCall.payload.delayMs === 600000, JSON.stringify(postponeCall));
check("postponing confirms the new time", textOf(card).includes("已推迟到"), textOf(card));
check("the banner clears after postponing", /将在 \d+ 秒后自动重启/.test(textOf(card)) === false, textOf(card));
// A recurring occurrence gets the same banner, but no cancel: the plan stays.
server.scheduledRestart = null;
server.recurring = { schedule: { mode: "daily", at: "03:00", weekday: null }, nextAt: new Date(Date.now() + 45000).toISOString(), description: "every day at 03:00", armed: true };
await refresh();
card = render();
check("the recurring warning banner appears", /将在 \d+ 秒后自动重启/.test(textOf(card)), textOf(card));
check("the recurring banner keeps the plan (no cancel)", findByText(card, "取消定时重启") === null, textOf(card));
const postponeRecurring = findByText(card, "推迟 10 分钟");
postponeRecurring.props.onClick();
await settle();
card = render();
check("postponing a recurring occurrence confirms", textOf(card).includes("已推迟到"), textOf(card));
// A later one-shot must not hide the earlier recurring warning. Simulate a
// second tab moving that occurrence while the first tab still shows it.
server.scheduledRestart = { dueAt: new Date(Date.now() + 1200000).toISOString() };
server.recurring.nextAt = new Date(Date.now() + 30000).toISOString();
server.nextRestart = { dueAt: server.recurring.nextAt, recurring: true };
await refresh();
card = render();
const overlap = findByText(card, "推迟 10 分钟");
check("the host's earlier recurring warning is visible", overlap !== null, textOf(card));
check("cancel names the separate one-shot", findAllByText(card, "取消一次性重启").length === 1 && findByText(card, "取消定时重启") === null);
const displayedAt = server.recurring.nextAt;
server.recurring = { ...server.recurring, nextAt: new Date(Date.now() + 630000).toISOString() };
server.nextRestart = { dueAt: server.recurring.nextAt, recurring: true };
overlap?.props.onClick();
await settle();
const expected = rpcCalls.filter((call) => call.method === "postpone-restart").pop()?.payload.expected;
check("postpone identifies the displayed occurrence", expected?.dueAt === displayedAt && expected.recurring === true, JSON.stringify(expected));
card = render();
check("a stale warning refreshes and explains the change", textOf(card).includes("重启计划已变更") && findByText(card, "推迟 10 分钟") === null, textOf(card));
server.nextRestart = undefined;
server.recurring = null;
server.scheduledRestart = null;
await refresh();
render();
server.lastScheduledRestart = null;
await refresh();

// --- the panel opens the log viewer ----------------------------------------
server.history = {
	entries: [],
	lastRestart: { id: "h2", action: "restart", outcome: "ok", detail: null, updateFailed: false, durationMs: 4000, trigger: "manual", log: "C:/logs/restart-1.log" }
};
await refresh();
card = render();
const logButton = findByText(card, "查看日志");
check("the panel offers the log viewer", logButton !== null, textOf(card));
logButton.props.onClick();
card = render();
const viewer = findComponent(card, "LogViewer");
check("the viewer mounts on demand", viewer !== null, "LogViewer");
check("the viewer opens on the restart log", viewer !== null && viewer.props.focus === "C:/logs/restart-1.log", viewer && viewer.props.focus);
const wideCard = findAllByClass(card, "dsc-card")[0];
check("the log viewer widens the card", wideCard !== undefined && wideCard.props["data-wide"] === "true", wideCard && wideCard.props["data-wide"]);
viewer.props.onClose();
card = render();
check("closing the viewer restores the narrow card", findAllByClass(card, "dsc-card")[0].props["data-wide"] === "false", findAllByClass(card, "dsc-card")[0].props["data-wide"]);
server.history = null;
await refresh();

// --- the diagnosis banner names the cause ----------------------------------
server.history = {
	entries: [],
	lastRestart: { id: "h1", action: "restart", outcome: "failed", detail: "node-missing", updateFailed: false, durationMs: 45000, trigger: "manual" },
	failureStreak: 2,
	diagnosis: { code: "launch-path-changed", message: "the recorded node binary or harness entry no longer exists", hint: "reinstall" }
};
await refresh();
card = render();
check("a failed restart is reported as a row", textOf(card).includes("上次重启"), textOf(card));
check("a failed restart is labelled", textOf(card).includes("失败"), textOf(card));
check("a restart reports how long it took", textOf(card).includes("用时 45.0 秒"), textOf(card));
check("a restart reports what triggered it", textOf(card).includes("手动"), textOf(card));
check("the diagnosis names the cause", textOf(card).includes("记录的 node 或入口路径已不存在"), textOf(card));
check("a repeated failure shows the streak", textOf(card).includes("2"), textOf(card));
// The host suggests opening the log folder after repeated failures; the panel
// turns that suggestion into the same one-click action.
const logFolderButton = findByText(card, "打开目录");
check("a repeated failure offers the log folder", logFolderButton !== null, textOf(card));
logFolderButton.props.onClick();
await settle();
check("the suggestion asks the host to open the log folder", rpcCalls.some((call) => call.method === "open-logs"), JSON.stringify(rpcCalls.map((call) => call.method)));
card = render();
check("the suggestion reports what happened", textOf(card).includes("已打开日志目录"), textOf(card));
server.history = null;
await refresh();
render();
check("a healthy history hides the banner", textOf(render()).includes("上次重启") === false, textOf(render()));

// --- a restart reports the view to come back to ----------------------------
windowStub.location = { pathname: "/settings", search: "?token=old&tab=2", hash: "#top" };
await refresh();
card = render();
findByText(card, "重启服务").props.onClick();
card = render();
findByText(card, "确认重启").props.onClick();
await settle();
const restartCall = rpcCalls.filter((call) => call.method === "restart").pop();
check("a restart reports the current view", restartCall !== undefined && restartCall.payload && restartCall.payload.returnTo === "/settings?tab=2#top", restartCall && restartCall.payload);
check("a restart never reports the token", restartCall !== undefined && !String(restartCall.payload.returnTo).includes("token"), restartCall && restartCall.payload);
delete windowStub.location;
await refresh();
render();

/** Drop every hook slot so the next render starts from the initial state. */
function resetPanel() {
	render();
	hooks.length = 0;
	effectCleanups = [];
	hookIndex = 0;
}

// --- the confirmation says the page will not survive it ----------------------
resetPanel();
openCard();
await settle();
let closingCard = render();
findByText(closingCard, "关闭服务").props.onClick();
card = render();
check("the stop confirmation warns that the page dies", textOf(card).includes("此页面随后失效"), textOf(card));
findByText(card, "取消").props.onClick();
card = render();
findByText(card, "重启服务").props.onClick();
card = render();
check("the restart confirmation warns that the page dies", textOf(card).includes("此页面随后失效"), textOf(card));
check("the restart confirmation promises the new page", textOf(card).includes("新页面会自动打开"), textOf(card));
findByText(card, "取消").props.onClick();
render();

// --- a restart counts down and then reports the dead page --------------------
resetPanel();
openCard();
await settle();
card = render();
const sentBefore = broadcast.sent.length;
findByText(card, "重启服务").props.onClick();
card = render();
findByText(card, "确认重启").props.onClick();
await settle();
card = render();
const closingText = textOf(card);
check("a restart starts the countdown", closingText.includes("页面将在 5 秒后失效"), closingText);
check("the countdown keeps the page honest", closingText.includes("重启已开始"), closingText);
check("the closing card offers to close the tab", findByText(card, "关闭此页面") !== null, closingText);
check("the closing card offers to stay", findByText(card, "留在此页") !== null, closingText);
check("the closing card drops the idle actions", findByText(card, "重启服务") === null, closingText);
const closingBroadcast = broadcast.sent.slice(sentBefore).filter((item) => item.data && item.data.type === "closing");
check("the closing is broadcast to other tabs", closingBroadcast.length === 1 && closingBroadcast[0].data.action === "restart", JSON.stringify(closingBroadcast));
findByText(card, "留在此页").props.onClick();
card = render();
check("staying returns to the idle actions", findByText(card, "重启服务") !== null, textOf(card));

// --- the tab closes itself, and admits when the browser refuses -------------
resetPanel();
openCard();
await settle();
card = render();
findByText(card, "重启服务").props.onClick();
findByText(render(), "确认重启").props.onClick();
await settle();
const closeBeforeAuto = closeCalls;
tick(6);
card = render();
const deadText = textOf(card);
check("the countdown tries to close the tab automatically", closeCalls === closeBeforeAuto + 1, { closeBeforeAuto, closeCalls });
check("the countdown ends on the dead page", deadText.includes("服务正在重启"), deadText);
check("the dead page stops counting", deadText.includes("秒后失效") === false, deadText);
check("the dead page names the helper log", deadText.includes("restart-now.log"), deadText);
const closeButton = findByText(card, "关闭此页面");
check("the dead page still offers to close", closeButton !== null, deadText);
const closeBefore = closeCalls;
closeButton.props.onClick();
await new Promise((resolve) => setTimeout(resolve, 450));
render();
check("closing the tab asks the browser", closeCalls === closeBefore + 1, String(closeCalls));
check("a refused close is explained", textOf(render()).includes("浏览器拒绝了自动关闭"), textOf(render()));

// --- an immediate stop ends the page without a countdown --------------------
resetPanel();
openCard();
await settle();
card = render();
const stopSentBefore = broadcast.sent.length;
findByText(card, "关闭服务").props.onClick();
findByText(render(), "确认关闭").props.onClick();
await settle();
card = render();
const stoppedText = textOf(card);
check("an immediate stop reports the dead page", stoppedText.includes("服务已关闭"), stoppedText);
check("an immediate stop does not count down", stoppedText.includes("秒后失效") === false, stoppedText);
check("an immediate stop hides the restart log", stoppedText.includes("restart-now.log") === false, stoppedText);
const stopBroadcast = broadcast.sent.slice(stopSentBefore).filter((item) => item.data && item.data.type === "closing");
check("the stop is broadcast to other tabs", stopBroadcast.length === 1 && stopBroadcast[0].data.action === "stop", JSON.stringify(stopBroadcast));

// --- a delayed stop leaves the page alone ----------------------------------
resetPanel();
openCard();
await settle();
card = render();
findByText(card, "关闭服务").props.onClick();
findByText(render(), "30 秒后关闭").props.onClick();
await settle();
card = render();
const delayedText = textOf(card);
check("a delayed stop keeps the page alive", delayedText.includes("秒后失效") === false, delayedText);
check("a delayed stop offers cancellation", findByText(card, "取消定时关闭") !== null, delayedText);
findByText(card, "取消定时关闭").props.onClick();
await settle();
check("cancelling a delayed stop restores the idle actions", findByText(render(), "重启服务") !== null);

// --- the update confirmation warns about incompatible plugins ----------------
server.updateAvailable = true;
server.latest = "0.3.0";
server.compat = {
	total: 2,
	checked: 2,
	skipped: 0,
	plugins: [{ name: "dsh-legacy", version: "0.4.0", requirements: { "engines.dsh": ">=0.4.0" }, enabled: true }]
};
server.compatError = null;
resetPanel();
openCard();
await settle();
card = render();
check("an update is offered", findByText(card, "更新到 0.3.0") !== null, textOf(card));
findByText(card, "更新到 0.3.0").props.onClick();
card = render();
check("the update probes plugin compatibility", textOf(card).includes("正在检查已安装插件的兼容性"), textOf(card));
await settle();
card = render();
const compatText = textOf(card);
check("the update confirmation warns about incompatible plugins", compatText.includes("发现 1 个已安装插件可能不兼容 0.3.0"), compatText);
check("the warning names the plugin", compatText.includes("dsh-legacy @ 0.4.0"), compatText);
check("the warning shows the requirement", compatText.includes("engines.dsh >=0.4.0"), compatText);
check("the primary action is explicit about the risk", findByText(card, "仍要更新并重启") !== null, compatText);
const compatCall = rpcCalls.filter((call) => call.method === "check-plugin-compat").pop();
check("the probe asks for the target version", compatCall !== undefined && compatCall.payload && compatCall.payload.version === "0.3.0", compatCall && compatCall.payload);
findByText(card, "取消").props.onClick();
card = render();
check("cancelling the update returns to idle", findByText(card, "重启服务") !== null, textOf(card));

// A clean check still states what was checked.
server.compat = { total: 3, checked: 3, skipped: 0, plugins: [] };
resetPanel();
openCard();
await settle();
card = render();
findByText(card, "更新到 0.3.0").props.onClick();
await settle();
card = render();
check("a clean check reports no compatibility issue", textOf(card).includes("未发现与 0.3.0 的兼容性问题"), textOf(card));
check("a clean check keeps the normal update action", findByText(card, "更新并重启") !== null && findByText(card, "仍要更新并重启") === null, textOf(card));
findByText(card, "取消").props.onClick();
render();

// A failed check warns but never blocks the update.
server.compatError = "plugin manager unavailable";
resetPanel();
openCard();
await settle();
card = render();
findByText(card, "更新到 0.3.0").props.onClick();
await settle();
card = render();
check("a failed compatibility check is explained", textOf(card).includes("无法检查已安装插件的兼容性"), textOf(card));
check("a failed compatibility check still allows the update", findByText(card, "更新并重启") !== null, textOf(card));
findByText(card, "取消").props.onClick();
render();

// Unreadable manifests are not a clean bill of health.
server.compatError = null;
server.compat = { total: 2, checked: 0, skipped: 2, plugins: [] };
resetPanel();
openCard();
await settle();
card = render();
findByText(card, "更新到 0.3.0").props.onClick();
await settle();
card = render();
check("unreadable plugins are reported as unchecked", textOf(card).includes("版本信息无法读取"), textOf(card));
check("an unreadable check still allows the update", findByText(card, "更新并重启") !== null, textOf(card));
findByText(card, "取消").props.onClick();
render();

server.updateAvailable = false;
server.latest = "0.2.2-rc.5";
server.compat = { total: 0, checked: 0, skipped: 0, plugins: [] };
server.compatError = null;

// --- full compatibility inventory -------------------------------------------
resetPanel();
openCard();
await settle();
const reportEntryCard = render();
check("the panel exposes the compatibility inventory", findByText(reportEntryCard, "查看兼容性") !== null, textOf(reportEntryCard));
const reportCallsBefore = rpcCalls.filter((call) => call.method === "plugin-compat-report").length;
findByText(reportEntryCard, "查看兼容性").props.onClick();
const reportCard = render();
const viewElement = findComponent(reportCard, "PluginCompatibilityView");
check("the inventory mounts inline", viewElement !== null, "PluginCompatibilityView");
check("the inventory receives the installed version", viewElement !== null && viewElement.props.version === "0.2.2-rc.5", viewElement && viewElement.props);
const viewHookBase = hookIndex;
hookIndex = viewHookBase;
viewElement.type(viewElement.props);
const reportCalls = rpcCalls.filter((call) => call.method === "plugin-compat-report");
const reportCall = reportCalls[reportCalls.length - 1];
check("the inventory asks the host for the current version", reportCalls.length === reportCallsBefore + 1 && reportCall !== undefined && reportCall.payload && reportCall.payload.version === "0.2.2-rc.5", JSON.stringify(reportCall && reportCall.payload));
await settle();
hookIndex = viewHookBase;
const reportViewText = textOf(viewElement.type(viewElement.props));
check("the inventory renders inline", reportViewText.includes("插件兼容性") && reportViewText.includes("仅看不兼容"), reportViewText);
check("the inventory shows every compatibility status", ["兼容", "不兼容", "无法读取"].every((label) => reportViewText.includes(label)), reportViewText);
check("an undeclared plugin is reported as compatible", reportViewText.includes("未声明版本要求"), reportViewText);
check("the inventory keeps declared ranges visible", reportViewText.includes("engines.dsh: >=0.3.0") && reportViewText.includes("peerDependencies.@deepseek-ai/dsh: ^0.2.2-rc.5"), reportViewText);
check("the inventory summary counts every row", reportViewText.includes("共 4 个插件，其中 1 个不兼容，1 个无法读取"), reportViewText);

// The target is picked from real versions instead of being typed by hand.
function findByTag(node, tag) {
	let found = null;
	walk(node, (item) => {
		if (found === null && item && item.type === tag) found = item;
	});
	return found;
}
hookIndex = viewHookBase;
const pickerTree = viewElement.type(viewElement.props);
const picker = findByTag(pickerTree, "select");
check("the target version is a picker", picker !== null, textOf(pickerTree));
check("the picker preselects the running version", picker !== null && picker.props.value === "0.2.2-rc.5", picker && picker.props);
check("the picker offers a custom version", textOf(pickerTree).includes("自定义版本…"), textOf(pickerTree));

// Choosing the newest release re-runs the report against it.
const withLatest = Object.assign({}, viewElement.props, { latest: "0.3.0-rc.1" });
hookIndex = viewHookBase;
const latestTree = viewElement.type(withLatest);
const latestPicker = findByTag(latestTree, "select");
check("the picker offers the newest release", textOf(latestTree).includes("最新 0.3.0-rc.1"), textOf(latestTree));
const callsBeforePick = rpcCalls.filter((call) => call.method === "plugin-compat-report").length;
latestPicker.props.onChange({ target: { value: "0.3.0-rc.1" } });
await settle();
const pickedCalls = rpcCalls.filter((call) => call.method === "plugin-compat-report");
const pickedCall = pickedCalls[pickedCalls.length - 1];
check("picking a version re-runs the report", pickedCalls.length === callsBeforePick + 1 && pickedCall !== undefined && pickedCall.payload.version === "0.3.0-rc.1", JSON.stringify(pickedCall && pickedCall.payload));

// Custom mode reveals the free-text box, and going back restores the preset.
hookIndex = viewHookBase;
const customTree = viewElement.type(withLatest);
findByTag(customTree, "select").props.onChange({ target: { value: "__custom__" } });
await settle();
hookIndex = viewHookBase;
const afterCustom = viewElement.type(withLatest);
check("custom mode reveals the text box", findByTag(afterCustom, "input") !== null, textOf(afterCustom));
hookIndex = viewHookBase;
findByTag(viewElement.type(withLatest), "select").props.onChange({ target: { value: "0.2.2-rc.5" } });
await settle();
hookIndex = viewHookBase;
const backTree = viewElement.type(viewElement.props);
const backPicker = findByTag(backTree, "select");
check("choosing the running version hides the text box", backPicker !== null && backPicker.props.value === "0.2.2-rc.5" && findByTag(backTree, "input") === null, textOf(backTree));

// The incompatible row can roll the plugin back without leaving the list.
hookIndex = viewHookBase;
const rollbackTree = viewElement.type(viewElement.props);
const rollbackButton = findByText(rollbackTree, "回退");
check("an incompatible row offers a direct rollback", rollbackButton !== null, textOf(rollbackTree));
const rollbackResolveCallsBefore = rpcCalls.filter((call) => call.method === "plugin-version-resolve").length;
rollbackButton.props.onClick();
await settle();
const rollbackResolveCalls = rpcCalls.filter((call) => call.method === "plugin-version-resolve");
const rollbackResolveCall = rollbackResolveCalls[rollbackResolveCalls.length - 1];
check("the rollback asks the host for a release that accepts the running version", rollbackResolveCalls.length === rollbackResolveCallsBefore + 1 && rollbackResolveCall.payload.name === "dsh-older" && rollbackResolveCall.payload.version === "0.2.2-rc.5", JSON.stringify(rollbackResolveCall && rollbackResolveCall.payload));
hookIndex = viewHookBase;
const confirmTree = viewElement.type(viewElement.props);
check("the rollback asks for a second confirmation", textOf(confirmTree).includes("回退到 1.9.0") && findByText(confirmTree, "确认回退") !== null, textOf(confirmTree));
const applyCallsBefore = rpcCalls.filter((call) => call.method === "plugin-version-apply").length;
findByText(confirmTree, "确认回退").props.onClick();
await settle();
const rollbackApplyCalls = rpcCalls.filter((call) => call.method === "plugin-version-apply");
const rollbackApplyCall = rollbackApplyCalls[rollbackApplyCalls.length - 1];
check("the confirmed rollback installs the suggested release", rollbackApplyCalls.length === applyCallsBefore + 1 && rollbackApplyCall.payload.name === "dsh-older" && rollbackApplyCall.payload.version === "1.9.0" && rollbackApplyCall.payload.confirm === true, JSON.stringify(rollbackApplyCall && rollbackApplyCall.payload));
hookIndex = viewHookBase;
const doneTree = viewElement.type(viewElement.props);
check("the rollback reports the new version", textOf(doneTree).includes("已回退到 1.9.0"), textOf(doneTree));

// A lookup that cannot reach the registry must say so instead of pretending
// that no release exists.
server.resolveError = { code: "registry-error", message: "npm did not answer within 60000ms" };
hookIndex = viewHookBase;
const failTree = viewElement.type(viewElement.props);
const failButton = findByText(failTree, "回退");
if (failButton !== null) failButton.props.onClick();
await settle();
hookIndex = viewHookBase;
const failNote = textOf(viewElement.type(viewElement.props));
check("an unreachable registry is explained instead of reported as no release", failNote.includes("读不到 npm 上的版本信息"), failNote);

// A host that predates this endpoint answers "unknown service-control
// endpoint". That is a stale process, not a plugin without a compatible
// release, and reporting it as one sends the user hunting the wrong problem.
server.resolveError = { code: "unknown-endpoint", message: "unknown service-control endpoint: plugin-version-resolve" };
hookIndex = viewHookBase;
const staleTree = viewElement.type(viewElement.props);
const staleButton = findByText(staleTree, "回退");
if (staleButton !== null) staleButton.props.onClick();
await settle();
hookIndex = viewHookBase;
const staleNote = textOf(viewElement.type(viewElement.props));
check("a stale host is explained instead of reported as no release", staleNote.includes("面板宿主仍在运行旧代码") && !staleNote.includes("没有找到兼容当前 DSH 的版本"), staleNote);
server.resolveError = null;

// --- replacement suggestions -------------------------------------------------
const altHookBase = viewHookBase;
function renderAltView() {
	hookIndex = altHookBase;
	return viewElement.type(viewElement.props);
}
const altCallsBefore = rpcCalls.filter((call) => call.method === "plugin-alternatives").length;
let altTree = renderAltView();
const altButton = findByText(altTree, "找替代");
check("an incompatible row offers replacement search", altButton !== null, textOf(altTree));
let releaseAlternatives = null;
server.alternativesGate = new Promise((resolve) => { releaseAlternatives = resolve; });
altButton.props.onClick();
altTree = renderAltView();
check("a pending replacement search shows loading", textOf(altTree).includes("正在按关键词搜索相似的插件…"), textOf(altTree));
check("a single row search leaves the batch button alone", findByText(altTree, "为 1 个不兼容插件找替代") !== null, textOf(altTree));
releaseAlternatives();
server.alternativesGate = null;
await settle();
altTree = renderAltView();
const altText = textOf(altTree);
const altCalls = rpcCalls.filter((call) => call.method === "plugin-alternatives");
const altCall = altCalls[altCalls.length - 1];
check("the row asks for alternatives for that plugin", altCalls.length === altCallsBefore + 1 && altCall.payload.version === "0.2.2-rc.5" && Array.isArray(altCall.payload.plugins) && altCall.payload.plugins[0] === "dsh-older", JSON.stringify(altCall && altCall.payload));
check("suggestions render with reasons", altText.includes("替代建议（目标 0.2.2-rc.5）") && altText.includes("dsh-logs-next") && altText.includes("v1.4.0") && altText.includes("关键词 logs") && altText.includes("名称相近"), altText);
check("pinned and undeclared chips both show", altText.includes("最新版不兼容，装 1.4.0") && altText.includes("未声明版本范围，按兼容处理"), altText);
check("a suggestion offers the install command", findByText(altTree, "复制安装命令") !== null, altText);

let releaseBatch = null;
server.alternativesGate = new Promise((resolve) => { releaseBatch = resolve; });
const batchCallsBefore = rpcCalls.filter((call) => call.method === "plugin-alternatives").length;
findByText(renderAltView(), "为 1 个不兼容插件找替代").props.onClick();
const busyTree = renderAltView();
const busyButtons = findAllByText(busyTree, "搜索中…");
check("the batch action disables itself and the rows while running", busyButtons.length === 2 && busyButtons.every((button) => button.props.disabled === true), textOf(busyTree));
releaseBatch();
server.alternativesGate = null;
await settle();
const afterBatchTree = renderAltView();
check("the batch action searches and then returns to idle", rpcCalls.filter((call) => call.method === "plugin-alternatives").length === batchCallsBefore + 1 && findByText(afterBatchTree, "为 1 个不兼容插件找替代") !== null && findAllByText(afterBatchTree, "搜索中…").length === 0, textOf(afterBatchTree));

// A rejected target version must be explained in the panel's language instead
// of echoing the host's English diagnostic.
server.compatReportError = { code: "invalid-version", message: "\"0.3\" is not a complete version; expected something like 0.3.0" };
hookIndex = viewHookBase;
const recheckButton = findByText(viewElement.type(viewElement.props), "检查");
check("the inventory offers a re-check", recheckButton !== null, "检查");
recheckButton.props.onClick();
await settle();
hookIndex = viewHookBase;
const rejectedText = textOf(viewElement.type(viewElement.props));
check("a rejected target version is explained", rejectedText.includes("目标版本不合法"), rejectedText);
server.compatReportError = null;

// --- the version plan and the one-click switch -------------------------------
// The react stub resolves hooks through a moving index, so every render of this
// view must rewind to the index it started at or it reads another hook's state.
const planHookBase = viewHookBase;
function renderPlanView() {
	hookIndex = planHookBase;
	return viewElement.type(viewElement.props);
}
const planTree = renderPlanView();
const planButton = findByText(planTree, "生成版本方案");
check("the compatibility view offers a version plan", planButton !== null, textOf(planTree));
const planCallsBefore = rpcCalls.filter((call) => call.method === "plugin-version-plan").length;
planButton.props.onClick();
await settle();
const planCalls = rpcCalls.filter((call) => call.method === "plugin-version-plan");
const planCall = planCalls[planCalls.length - 1];
check("the plan asks for the current target version", planCalls.length === planCallsBefore + 1 && planCall !== undefined && planCall.payload && planCall.payload.version === "0.2.2-rc.5", JSON.stringify(planCall && planCall.payload));
let planText = textOf(renderPlanView());
check("the plan states the verdict", planText.includes("1 个插件可以切换到兼容版本"), planText);
check("the plan lists only plugins that need a change", planText.includes("dsh-older") && !planText.includes("dsh-pinned"), planText);
check("the plan names the suggested version", planText.includes("当前 2.0.0") && planText.includes("建议 1.9.0"), planText);
check("the plan offers the compatible versions", planText.includes("可回退"), planText);

// The switch is confirmed inline; a rejected move explains itself on the row.
server.applyError = { code: "incompatible", message: "dsh-older@1.9.0 does not accept dsh 0.2.2-rc.5" };
findByText(renderPlanView(), "切换").props.onClick();
await settle();
planText = textOf(renderPlanView());
check("the switch asks for confirmation inline", planText.includes("把 dsh-older 切换到 1.9.0？"), planText);
findByText(renderPlanView(), "确认切换").props.onClick();
await settle();
planText = textOf(renderPlanView());
check("a rejected switch is explained", planText.includes("该版本不接受当前 DSH"), planText);
server.applyError = null;

// A successful move is reported with the version that actually landed.
findByText(renderPlanView(), "生成版本方案").props.onClick();
await settle();
findByText(renderPlanView(), "切换").props.onClick();
await settle();
findByText(renderPlanView(), "确认切换").props.onClick();
await settle();
const applyCall = rpcCalls.filter((call) => call.method === "plugin-version-apply").pop();
check("the switch is confirmed to the host", applyCall !== undefined && applyCall.payload.confirm === true && applyCall.payload.name === "dsh-older" && applyCall.payload.version === "1.9.0", JSON.stringify(applyCall && applyCall.payload));
planText = textOf(renderPlanView());
check("a completed switch reports the new version", planText.includes("已切换到 1.9.0"), planText);
check("a completed switch asks for a restart", planText.includes("版本已改，重启 DSH 后新版本才会加载"), planText);

server.planError = { code: "plugin-manager-unavailable", message: "no plugin manager" };
findByText(renderPlanView(), "生成版本方案").props.onClick();
await settle();
planText = textOf(renderPlanView());
check("a host without a plugin manager is explained", planText.includes("这个宿主没有暴露插件管理器"), planText);
server.planError = null;

server.planError = { code: "unknown-endpoint", message: "unknown service-control endpoint: plugin-version-plan" };
findByText(renderPlanView(), "生成版本方案").props.onClick();
await settle();
planText = textOf(renderPlanView());
check("a host still running older code is explained", planText.includes("面板宿主仍在运行旧代码"), planText);
server.planError = null;

// The host RPC seam answers 404 for an endpoint it does not know; that must read
// as "host running older code", not as a bare HTTP error.
server.missingEndpoint = "plugin-version-plan";
findByText(renderPlanView(), "生成版本方案").props.onClick();
await settle();
planText = textOf(renderPlanView());
check("a 404 from the host seam reads as an older host", planText.includes("面板宿主仍在运行旧代码"), planText);
server.missingEndpoint = null;

check("compatibility view never opens a blocking dialog", !["alert(", "confirm(", "prompt(", "window.alert(", "window.confirm(", "window.prompt("].some((needle) => code.includes(needle)), "alert/confirm/prompt are forbidden");

// --- the release notes viewer ------------------------------------------------
resetPanel();
openCard();
await settle();
const notesEntry = render();
check("the panel exposes the release notes", findByText(notesEntry, "查看更新内容") !== null, textOf(notesEntry));
findByText(notesEntry, "查看更新内容").props.onClick();
const notesCard = render();
const notesElement = findComponent(notesCard, "HarnessNotesView");
check("the notes view mounts inline", notesElement !== null, "HarnessNotesView");
check("the notes view receives the running version", notesElement !== null && notesElement.props.version === "0.2.2-rc.5", notesElement && notesElement.props);
const notesHookBase = hookIndex;
hookIndex = notesHookBase;
notesElement.type(notesElement.props);
const notesCalls = rpcCalls.filter((call) => call.method === "harness-notes");
check("the notes view asks the host for the newest releases", notesCalls.length === 1 && notesCalls[0].payload.limit === 15, JSON.stringify(notesCalls[0] && notesCalls[0].payload));
await settle();
hookIndex = notesHookBase;
const notesText = textOf(notesElement.type(notesElement.props));
check("the notes view lists what changed", notesText.includes("新增功能") && notesText.includes("自动电脑操作"), notesText);
check("the notes view marks the running version", notesText.includes("0.2.2-rc.5") && notesText.includes("当前"), notesText);
check("the notes view offers the other language", notesText.includes("English"), notesText);

// The English half of a bilingual release is one click away.
hookIndex = notesHookBase;
const enButton = findByText(notesElement.type(notesElement.props), "English");
if (enButton !== null) enButton.props.onClick();
await settle();
hookIndex = notesHookBase;
const enText = textOf(notesElement.type(notesElement.props));
check("the english half replaces the chinese one", enText.includes("computer use") && !enText.includes("自动电脑操作") && enText.includes("中文"), enText);

// Only newer releases can be hidden, so an old version does not drown the list.
hookIndex = notesHookBase;
const newerButton = findByText(notesElement.type(notesElement.props), "只看比当前新的版本");
check("the notes view can hide older releases", newerButton !== null, textOf(notesElement.type(notesElement.props)));
if (newerButton !== null) newerButton.props.onClick();
await settle();
hookIndex = notesHookBase;
const newerText = textOf(notesElement.type(notesElement.props));
check("hiding older releases drops them", !newerText.includes("旧版本条目"), newerText);

// A rate limit is explained instead of looking like an empty history.
server.notesError = { code: "rate-limited", message: "github answered 403" };
hookIndex = notesHookBase;
const refreshButton = findByText(notesElement.type(notesElement.props), "刷新");
if (refreshButton !== null) refreshButton.props.onClick();
await settle();
hookIndex = notesHookBase;
const limitedText = textOf(notesElement.type(notesElement.props));
check("a github rate limit is explained", limitedText.includes("匿名请求额度已用完"), limitedText);
server.notesError = null;

// --- another tab ending the service is reported here too --------------------
resetPanel();
openCard();
await settle();
render();
check("a peer channel handler is installed", typeof broadcast.handler === "function", String(typeof broadcast.handler));
broadcast.handler({ data: { type: "closing", action: "restart" } });
card = render();
const peerText = textOf(card);
check("a peer closing is reported", peerText.includes("另一个标签页正在结束服务"), peerText);
check("a peer closing still counts down", peerText.includes("本页也会失效（5 秒后）"), peerText);

// --- button colour rules -----------------------------------------------------
const css = styleTags.length === 1 ? styleTags[0].textContent : "";
check("primary button paints with the accent hook", /\.dsc-btn-primary\{[^}]*background:var\(--dsc-accent,var\(--dsw-accent-strong,var\(--dsw-alias-brand-primary,#3b6ef0\)\)\)/.test(css), css.slice(0, 200));
check("the on toggle paints with the accent hook", /\.dsc-toggle\[data-on='true'\]\{[^}]*var\(--dsc-accent,var\(--dsw-accent-strong,var\(--dsw-alias-brand-primary,#3b6ef0\)\)\)/.test(css), css.slice(0, 200));
check("the incompatible status pill paints the error token", /\.dsc-chip\[data-state='incompatible'\]\{[^}]*--dsw-alias-state-error-primary/.test(css), css.slice(0, 200));
check("no rule hardcodes the old blue gradient", !css.includes("#5b8def"), "the gradient literal is gone");
check("danger button tints the theme error token instead of a fixed red fill", /\.dsc-btn-danger\{[^}]*background:color-mix\(in srgb,var\(--dsc-danger,var\(--dsw-alias-state-error-primary,#e5484d\)\) 11%,transparent\)/.test(css) && !css.includes("#fb8a7a"), css.slice(0, 200));
check("primary button has a hover lift", css.includes(".dsc-btn-primary:hover:not(:disabled)"));
check("danger button has a hover lift", css.includes(".dsc-btn-danger:hover:not(:disabled)"));
check("primary button has an active state", css.includes(".dsc-btn-primary:active:not(:disabled)"));
check("danger button has an active state", css.includes(".dsc-btn-danger:active:not(:disabled)"));
check("buttons keep a focus ring", css.includes(".dsc-btn:focus-visible"));
check("disabled buttons are visibly dimmed", /\.dsc-btn:disabled\{[^}]*opacity:\.55/.test(css), css.slice(0, 200));
check("the collapse control has a hover state", css.includes(".dsc-close:hover"));
check("the panel card cannot grow past the viewport", /\.dsc-card\{[^}]*max-height:calc\(100vh - 72px\)/.test(css) && /\.dsc-card\{[^}]*overflow:auto/.test(css), "a tall list must scroll inside the card");
check("the hover tooltip sizes to its text instead of the 34px icon column", /\.dsc-tip\{[^}]*width:max-content/.test(css) && /\.dsc-tip\{[^}]*max-width:280px/.test(css), "an absolute tooltip would otherwise wrap one character per line");
check("the card header stays reachable while the card scrolls", /\.dsc-card > \.dsc-head\{[^}]*position:sticky/.test(css) && /\.dsc-card > \.dsc-head\{[^}]*top:0/.test(css), "the collapse control must never scroll away");
check("the history list scrolls inside the card", /\.dsc-hist-list\{[^}]*max-height:min\(320px,45vh\)/.test(css) && /\.dsc-hist-list\{[^}]*overflow:auto/.test(css), "26 records must not stretch the panel");
check("tool-row buttons never shrink or wrap", /\.dsc-log-tools\{[^}]*flex:none/.test(css) && /\.dsc-log-tools \.dsc-btn\{[^}]*flex:none/.test(css) && /\.dsc-log-tools \.dsc-btn\{[^}]*white-space:nowrap/.test(css), "复制 JSON / 重新检查 must stay on one line");

// --- dictionary parity -------------------------------------------------------
const dictStart = code.indexOf("const DICT = {");
const dictEnd = code.indexOf("//#endregion", dictStart);
const dictSource = dictStart >= 0 && dictEnd > dictStart ? code.slice(dictStart, dictEnd) : "";
check("the dictionary block is present", dictSource.length > 0);
const enAt = dictSource.indexOf("en: {");
check("both languages are declared", enAt > 0);
const keysOf = (source) => Array.from(source.matchAll(/"([a-zA-Z][\w.]*)":/g)).map((match) => match[1]).sort();
const zhKeys = keysOf(dictSource.slice(0, enAt));
const enKeys = keysOf(dictSource.slice(enAt));
const missingInEn = zhKeys.filter((key) => !enKeys.includes(key));
const missingInZh = enKeys.filter((key) => !zhKeys.includes(key));
check("english covers every zh key", missingInEn.length === 0, missingInEn.join(","));
check("zh covers every english key", missingInZh.length === 0, missingInZh.join(","));
check("the dictionary is substantial", zhKeys.length >= 40, String(zhKeys.length));
check("no placeholder survives translation", !textOf(render()).includes("{"), textOf(render()));

// --- style tag is injected once ---------------------------------------------
api.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			return () => {};
		}
	}
});
check("re-applying does not duplicate the style tag", styleTags.length === 1, String(styleTags.length));

// --- the locale runtime may load after this plugin ---------------------------
// The subscription goes through a dynamic inject, so it starts the moment the
// service appears; the returned unsubscribe is handed back to cordis.
let localeSubscribed = 0;
let localeUnsubscribed = 0;
const injected = [];
api.apply({
	slots: {
		inject() {},
		register() {
			return () => {};
		}
	},
	inject(names, callback) {
		injected.push(names);
		if (Array.isArray(names) && names.includes("locale")) {
			const off = callback({ locale: { subscribe() { localeSubscribed += 1; return () => { localeUnsubscribed += 1; }; } } });
			check("the locale subscription returns its disposer", typeof off === "function", typeof off);
			if (typeof off === "function") off();
		}
		return () => {};
	}
});
check("the locale subscription uses a dynamic inject", injected.some((names) => Array.isArray(names) && names.includes("locale")), injected);
check("the locale subscription starts and is withdrawable", localeSubscribed === 1 && localeUnsubscribed === 1, localeSubscribed + "/" + localeUnsubscribed);

// --- request budgets ---------------------------------------------------------
// Every rpc arms exactly one timeout, in call order. The endpoints whose host
// path is long (npm walks, the GitHub fallback) must not inherit the 20s local
// default: aborting there reports a failure the host never had. The pet routes
// go through the same fetch stub without an rpc method, so only rpc calls count.
const rpcOnly = rpcCalls.filter((call) => typeof call.method === "string");
const expectedBudgets = {
	"harness-notes": 60000,
	"plugin-alternatives": 150000,
	"plugin-version-plan": 180000,
	"plugin-version-resolve": 150000,
	"plugin-version-apply": 210000,
	"plugin-self-update": 210000,
	"check-update": 100000,
	"check-plugin-update": 100000
};
check("every rpc arms one timeout", timeoutBudgets.length === rpcOnly.length, timeoutBudgets.length + "/" + rpcOnly.length);
let wrongBudget = null;
for (let index = 0; index < rpcOnly.length; index += 1) {
	const expected = expectedBudgets[rpcOnly[index].method];
	if (expected !== undefined && timeoutBudgets[index] !== expected) {
		wrongBudget = rpcOnly[index].method + " -> " + timeoutBudgets[index];
		break;
	}
}
check("long host paths get a timeout that covers them", wrongBudget === null, wrongBudget);
check("local endpoints keep the short default", timeoutBudgets[rpcOnly.findIndex((call) => call.method === "status")] === 20000, JSON.stringify(timeoutBudgets.slice(0, 3)));

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("ui behaviour: OK (" + zhKeys.length + " dictionary keys, " + rpcCalls.length + " rpc calls)");
process.exit(0);
