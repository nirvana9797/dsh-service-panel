/**
 * Smoke test for the browser half, runnable in plain Node.
 *
 * The shipped bundle is a CJS module registered through window.__ModuleLoader__,
 * so this harness stubs that loader, a minimal React hook runtime, and the
 * page globals, then renders the panel in both its collapsed and expanded
 * states and asserts on the produced element tree. It also drives the two
 * interaction rules the panel promises: the collapse control is a minus, and a
 * press outside the card closes it. Labels are asserted in both languages,
 * selected the same way the panel selects them (documentElement.lang).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const bundlePath = join(here, "..", "lib", "client.js");
const code = readFileSync(bundlePath, "utf8");

let entry = null;
const styleTags = [];
/** Document-level listeners the panel registers while the card is open. */
const listeners = new Map();

const documentStub = {
	documentElement: { lang: "zh-CN" },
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
	},
	addEventListener(type, handler) {
		listeners.set(type, handler);
	},
	removeEventListener(type) {
		listeners.delete(type);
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
let SettingsComponent = null;
const injectedSlots = [];
api.apply({
	slots: {
		inject(name, factory) {
			injectedSlots.push(name);
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") {
				check("settings section id", options.id === "service-control", options.id);
				check("settings section label", typeof options.label === "function" && options.label() === "服务控制", options.label && options.label());
				SettingsComponent = component;
				return () => {};
			}
			check("registers into shell.overlay", options.name === "shell.overlay", options.name);
			check("slot id", options.id === "service-control", options.id);
			Component = component;
			return () => {};
		}
	}
});
check("both slots are injected", injectedSlots.includes("shell.overlay") && injectedSlots.includes("settings.section"), JSON.stringify(injectedSlots));
check("component registered", typeof Component === "function");
check("settings component registered", typeof SettingsComponent === "function");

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

// --- collapsed state ---------------------------------------------------------
const collapsed = render();
const icon = findByClass(collapsed, "dsc-icon");
check("collapsed state renders the power icon", icon !== null);
check("icon is a button", icon !== null && icon.type === "button");
check("icon carries an aria-label", icon !== null && typeof icon.props["aria-label"] === "string", icon && icon.props["aria-label"]);

const collapsedText = textOf(collapsed);
check("tooltip explains the click", collapsedText.includes("重启") && collapsedText.includes("关闭"), collapsedText);
check("collapsed state does not render the card", collapsedText.includes("DeepSeek Harness 服务") === false);
check("no document listeners while collapsed", listeners.size === 0, String(listeners.size));

// --- expanded state (Chinese) ------------------------------------------------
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

// The collapse control is a minus glyph, not the letter x.
const closeButton = findByClass(expanded, "dsc-close");
check("expanded state renders the collapse control", closeButton !== null);
check("collapse control is a button", closeButton !== null && closeButton.type === "button");
check("collapse control carries the zh title", closeButton !== null && closeButton.props.title === "收起", closeButton && closeButton.props.title);
// This stub renders elements but not components, so invoke the glyph itself.
const glyph = closeButton === null ? null : closeButton.children[0];
const closeIcon = glyph !== null && glyph !== undefined && typeof glyph.type === "function" ? glyph.type() : glyph;
check("collapse control draws a minus path", closeIcon !== null && closeIcon !== undefined && closeIcon.type === "svg"
	&& closeIcon.children.some((child) => child.props && child.props.d === "M5 12h14"),
	closeIcon && JSON.stringify(closeIcon.props));
check("collapse control no longer prints an x", textOf(closeButton) === "", textOf(closeButton));

// The first open triggers one silent background update check.
await new Promise((resolve) => setTimeout(resolve, 30));
check("first open runs one update check", rpcCalls.filter((call) => call.method === "check-update").length === 1, JSON.stringify(rpcCalls.map((c) => c.method)));

// --- outside click collapses -------------------------------------------------
check("open card registers a document pointer listener", typeof listeners.get("mousedown") === "function", String(listeners.size));
const outsideTarget = { closest: () => null };
listeners.get("mousedown")({ target: outsideTarget });
render();
const afterOutside = textOf(render());
check("a press outside the card collapses it", afterOutside.includes("DeepSeek Harness 服务") === false, afterOutside);
check("collapsed again leaves no document listeners", listeners.size === 0, String(listeners.size));

// A press inside the card must not collapse it.
findByClass(render(), "dsc-icon").props.onClick();
render();
const insideHandler = listeners.get("mousedown");
const insideTarget = { closest: (selector) => (selector === ".dsc-card" ? {} : null) };
insideHandler({ target: insideTarget });
const stillOpen = textOf(render());
check("a press inside the card keeps it open", stillOpen.includes("DeepSeek Harness 服务"), stillOpen);

// --- expanded state (English) ------------------------------------------------
documentStub.documentElement.lang = "en";
const englishText = textOf(render());
check("english card title", englishText.includes("DeepSeek Harness service"), englishText);
check("english restart action", englishText.includes("Restart service"), englishText);
check("english stop action", englishText.includes("Stop service"), englishText);
check("english status row", englishText.includes("Running"), englishText);
check("english collapse title", findByClass(render(), "dsc-close").props.title === "Collapse");
check("english leaves no chinese label behind", englishText.includes("重启服务") === false && englishText.includes("运行中") === false, englishText);

check("css injected exactly once", styleTags.length === 1, String(styleTags.length));
check("css is scoped to the dsc prefix", styleTags.length === 1 && styleTags[0].textContent.includes(".dsc-icon"));
check("plugin css marker set", styleTags.length === 1 && styleTags[0].dataset.plugin === "dsh-service-panel");
// Dark mode: every control must inherit a theme token, never a bare light colour.
const pluginCss = styleTags.length === 1 ? styleTags[0].textContent : "";
check("the number field inherits a themed text colour", /\.dsc-num\{[^}]*color:var\(--dsw-alias-label-primary/.test(pluginCss), pluginCss.slice(0, 200));
check("no rule paints a hard white background", /background:#(?:fff|ffffff)\b/.test(pluginCss) === false, (pluginCss.match(/background:#(?:fff|ffffff)\b/g) || []).join(","));
check("the runtime facts are a grid", pluginCss.includes(".dsc-facts{display:grid"));
// The corner control is a pill around one glyph: no text, but not a square.
check("the corner button is a pill", /\.dsc-icon\{[^}]*width:34px/.test(pluginCss) && /\.dsc-icon\{[^}]*border-radius:9px/.test(pluginCss), pluginCss.slice(0, 200));
check("the corner button has no label rule", pluginCss.includes(".dsc-icon-label") === false);
check("the corner button takes an accent hook", /\.dsc-icon\{[^}]*color:var\(--dsc-accent,var\(--dsw-accent-strong/.test(pluginCss), pluginCss.slice(0, 300));
check("a custom icon image fills the corner button", /\.dsc-icon-img\{[^}]*object-fit:cover/.test(pluginCss), pluginCss.slice(0, 300));
check("the icon file input stays hidden", pluginCss.includes(".dsc-icon-file{display:none}"), pluginCss.slice(0, 300));
check("the icon preview is a rounded thumbnail", /\.dsc-icon-preview\{[^}]*border-radius:7px/.test(pluginCss), pluginCss.slice(0, 300));
check("the embedded root sits in the pane flow", pluginCss.includes(".dsc-root-embedded{position:static"), pluginCss.slice(0, 300));
check("the embedded card fills and scrolls in its pane", /\.dsc-root-embedded\{[^}]*flex:1 1 auto;min-height:0/.test(pluginCss) && /\.dsc-card\[data-embedded='true'\]\{[^}]*flex:1 1 auto;min-height:0;overflow:auto/.test(pluginCss) && pluginCss.includes(".dsc-card[data-embedded='true']>.dsc-head{border-radius:0}"), pluginCss.slice(0, 300));

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("client smoke: OK (" + rpcCalls.length + " rpc calls, " + styleTags.length + " style tag)");
// The panel polls on an interval; stop the harness explicitly instead of
// waiting for the event loop to drain.
process.exit(0);
