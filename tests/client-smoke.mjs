/**
 * Smoke test for the browser half, runnable in plain Node.
 *
 * The shipped bundle is a CJS module registered through window.__ModuleLoader__,
 * so this harness stubs that loader, a minimal React hook runtime, and the
 * page globals, then renders the panel in both its collapsed and expanded
 * states and asserts on the produced element tree.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const bundlePath = join(here, "..", "lib", "client.js");
const code = readFileSync(bundlePath, "utf8");

let entry = null;
const styleTags = [];

const documentStub = {
	querySelector(selector) {
		return styleTags.find((tag) => "style[data-plugin-css=" + JSON.stringify(tag.dataset.pluginCss) + "]" === selector) || null;
	},
	createElement() {
		const element = { dataset: {}, textContent: "" };
		return element;
	},
	head: {
		appendChild(tag) {
			styleTags.push(tag);
		}
	}
};

const windowStub = {
	__ModuleLoader__: {
		load(registered) {
			entry = registered;
		}
	},
	addEventListener() {},
	removeEventListener() {},
	innerWidth: 1440,
	innerHeight: 900
};

// --- minimal React -----------------------------------------------------------
let hooks = [];
let hookIndex = 0;
/** Cleanups registered by useEffect during the current render. */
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
		return [current.value, function setValue(next) { current.value = next; }];
	},
	useEffect(effect) {
		// Mount semantics: run the effect once per render and keep its cleanup so
		// the next render can tear it down like an unmount would.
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

// --- page globals ------------------------------------------------------------
const rpcCalls = [];
const fetchStub = async function (url, init) {
	const body = JSON.parse(init.body);
	rpcCalls.push({ url, method: body.method, payload: body.payload });
	let result;
	if (body.method === "check-update") {
		result = { ok: true, update: { installed: "0.2.2-rc.5", latest: "0.2.3", updateAvailable: true, distTag: "latest", package: "@deepseek-ai/dsh", checkedAt: "2026-12-02T00:00:00.000Z" } };
	} else {
		result = { ok: true, status: { pid: 4242, port: 18082, origin: "http://127.0.0.1:18082", version: "0.2.2-rc.5", node: "26.13.1", uptimeSec: 3725, platform: "win32", cwd: "C:/work", profile: "web", argv: [], pending: null } };
	}
	return { ok: true, json: async () => ({ type: "server-response", rpcId: body.rpcId, result }) };
};

new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid" }, fetchStub);

const failures = [];
function check(name, condition, detail) {
	if (!condition) failures.push(name + (detail === undefined ? "" : " -> " + detail));
}

check("bundle registered through the module loader", entry !== null);
check("entry id", entry !== null && entry.id === "dsh-service-panel", entry && entry.id);

const api = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});
check("exports.apply is a function", typeof api.apply === "function");
check("exports.inject requests slots", Array.isArray(api.inject) && api.inject.includes("slots"), JSON.stringify(api.inject));

let Component = null;
api.apply({
	slots: {
		inject(name, factory) {
			check("registers into shell.overlay", name === "shell.overlay", name);
			factory();
		},
		register(options, component) {
			check("slot id", options.id === "service-control", options.id);
			check("slot layer name", options.name === "shell.overlay", options.name);
			Component = component;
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

// --- collapsed state ---------------------------------------------------------
const collapsed = render();
let icon = null;
walk(collapsed, (node) => {
	if (node.props && node.props.className === "dsc-icon") icon = node;
});
check("collapsed state renders the power icon", icon !== null);
check("icon is a button", icon !== null && icon.type === "button");
check("icon carries an aria-label", icon !== null && typeof icon.props["aria-label"] === "string", icon && icon.props["aria-label"]);

const collapsedText = textOf(collapsed);
check("tooltip explains the click", collapsedText.includes("重启") && collapsedText.includes("关闭"), collapsedText);
check("collapsed state does not render the card", collapsedText.includes("DeepSeek Harness 服务") === false);

// --- expanded state ----------------------------------------------------------
icon.props.onClick();
render();
// The panel loads status and runs one update check on its first open; both are
// async, so let their promises settle before re-rendering to assert.
await new Promise((resolve) => setTimeout(resolve, 60));
const expanded = render();
const expandedText = textOf(expanded);
check("expanded state renders the card title", expandedText.includes("DeepSeek Harness 服务"), expandedText);
check("expanded state shows the status row", expandedText.includes("运行中"));
check("expanded state shows the restart action", expandedText.includes("重启服务"));
check("expanded state shows the stop action", expandedText.includes("关闭服务"));
check("expanded state offers the update action when one is available", expandedText.includes("更新到 0.2.3"), expandedText);
check("no leftover confirm buttons in the idle state", expandedText.includes("确认重启") === false);

// The first open triggers one silent background update check.
await new Promise((resolve) => setTimeout(resolve, 30));
check("first open runs one update check", rpcCalls.filter((call) => call.method === "check-update").length === 1, JSON.stringify(rpcCalls.map((c) => c.method)));

check("css injected exactly once", styleTags.length === 1, String(styleTags.length));
check("css is scoped to the dsc prefix", styleTags.length === 1 && styleTags[0].textContent.includes(".dsc-icon"));
check("plugin css marker set", styleTags.length === 1 && styleTags[0].dataset.plugin === "dsh-service-panel");

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("client smoke: OK (" + rpcCalls.length + " rpc calls, " + styleTags.length + " style tag)");
// The panel polls on an interval; stop the harness explicitly instead of
// waiting for the event loop to drain.
process.exit(0);
