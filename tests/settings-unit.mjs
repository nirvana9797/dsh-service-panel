/**
 * Settings suite: the autostart shortcut module, the host endpoint that drives
 * it, and the settings page the browser half contributes.
 *
 * Autostart is the only preference that leaves the browser, so it is tested at
 * the boundary that matters: a temp APPDATA directory stands in for the real
 * Startup folder, and the assertions are on the one file the plugin owns. The
 * settings page is rendered through the same stubbed loader the other client
 * suites use, with a localStorage stub so preferences actually persist.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const failures = [];
function check(name, condition, detail) {
	if (!condition) failures.push(name + (detail === undefined ? "" : " -> " + String(detail)));
}

// --- the autostart module ----------------------------------------------------
const { buildCommand, readAutostart, writeAutostart, autostartPath, parseAutostart } = await import("../lib/autostart.js");

const root = mkdtempSync(join(tmpdir(), "dsc-settings-"));
// Every location the module resolves is pointed inside the temp root; the real
// profile is never touched on any platform.
process.env.APPDATA = join(root, "AppData", "Roaming");
process.env.HOME = join(root, "home");
process.env.USERPROFILE = process.env.HOME;
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.XDG_STATE_HOME = join(root, "state");
process.env.LOCALAPPDATA = join(root, "AppData", "Local");
const windows = process.platform === "win32";
const darwin = process.platform === "darwin";
const linux = process.platform === "linux";

const empty = readAutostart();
check("a missing entry reads as off", empty.enabled === false, JSON.stringify(empty));
check("autostart is wired on the three desktop platforms", empty.supported === true, JSON.stringify(empty));
check("the reported format matches the platform", empty.format === (windows ? "cmd" : darwin ? "plist" : "desktop"), JSON.stringify(empty));

if (windows) {
	const path = autostartPath();
	check("the shortcut lives in the Startup folder", typeof path === "string" && path.endsWith(join("Programs", "Startup", "dsh-service-panel.cmd")), path);

	const launch = { node: "C:\\Program Files\\node.exe", args: ["C:\\dsh\\bin.js", "web"], cwd: "C:\\work dir" };
	const command = buildCommand(launch);
	check("the shortcut disables echo", command.startsWith("@echo off\r\n"), command);
	check("the shortcut restores the working directory", command.includes('cd /d "C:\\work dir"'), command);
	check("the shortcut quotes the node binary", command.includes('"C:\\Program Files\\node.exe"'), command);
	check("the shortcut repeats every argument", command.includes('"C:\\dsh\\bin.js" "web"'), command);
	check("the shortcut uses cmd line endings", command.endsWith("\r\n"), JSON.stringify(command.slice(-4)));

	const percent = buildCommand({ node: "C:\\100%\\node.exe", args: ["C:\\a%20b\\bin.js"], cwd: "C:\\work%dir" });
	check("cmd escapes literal percent signs", percent.includes('"C:\\100%%\\node.exe"') && percent.includes('"C:\\a%%20b\\bin.js"') && percent.includes('cd /d "C:\\work%%dir"'), percent);
	const percentBack = parseAutostart(percent, "cmd");
	check("cmd reads literal percent signs back", percentBack.command.includes('"C:\\100%\\node.exe"') && percentBack.command.includes('"C:\\a%20b\\bin.js"') && percentBack.command.includes("%%") === false, percentBack.command);

	const noBrowser = buildCommand({ ...launch, openBrowser: false });
	check("the browser can be left closed", noBrowser.includes('"--no-open"'), noBrowser);
	const withBrowser = buildCommand({ ...launch, openBrowser: true, args: launch.args.concat("--no-open") });
	check("the browser choice removes an old --no-open", withBrowser.includes("--no-open") === false, withBrowser);

	const on = writeAutostart(true, launch);
	check("enabling writes the shortcut", existsSync(path), path);
	check("enabling reports the new state", on.enabled === true && on.supported === true, JSON.stringify(on));
	check("the stored command is readable", typeof on.command === "string" && on.command.includes("bin.js"), on.command);
	check("the file holds exactly the built command", readFileSync(path, "utf8") === command, "content differs");

	const quiet = writeAutostart(true, { ...launch, openBrowser: false });
	check("the shortcut records a closed browser", quiet.openBrowser === false && quiet.command.includes('"--no-open"'), JSON.stringify(quiet));
	const loud = writeAutostart(true, { ...launch, openBrowser: true });
	check("the shortcut records an open browser", loud.openBrowser === true && loud.command.includes("--no-open") === false, JSON.stringify(loud));

	const off = writeAutostart(false, launch);
	check("disabling deletes the shortcut", existsSync(path) === false, path);
	check("disabling reports the new state", off.enabled === false, JSON.stringify(off));
	check("disabling twice is harmless", writeAutostart(false, launch).enabled === false, "second disable");

	let refused = 0;
	const refuse = (fn) => {
		try {
			fn();
		} catch (error) {
			refused += 1;
		}
	};
	refuse(() => buildCommand({ args: ["x"], cwd: root }));
	refuse(() => buildCommand({ node: "node", args: [], cwd: root }));
	refuse(() => buildCommand({ node: "node", args: ['a"b'], cwd: root }));
	refuse(() => buildCommand({ node: "node", args: ["x"], cwd: 'a"b' }));
	refuse(() => buildCommand({ node: "node", args: ["x".repeat(5000)], cwd: root }));
	check("unusable launch commands are refused", refused === 5, refused);
}

// macOS and Linux: the same enable / read / disable contract, on this host only.
if (darwin || linux) {
	const path = autostartPath();
	const launch = { node: "/usr/local/bin/node", args: ["/opt/dsh/bin.js", "web"], cwd: "/home/u/work dir" };
	if (darwin) {
		check("the agent lives in LaunchAgents", path.endsWith(join("Library", "LaunchAgents", "dev.dsh-service-panel.plist")), path);
	} else {
		check("the entry lives in the XDG autostart dir", path.endsWith(join("autostart", "dsh-service-panel.desktop")), path);
	}
	const on = writeAutostart(true, launch);
	check("enabling writes the entry", existsSync(path), path);
	check("enabling reports the new state", on.enabled === true && on.supported === true, JSON.stringify(on));
	check("the stored command is readable", typeof on.command === "string" && on.command.includes("bin.js"), on.command);
	const quiet = writeAutostart(true, { ...launch, openBrowser: false });
	check("the entry records a closed browser", quiet.openBrowser === false, JSON.stringify(quiet));
	const loud = writeAutostart(true, { ...launch, openBrowser: true });
	check("the entry records an open browser", loud.openBrowser === true && loud.command.includes("--no-open") === false, JSON.stringify(loud));
	const off = writeAutostart(false, launch);
	check("disabling deletes the entry", existsSync(path) === false, path);
	check("disabling reports the new state", off.enabled === false, JSON.stringify(off));
}

// --- every format is buildable and parseable on any host --------------------
const posixLaunch = { node: "/usr/local/bin/node", args: ["/opt/dsh/bin.js", "web"], cwd: "/home/u/work dir" };
const plist = buildCommand({ ...posixLaunch, openBrowser: false }, "darwin");
check("the plist names the node binary", plist.includes("<string>/usr/local/bin/node</string>"), plist);
check("the plist repeats the arguments", plist.includes("<string>/opt/dsh/bin.js</string>") && plist.includes("<string>web</string>"), plist);
check("the plist records --no-open", plist.includes("<string>--no-open</string>"), plist);
check("the plist sets the working directory", plist.includes("<string>/home/u/work dir</string>"), plist);
check("the plist starts at login and stays down when stopped", plist.includes("<key>RunAtLoad</key>") && plist.includes("<key>KeepAlive</key>"), plist);
check("the plist parses back", parseAutostart(plist, "plist").openBrowser === false && parseAutostart(plist, "plist").command.includes("bin.js"), JSON.stringify(parseAutostart(plist, "plist")));
check("XML in arguments is escaped", buildCommand({ node: "/opt/a&b/node", args: ["x<y>"], cwd: "/t" }, "darwin").includes("<string>/opt/a&amp;b/node</string>"), "not escaped");

const desktop = buildCommand(posixLaunch, "linux");
check("the desktop entry declares itself", desktop.startsWith("[Desktop Entry]"), desktop);
check("the desktop entry quotes every Exec argument", desktop.includes('Exec="/usr/local/bin/node" "/opt/dsh/bin.js" "web"'), desktop);
check("the desktop entry sets the path", desktop.includes("Path=/home/u/work dir"), desktop);
check("the desktop entry parses back", parseAutostart(desktop, "desktop").openBrowser === true && parseAutostart(desktop, "desktop").command.includes("bin.js"), JSON.stringify(parseAutostart(desktop, "desktop")));
check("the desktop entry records --no-open", parseAutostart(buildCommand({ ...posixLaunch, openBrowser: false }, "linux"), "desktop").openBrowser === false, "no-open lost");
check("Exec quoting survives reserved characters", buildCommand({ node: "/opt/n", args: ["a b", 'c"d', "e$f"], cwd: "/t" }, "linux").includes('"c\\"d"'), buildCommand({ node: "/opt/n", args: ["a b", 'c"d', "e$f"], cwd: "/t" }, "linux"));
check("Exec quoting doubles literal percent signs", buildCommand({ node: "/opt/100%/node", args: ["/a%20b/bin.js"], cwd: "/t" }, "linux").includes('Exec="/opt/100%%/node" "/a%%20b/bin.js"'), buildCommand({ node: "/opt/100%/node", args: ["/a%20b/bin.js"], cwd: "/t" }, "linux"));
const desktopPercent = parseAutostart(buildCommand({ node: "/opt/100%/node", args: ["/a%20b/bin.js"], cwd: "/t" }, "linux"), "desktop");
check("Exec reads literal percent signs back", desktopPercent.command.includes('"/opt/100%/node"') && desktopPercent.command.includes('"/a%20b/bin.js"'), desktopPercent.command);

let unsupported = false;
try {
	buildCommand(posixLaunch, "freebsd");
} catch (error) {
	unsupported = true;
}
check("an unsupported platform is refused", unsupported === true, unsupported);

// --- the host endpoint that drives it --------------------------------------
const { apply } = await import("../lib/index.js");
let handler = null;
const logs = [];
apply({
	logger() {
		return { info: (...args) => logs.push(args.join(" ")), warn: () => {}, error: () => {} };
	},
	webServer: {
		getOrigin: () => "http://127.0.0.1:18099",
		register(spec) {
			handler = spec.handler;
			return () => {};
		}
	},
	connection: { requestRejection: () => undefined },
	effect(fn) {
		fn();
	}
}, {});

function makeRequest(method, url, body) {
	const req = new EventEmitter();
	req.method = method;
	req.url = url;
	req.destroyed = false;
	req.destroy = () => { req.destroyed = true; };
	setImmediate(() => {
		if (req.destroyed) return;
		if (body !== undefined) req.emit("data", Buffer.from(body, "utf8"));
		req.emit("end");
	});
	return req;
}

function makeResponse() {
	return {
		statusCode: null,
		headers: null,
		body: "",
		writeHead(code, headers) {
			this.statusCode = code;
			this.headers = headers || {};
			return this;
		},
		end(chunk) {
			if (chunk !== undefined) this.body += String(chunk);
		}
	};
}

async function call(endpoint, payload) {
	const body = JSON.stringify({ type: "client-request", rpcId: "r1", method: endpoint, payload: payload || {} });
	const res = makeResponse();
	await handler(makeRequest("POST", "/dsh-service-panel/" + endpoint, body), res);
	return JSON.parse(res.body).result;
}

const beforeStatus = await call("status");
check("status always reports autostart", beforeStatus.ok === true && beforeStatus.status.autostart !== undefined, JSON.stringify(beforeStatus));
check("status autostart starts off", beforeStatus.status.autostart.enabled === false, JSON.stringify(beforeStatus.status.autostart));

const enabled = await call("set-autostart", { enabled: true });
check("the host turns autostart on", enabled.ok === true && enabled.action === "set-autostart", JSON.stringify(enabled));
check("the host reports the platform's file format", enabled.ok === true && ["cmd", "plist", "desktop"].includes(enabled.autostart.format), JSON.stringify(enabled.autostart));
check("the host writes the startup entry", enabled.ok === true && enabled.autostart.enabled === true, JSON.stringify(enabled));
check("the host reports the entry path", enabled.ok === true && typeof enabled.autostart.path === "string" && enabled.autostart.path.length > 0, JSON.stringify(enabled.autostart));
check("the host repeats its own command line", enabled.ok === true && typeof enabled.autostart.command === "string" && enabled.autostart.command.includes(process.argv[1] || "node"), enabled.autostart.command);
check("autostart defaults to opening the browser", enabled.autostart.openBrowser === true, JSON.stringify(enabled.autostart));
const quiet = await call("set-autostart", { enabled: true, openBrowser: false });
check("the host stores a closed browser", quiet.ok === true && quiet.autostart.openBrowser === false, JSON.stringify(quiet));
check("the closed choice is written as --no-open", typeof quiet.autostart.command === "string" && quiet.autostart.command.includes("--no-open"), quiet.autostart.command);
const loud = await call("set-autostart", { enabled: true, openBrowser: true });
check("the host can reopen the browser", loud.ok === true && loud.autostart.openBrowser === true && loud.autostart.command.includes("--no-open") === false, JSON.stringify(loud));
const afterStatus = await call("status");
check("status sees the new state", afterStatus.status.autostart.enabled === true, JSON.stringify(afterStatus.status.autostart));
check("autostart is logged", logs.some((line) => line.includes("autostart") && line.includes("enabled")), logs.join(" | "));

const disabled = await call("set-autostart", { enabled: false });
check("the host turns autostart off", disabled.ok === true && disabled.autostart.enabled === false, JSON.stringify(disabled));
check("the host deletes the entry", existsSync(autostartPath()) === false, autostartPath());

// The relaunch helper appends --no-open to its own relaunch, so a host running
// from a panel restart has that flag in its command line. Enabling autostart in
// that session must still open the page at login: the flag was ours, not the
// user's choice, and the panel's default is "open".
process.argv.push("--no-open");
const afterRestartFlag = await call("set-autostart", { enabled: true });
process.argv.pop();
check("a helper-injected --no-open keeps the login page", afterRestartFlag.ok === true && afterRestartFlag.autostart.openBrowser === true, JSON.stringify(afterRestartFlag.autostart));
check("no --no-open is written for that default", typeof afterRestartFlag.autostart.command === "string" && afterRestartFlag.autostart.command.includes("--no-open") === false, afterRestartFlag.autostart.command);
await call("set-autostart", { enabled: false });

// --- postponing an armed restart ---------------------------------------------
const postponeEmpty = await call("postpone-restart", {});
check("postpone refuses when nothing is scheduled", postponeEmpty.ok === false && postponeEmpty.error.code === "nothing-scheduled", JSON.stringify(postponeEmpty));
const postponeBad = await call("postpone-restart", { delayMs: -5 });
check("postpone rejects a non-positive delay", postponeBad.ok === false && postponeBad.error.code === "invalid-delay", JSON.stringify(postponeBad));
const armedOnce = await call("schedule-restart", { delayMs: 60000 });
check("a restart can be armed for the postpone test", armedOnce.ok === true, JSON.stringify(armedOnce));
const armedStatus = await call("status", {});
check("an armed restart carries the schedule trigger", armedStatus.status.scheduledRestart !== null && armedStatus.status.scheduledRestart.trigger === "schedule", JSON.stringify(armedStatus.status.scheduledRestart));
const pushedOnce = await call("postpone-restart", {});
check("postpone defaults to ten minutes", pushedOnce.ok === true && Date.parse(pushedOnce.dueAt) - Date.parse(armedOnce.dueAt) === 600000, JSON.stringify(pushedOnce));
const pushedTwice = await call("postpone-restart", { delayMs: 60000 });
check("postpone accepts an explicit delay", pushedTwice.ok === true && Date.parse(pushedTwice.dueAt) - Date.parse(pushedOnce.dueAt) === 60000, JSON.stringify(pushedTwice));
await call("cancel-schedule", {});
await call("set-schedule", { schedule: { mode: "daily", at: "03:00" } });
const planBefore = await call("get-schedule", {});
const pushedPlan = await call("postpone-restart", { delayMs: 60000 });
check("postpone shifts the recurring occurrence", pushedPlan.ok === true && Date.parse(pushedPlan.nextAt) - Date.parse(planBefore.nextAt) === 60000, JSON.stringify(pushedPlan));
const planAfter = await call("get-schedule", {});
check("postpone leaves the stored spec alone", planAfter.schedule.at === "03:00" && planAfter.nextAt === pushedPlan.nextAt, JSON.stringify(planAfter));
await call("set-schedule", { schedule: null });

// --- the settings page ------------------------------------------------------
const code = readFileSync(join(here, "..", "lib", "client.js"), "utf8");

let entry = null;
const styleTags = [];
let petRootNode = null;
// dsh-claude-style paints the page through packaged CSS and marks the body
// with this attribute instead of publishing an accent custom property.
const skinAttrs = new Set();
const documentStub = {
	documentElement: { lang: "zh-CN" },
	body: {
		hasAttribute(name) { return skinAttrs.has(name); },
		setAttribute(name) { skinAttrs.add(name); },
		removeAttribute(name) { skinAttrs.delete(name); }
	},
	querySelector(selector) {
		if (selector === ".dsh-pet-root") return petRootNode;
		return styleTags.find((tag) => "style[data-plugin-css=" + JSON.stringify(tag.dataset.pluginCss) + "]" === selector) || null;
	},
	createElement() {
		return { dataset: {}, textContent: "" };
	},
	head: { appendChild(tag) { styleTags.push(tag); } },
	addEventListener() {},
	removeEventListener() {}
};
let copiedText = "";
const windowListeners = new Map();
const windowStub = {
	__ModuleLoader__: { load(registered) { entry = registered; } },
	addEventListener(type, listener) {
		if (!windowListeners.has(type)) windowListeners.set(type, new Set());
		windowListeners.get(type).add(listener);
	},
	removeEventListener(type, listener) {
		const set = windowListeners.get(type);
		if (set) set.delete(listener);
	},
	innerWidth: 1440,
	innerHeight: 900,
	navigator: {
		clipboard: {
			writeText(text) {
				copiedText = text;
				return Promise.resolve();
			}
		}
	}
};

/** A working localStorage so a preference survives the re-render. */
const store = new Map();
globalThis.localStorage = {
	getItem(key) {
		return store.has(key) ? store.get(key) : null;
	},
	setItem(key, value) {
		store.set(key, String(value));
	},
	removeItem(key) {
		store.delete(key);
	}
};

/** Each component keeps its own hook slots; two surfaces share one file. */
const hookStores = new Map();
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
		return [current.value, function setValue(next) { current.value = next; }];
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

const diagnosticsText = "dsh-service-panel diagnostics\nplugin: 0.5.5\nharness: 0.3.0\nmemory: rss=1 heapUsed=2 heapTotal=3\n";
const rpcCalls = [];
const petRegistrations = [];
const petBroadcasts = [];
const petClears = [];
let petMenuRouteOk = true;
let petBroadcastResult = { ok: true };
let statusActivity = null;
let statusHistory = null;
let selfUpdateError = null;
const fetchStub = async function (url, init) {
	// The pet's state and broadcast routes are plain HTTP, not RPC.
	if (url === "/dsh-pet-7340/state") {
		return { ok: true, json: async () => ({ counter: 1, sections: {}, pets: { "pet-a": {}, "pet-b": {} } }) };
	}
	if (url === "/dsh-pet-7340/config") {
		return { ok: true, json: async () => ({ main: { pets: [{ id: "pet-c", display: "web" }] } }) };
	}
	if (typeof url === "string" && url.indexOf("/dsh-pet-7340/broadcast") === 0) {
		petBroadcasts.push({ url: url, body: JSON.parse(init.body) });
		return { ok: true, json: async () => petBroadcastResult };
	}
	if (typeof url === "string" && url.indexOf("/dsh-pet-7340/menu/item") === 0 && init && init.method === "DELETE") {
		petClears.push(url);
		return { ok: true, json: async () => ({ ok: true, removed: 4 }) };
	}
	const body = JSON.parse(init.body);
	// The pet menu registration is a plain POST, not an RPC.
	if (body && body.owner === "dsh-service-panel" && Array.isArray(body.labels)) {
		petRegistrations.push(body.labels);
		if (!petMenuRouteOk) return { ok: false, json: async () => ({ ok: false }) };
		return { ok: true, json: async () => ({ ok: true }) };
	}
	rpcCalls.push({ method: body.method, payload: body.payload });
	let result;
	if (body.method === "set-autostart") {
		const openBrowser = body.payload.openBrowser !== false;
		result = {
			ok: true,
			action: "set-autostart",
			autostart: { supported: true, format: "cmd", enabled: body.payload.enabled === true, openBrowser: openBrowser, path: "C:/Startup/dsh-service-panel.cmd", command: openBrowser ? '"node" "dsh" "web"' : '"node" "dsh" "web" "--no-open"' }
		};
	} else if (body.method === "check-plugin-update") {
		result = {
			ok: true,
			update: {
				installed: "0.5.5",
				latest: "0.6.0",
				updateAvailable: true,
				distTag: "latest",
				package: "dsh-service-panel",
				checkedAt: "2026-12-03T06:00:00.000Z"
			}
		};
	} else if (body.method === "plugin-self-update") {
		if (selfUpdateError !== null) {
			result = { ok: false, error: { code: "install-failed", message: selfUpdateError, details: {} } };
		} else {
			result = {
				ok: true,
				action: {
					name: "dsh-service-panel",
					previous: "0.5.5",
					installed: "0.6.0",
					status: "ok",
					restartRequired: true,
					log: ""
				}
			};
		}
	} else if (body.method === "restart") {
		result = { ok: true, action: "restart" };
	} else if (body.method === "check-update") {
		result = {
			ok: true,
			update: {
				installed: "0.3.0",
				latest: "0.4.0",
				updateAvailable: true,
				distTag: "latest",
				package: "@deepseek-ai/dsh",
				checkedAt: "2026-12-03T06:00:00.000Z"
			}
		};
	} else if (body.method === "diagnostics") {
		result = { ok: true, text: diagnosticsText, filename: "dsh-service-panel-diagnostics.txt" };
	} else if (body.method === "open-logs") {
		result = { ok: true, action: "open-logs", path: "C:/Users/test/.dsh/logs" };
	} else {
		result = {
			ok: true,
			status: {
				pid: 4242,
				port: 18082,
				origin: "http://127.0.0.1:18082",
				version: "0.3.0",
				pluginVersion: "0.5.5",
				logsPath: "C:/Users/test/.dsh/logs",
				node: "26.13.1",
				uptimeSec: 60,
				platform: "win32",
				cwd: "C:/work",
				profile: "web",
				argv: [],
				pending: null,
				activity: statusActivity,
				history: statusHistory,
				autostart: { supported: true, format: "cmd", enabled: false, openBrowser: true, path: "C:/Startup/dsh-service-panel.cmd", command: null }
			}
		};
	}
	return { ok: true, json: async () => ({ type: "server-response", rpcId: body.rpcId, result }) };
};

new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid" }, fetchStub);
const api = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});

let Panel = null;
let Settings = null;
// dsh-better-sidebar stub: capture the tab descriptor the panel registers and
// the disposer cordis would call on fiber disposal.
let sidebarDescriptor = null;
let sidebarDispose = null;
let sidebarDisposed = false;
const betterSidebarStub = {
	registerTab(descriptor) {
		sidebarDescriptor = descriptor;
		sidebarDispose = () => { sidebarDisposed = true; };
		return sidebarDispose;
	}
};
api.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") Settings = component;
			else Panel = component;
			return () => {};
		}
	},
	inject(names, callback) {
		if (Array.isArray(names) && names.includes("betterSidebar")) return callback({ betterSidebar: betterSidebarStub });
		return undefined;
	}
});
check("both surfaces are registered", typeof Panel === "function" && typeof Settings === "function", typeof Panel + "/" + typeof Settings);

function render(component) {
	for (const cleanup of effectCleanups) cleanup();
	effectCleanups = [];
	if (!hookStores.has(component)) hookStores.set(component, []);
	hooks = hookStores.get(component);
	hookIndex = 0;
	return component();
}
/**
 * Render one component out of a tree: the settings page mounts the log viewer
 * as a child element, and the walker never invokes child components, so the
 * viewer is driven the way the renderer would drive it, with its own slots.
 */
function renderComponent(component, props) {
	for (const cleanup of effectCleanups) cleanup();
	effectCleanups = [];
	if (!hookStores.has(component)) hookStores.set(component, []);
	hooks = hookStores.get(component);
	hookIndex = 0;
	return component(props);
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
function findAll(node, predicate) {
	const found = [];
	walk(node, (item) => {
		if (item && item.props && predicate(item)) found.push(item);
	});
	return found;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const byClass = (node, className) => findAll(node, (item) => typeof item.props.className === "string" && item.props.className.split(/\s+/).includes(className));
const byRole = (node, role) => findAll(node, (item) => item.props && item.props["data-role"] === role)[0] || null;
const buttonWithText = (node, text) => findAll(node, (item) => item.type === "button" && textOf(item) === text)[0] || null;
/** Icon chips only: the pet menu items reuse the chip look after the icon row. */
const glyphChips = (node) => byClass(node, "dsc-chip").filter((chip) => String(chip.props.className).split(/\s+/).indexOf("dsc-pet-item") === -1);

render(Settings);
await settle();
let settings = render(Settings);

check("the settings page renders its title", textOf(settings).includes("服务控制"), textOf(settings));
check("the settings page explains itself", textOf(settings).includes("这些偏好只保存在当前浏览器"), textOf(settings));
check("the settings page has ten rows", byClass(settings, "dsc-set-row").length === 10, byClass(settings, "dsc-set-row").length);
check("the browser choice is hidden while autostart is off", byRole(settings, "autostart-browser") === null, byRole(settings, "autostart-browser") && byRole(settings, "autostart-browser").props.className);
check("autostart is named", textOf(settings).includes("登录时自动启动"), textOf(settings));
check("the autostart description names the platform's file", textOf(settings).includes("dsh-service-panel.cmd"), textOf(settings));
check("the countdown is named", textOf(settings).includes("重启页面倒计时"), textOf(settings));
check("the icon choice is named", textOf(settings).includes("图标样式"), textOf(settings));
check("diagnostics is named", textOf(settings).includes("诊断信息"), textOf(settings));
check("the log folder is named", textOf(settings).includes("日志目录"), textOf(settings));
check("the log folder shows its path", textOf(settings).includes("C:/Users/test/.dsh/logs"), textOf(settings));

// The runtime facts card is a footnote, so it sits below every preference row.
const settingsKids = settings.children.filter((child) => child !== null && child !== undefined);
const lastKid = settingsKids[settingsKids.length - 1];
check("the runtime card comes last", lastKid !== undefined && lastKid.props.className === "dsc-set-info", lastKid && lastKid.props.className);
const firstRow = settingsKids.findIndex((child) => typeof child.props.className === "string" && child.props.className.split(/\s+/).includes("dsc-set-row"));
check("the preference rows come first", firstRow > 0 && settingsKids[firstRow].props.className === "dsc-set-row", firstRow);
const cardIndex = settingsKids.indexOf(lastKid);
check("no preference row follows the runtime card", settingsKids.slice(cardIndex + 1).every((child) => !String(child.props.className || "").includes("dsc-set-row")), settingsKids.length);

// The version block reads the same status call the autostart row uses.
const facts = byClass(settings, "dsc-fact");
check("the build block lists runtime facts", facts.length === 6, facts.length);
const factText = facts.map(textOf).join(" | ");
check("the build block names the version", factText.includes("版本") && factText.includes("0.3.0"), factText);
check("the build block names node", factText.includes("Node") && factText.includes("v26.13.1"), factText);
check("the build block names the port", factText.includes("端口") && factText.includes("18082"), factText);
check("the build block names the pid", factText.includes("4242"), factText);
check("the build block names uptime", factText.includes("已运行") && factText.includes("1 分"), factText);
check("the build block names the profile", factText.includes("配置") && factText.includes("web"), factText);

// The header carries the two external links and this plugin's own version.
const starBar = byClass(settings, "dsc-star-bar")[0];
check("the header offers a star link", starBar !== undefined, starBar && starBar.props.className);
const starLinks = byClass(settings, "dsc-star-link");
check("two external links are offered", starLinks.length === 2, starLinks.length);
check("the star link points at the repo", starLinks[0] !== undefined && starLinks[0].props.href === "https://github.com/nirvana9797/dsh-service-panel", starLinks[0] && starLinks[0].props.href);
check("the issue link points at the issue form", starLinks[1] !== undefined && starLinks[1].props.href === "https://github.com/nirvana9797/dsh-service-panel/issues/new", starLinks[1] && starLinks[1].props.href);
check("the links open in a new tab", starLinks.every((link) => link.props.target === "_blank" && link.props.rel === "noreferrer noopener"), starLinks.map((link) => link.props.target).join(","));
// The version lives in the header and is on screen before any check runs.
const versionPill = byClass(settings, "dsc-ver-pill")[0];
check("the header carries the plugin version as a pill", versionPill !== undefined && textOf(versionPill).includes("v0.5.5"), versionPill && textOf(versionPill));
check("the pill starts in the idle state", versionPill.props["data-state"] === "idle", versionPill.props["data-state"]);
check("the pill is the check, not a second button", byClass(settings, "dsc-plugin-check").length === 0 && textOf(starBar).includes("v0.5.5"), textOf(starBar));
check("no separate plugin row survives", textOf(settings).includes("插件更新") === false, textOf(settings));

versionPill.props.onClick();
await settle();
settings = render(Settings);
check("the pill asks the host", rpcCalls.some((item) => item.method === "check-plugin-update"), JSON.stringify(rpcCalls.map((item) => item.method)));
const checkedPill = byClass(settings, "dsc-ver-pill")[0];
check("an available update takes over the pill", textOf(checkedPill) === "v0.5.5 → v0.6.0", textOf(checkedPill));
check("an available update is flagged on the pill", checkedPill.props["data-state"] === "update", checkedPill.props["data-state"]);
check("a newer plugin build is announced", textOf(settings).includes("插件有新版本 0.5.5 → 0.6.0"), textOf(settings));

// The update pill confirms, installs the panel itself, then offers a restart.
checkedPill.props.onClick();
settings = render(Settings);
const confirmPill = byClass(settings, "dsc-ver-pill")[0];
check("a click on an available update asks for confirmation", textOf(confirmPill) === "确认更新到 v0.6.0", textOf(confirmPill));
check("the confirmation explains the next click", textOf(settings).includes("再点一次版本胶囊确认安装 0.5.5 → 0.6.0"), textOf(settings));
check("the confirmation can be cancelled", buttonWithText(settings, "取消") !== null, textOf(settings));

selfUpdateError = "boom";
confirmPill.props.onClick();
await settle();
settings = render(Settings);
check("a failed self-update is reported", textOf(settings).includes("更新插件失败：boom"), textOf(settings));
check("a failed self-update leaves the update pill ready to retry", byClass(settings, "dsc-ver-pill")[0].props["data-state"] === "update", byClass(settings, "dsc-ver-pill")[0].props["data-state"]);
selfUpdateError = null;
byClass(settings, "dsc-ver-pill")[0].props.onClick();
await settle();
settings = render(Settings);
const installedPill = byClass(settings, "dsc-ver-pill")[0];
check("the confirmed click asks the host to self-update", rpcCalls.some((item) => item.method === "plugin-self-update" && item.payload.confirm === true), JSON.stringify(rpcCalls.map((item) => item.method)));
check("an installed update turns the pill into a restart", textOf(installedPill) === "重启更新 v0.6.0" && installedPill.props["data-state"] === "installed", textOf(installedPill) + " / " + installedPill.props["data-state"]);
check("the installed version is announced with a restart hint", textOf(settings).includes("插件 0.6.0 已安装，重启 DSH 后生效"), textOf(settings));
const restartButton = buttonWithText(settings, "立即重启");
check("the installed note offers a restart button", restartButton !== null, textOf(settings));
restartButton.props.onClick();
await settle();
settings = render(Settings);
const restartingPill = byClass(settings, "dsc-ver-pill")[0];
check("the restart button restarts the host", rpcCalls.some((item) => item.method === "restart" && item.payload.returnTo === null), JSON.stringify(rpcCalls.slice(-3)));
check("the pill shows the restart in progress", textOf(restartingPill) === "重启中…" && restartingPill.props["data-busy"] === "true" && restartingPill.props.disabled === true, textOf(restartingPill) + " / " + restartingPill.props["data-busy"] + " / " + restartingPill.props.disabled);
// Later sections assert which host calls have happened; start them from a clean log.
rpcCalls.length = 0;

const checkButton = byClass(byClass(settings, "dsc-set-info")[0], "dsc-btn-inline")[0];
check("the build block offers an update check", checkButton !== undefined && textOf(checkButton) === "检查更新", checkButton && textOf(checkButton));
checkButton.props.onClick();
await settle();
settings = render(Settings);
check("the update check asks the host", rpcCalls.some((item) => item.method === "check-update"), JSON.stringify(rpcCalls.map((item) => item.method)));
check("a newer build is announced", textOf(settings).includes("发现新版本 0.3.0 → 0.4.0"), textOf(settings));
// Both announcements are accented: the plugin's own row and the harness card.
check("both newer builds are highlighted", byClass(settings, "dsc-accent").length === 2, byClass(settings, "dsc-accent").length);

const toggle = byClass(settings, "dsc-toggle")[0];
check("autostart is a toggle", toggle !== undefined && toggle.type === "button", toggle && toggle.type);
check("autostart starts off", toggle !== undefined && textOf(toggle) === "已关闭", toggle && textOf(toggle));
check("the toggle reflects the state", toggle !== undefined && toggle.props["data-on"] === "false", toggle && toggle.props["data-on"]);

toggle.props.onClick();
await settle();
settings = render(Settings);
const onToggle = byClass(settings, "dsc-toggle")[0];
check("the toggle asks the host", rpcCalls.some((item) => item.method === "set-autostart" && item.payload.enabled === true), JSON.stringify(rpcCalls.map((item) => item.method)));
check("the toggle turns on", onToggle !== undefined && textOf(onToggle) === "已开启", onToggle && textOf(onToggle));
check("the toggle is painted on", onToggle !== undefined && onToggle.props["data-on"] === "true", onToggle && onToggle.props["data-on"]);

const browserRow = byClass(settings, "dsc-set-subrow")[0];
check("the browser choice appears once autostart is on", browserRow !== undefined, browserRow && browserRow.props.className);
check("the browser choice is named", textOf(settings).includes("启动时打开浏览器"), textOf(settings));
const browserToggle = byClass(settings, "dsc-toggle")[1];
check("the browser opens by default", browserToggle !== undefined && textOf(browserToggle) === "已开启", browserToggle && textOf(browserToggle));
browserToggle.props.onClick();
await settle();
settings = render(Settings);
const closedBrowser = byClass(settings, "dsc-toggle")[1];
check("the browser toggle asks the host", rpcCalls.some((item) => item.method === "set-autostart" && item.payload.enabled === true && item.payload.openBrowser === false), JSON.stringify(rpcCalls.map((item) => item.payload)));
check("the browser choice turns off", closedBrowser !== undefined && textOf(closedBrowser) === "已关闭", closedBrowser && textOf(closedBrowser));

const number = byClass(settings, "dsc-num")[0];
check("the countdown is a number input", number !== undefined && number.type === "input" && number.props.type === "number", number && number.type);
check("the countdown starts at five seconds", number !== undefined && number.props.value === "5", number && number.props.value);
check("the countdown is bounded", number !== undefined && number.props.min === 1 && number.props.max === 30, number && number.props.min + "-" + number.props.max);

number.props.onChange({ target: { value: "99" } });
settings = render(Settings);
check("an oversized countdown is clamped", byClass(settings, "dsc-num")[0].props.value === "30", byClass(settings, "dsc-num")[0].props.value);
check("the clamped countdown is stored", store.get("dsh-service-panel/prefs").includes('"closeSeconds":30'), store.get("dsh-service-panel/prefs"));

byClass(settings, "dsc-num")[0].props.onChange({ target: { value: "abc" } });
settings = render(Settings);
check("a non-numeric countdown falls back", byClass(settings, "dsc-num")[0].props.value === "5", byClass(settings, "dsc-num")[0].props.value);

const chips = glyphChips(settings);
check("every glyph is offered", chips.length === 3, chips.length);
check("the glyph chips are labelled", chips.map(textOf).join(",") === "电源,重启,停止", chips.map(textOf).join(","));
check("the current glyph is marked", chips[0].props["data-active"] === "true", chips[0].props["data-active"]);

chips[1].props.onClick();
settings = render(Settings);
check("picking a glyph marks it", glyphChips(settings)[1].props["data-active"] === "true", glyphChips(settings)[1].props["data-active"]);
check("only one glyph is marked", glyphChips(settings).filter((chip) => chip.props["data-active"] === "true").length === 1, "marks");

// The collapsed panel reads the same preference, so the corner icon changes.
render(Panel);
await settle();
const collapsed = render(Panel);
const iconButton = byClass(collapsed, "dsc-icon")[0];
check("the panel is collapsed", iconButton !== undefined, collapsed && collapsed.type);
// The glyph is a component, so it is invoked the way the renderer would.
const glyph = iconButton.children[0];
const drawn = typeof glyph === "function" ? glyph() : glyph.type();
let paths = [];
walk(drawn, (item) => {
	if (item && item.type === "path" && item.props && typeof item.props.d === "string") paths.push(item.props.d);
});
check("the corner icon follows the preference", paths.some((d) => d.includes("M3.5 12")), JSON.stringify(paths));

// Custom icon: an uploaded image replaces the built-in glyph in both surfaces.
const firstFileInput = byClass(settings, "dsc-icon-file")[0];
check("the icon picker accepts images", firstFileInput !== undefined && firstFileInput.props.accept === "image/png,image/webp,image/jpeg", firstFileInput && firstFileInput.props.accept);
check("the upload control is offered", textOf(byClass(settings, "dsc-icon-upload")[0]) === "上传图标", textOf(settings));
check("no custom preview exists before upload", byClass(settings, "dsc-icon-preview").length === 0, byClass(settings, "dsc-icon-preview").length);
const iconDataUrl = "data:image/png;base64,AAAA";
globalThis.FileReader = class {
	readAsDataURL(file) {
		this.result = file.dataUrl;
		this.onload();
	}
};
firstFileInput.props.onChange({ target: { files: [{ type: "image/png", size: 4, dataUrl: iconDataUrl }], value: "C:\\icon.png" } });
settings = render(Settings);
check("the uploaded icon is selected", store.get("dsh-service-panel/prefs").includes('"icon":"custom"'), store.get("dsh-service-panel/prefs"));
check("the custom chip appears", glyphChips(settings).length === 4 && textOf(glyphChips(settings)[3]) === "自定义", glyphChips(settings).map(textOf).join(","));
check("the custom chip is active", byClass(settings, "dsc-chip-custom")[0].props["data-active"] === "true", byClass(settings, "dsc-chip-custom")[0].props["data-active"]);
check("the preview shows the upload", byClass(settings, "dsc-icon-preview")[0].props.src === iconDataUrl, byClass(settings, "dsc-icon-preview")[0].props.src);
check("the upload control switches to replace", textOf(byClass(settings, "dsc-icon-upload")[0]) === "更换图标", textOf(settings));

byClass(settings, "dsc-icon-file")[0].props.onChange({ target: { files: [{ type: "image/gif", size: 4, dataUrl: "data:image/gif;base64,AAAA" }], value: "x" } });
settings = render(Settings);
check("unsupported image types are explained", textOf(settings).includes("仅支持 PNG"), textOf(settings));
check("a rejected upload keeps the previous icon", store.get("dsh-service-panel/prefs").includes(iconDataUrl), store.get("dsh-service-panel/prefs"));

byClass(settings, "dsc-icon-file")[0].props.onChange({ target: { files: [{ type: "image/png", size: 524289, dataUrl: iconDataUrl }], value: "x" } });
settings = render(Settings);
check("oversized images are explained", textOf(settings).includes("512 KB"), textOf(settings));

render(Panel);
await settle();
const customCollapsed = render(Panel);
const customIconButton = byClass(customCollapsed, "dsc-icon")[0];
check("the corner button marks the custom icon", customIconButton !== undefined && customIconButton.props["data-custom"] === "true", customIconButton && customIconButton.props["data-custom"]);
const customImage = byClass(customCollapsed, "dsc-icon-img")[0];
check("the corner button shows the uploaded image", customImage !== undefined && customImage.props.src === iconDataUrl, customImage && customImage.props.src);

byClass(settings, "dsc-icon-reset")[0].props.onClick();
settings = render(Settings);
check("reset removes the custom chip", glyphChips(settings).length === 3, glyphChips(settings).length);
check("reset restores the power glyph", glyphChips(settings)[0].props["data-active"] === "true", glyphChips(settings)[0].props["data-active"]);
check("reset is confirmed", textOf(settings).includes("已恢复默认图标"), textOf(settings));
check("reset clears the stored image", store.get("dsh-service-panel/prefs").includes('"customIcon":""'), store.get("dsh-service-panel/prefs"));

// --- the desktop pet menu setting ------------------------------------------
const petMenuToggle = byRole(settings, "pet-menu");
check("the desktop pet menu is offered", petMenuToggle !== undefined && textOf(petMenuToggle) === "已开启", petMenuToggle && textOf(petMenuToggle));
const petOnlyToggle = byRole(settings, "pet-only");
check("the pet-only choice is offered", petOnlyToggle !== undefined && textOf(petOnlyToggle) === "已关闭", petOnlyToggle && textOf(petOnlyToggle));
check("the pet menu explains its dependency", textOf(settings).includes("需要安装并启用 dsh-pet"), textOf(settings));

petMenuToggle.props.onClick();
settings = render(Settings);
check("the pet menu can be turned off", textOf(byRole(settings, "pet-menu")) === "已关闭", textOf(byRole(settings, "pet-menu")));
check("the pet-only choice disappears with the menu", byRole(settings, "pet-only") === null, byRole(settings, "pet-only") && byRole(settings, "pet-only").props.className);
check("the pet menu preference is stored", store.get("dsh-service-panel/prefs").includes('"petMenu":false'), store.get("dsh-service-panel/prefs"));
byRole(settings, "pet-menu").props.onClick();
settings = render(Settings);
check("the pet menu can be turned back on", textOf(byRole(settings, "pet-menu")) === "已开启", textOf(byRole(settings, "pet-menu")));

// The corner button keeps its fixed position even when dsh-pet's stage
// occupies the same corner; it only hides once the menu route is registered.
petRootNode = { getBoundingClientRect: () => ({ left: 1200, right: 1440, top: 720, bottom: 900, width: 240, height: 180 }) };
let petClicks = 0;
let petClickLabel = null;
const petApi = {
	menuEvents(owner) {
		if (owner !== "dsh-service-panel") return { ok: false, events: {} };
		const label = petClicks > 0 ? (petClickLabel === null ? "服务控制" : petClickLabel) : null;
		const events = label === null ? {} : { [label]: "pet-a" };
		petClicks = 0;
		petClickLabel = null;
		return { ok: true, events: events };
	},
	getState() {
		return { pets: {} };
	}
};
const petProps = { petCtx: { get: () => petApi } };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const anchoredView = renderComponent(Panel, petProps);
check("the corner button stays fixed when the pet stage is present", anchoredView !== null && (!anchoredView.props.style || anchoredView.props.style.right === undefined), anchoredView && anchoredView.props.style);
check("the corner button stays visible with the pet menu on", byClass(anchoredView, "dsc-icon").length === 1, byClass(anchoredView, "dsc-icon").length);

byRole(settings, "pet-only").props.onClick();
settings = render(Settings);
check("the pet-only choice can be turned on", textOf(byRole(settings, "pet-only")) === "已开启", textOf(byRole(settings, "pet-only")));
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const hiddenView = renderComponent(Panel, petProps);
check("the corner button hides when the pet menu is ready", hiddenView === null, hiddenView && hiddenView.type);

// The master switch is not a reset button: turning the pet menu off and on
// must keep "open from the pet only" instead of silently clearing it.
byRole(settings, "pet-menu").props.onClick();
settings = render(Settings);
check("the master switch can be turned off with pet-only on", byRole(settings, "pet-menu").props["data-on"] === "false", "off");
check("pet-only survives the master switch", JSON.parse(store.get("dsh-service-panel/prefs")).petOnly === true, store.get("dsh-service-panel/prefs"));
byRole(settings, "pet-menu").props.onClick();
settings = render(Settings);
check("pet-only is on again with the menu", textOf(byRole(settings, "pet-only")) === "已开启", textOf(byRole(settings, "pet-only")));
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const masterRoundTripView = renderComponent(Panel, petProps);
check("the button stays hidden after the master switch round trip", masterRoundTripView === null, masterRoundTripView && masterRoundTripView.type);

// A desktop-only pet has no web root at all: the registration answer, not
// the DOM, decides readiness.
petRootNode = null;
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const desktopOnlyView = renderComponent(Panel, petProps);
check("pet-only hides the button for a desktop pet too", desktopOnlyView === null, desktopOnlyView && desktopOnlyView.type);

petClicks = 1;
await new Promise((resolve) => setTimeout(resolve, 900));
const petOpenView = renderComponent(Panel, petProps);
check("the pet menu opens the panel", byClass(petOpenView, "dsc-card").length === 1, byClass(petOpenView, "dsc-card").length);

// Inline action rows pass a button as the value; the tooltip must not
// stringify the element into "[object Object]".
const actionRow = byClass(petOpenView, "dsc-row").find((r) => textOf(r).includes("查看日志"));
const actionValue = actionRow && byClass(actionRow, "dsc-value")[0];
check("action rows carry no stringified tooltip", actionValue !== undefined && actionValue.props.title === undefined, actionValue && actionValue.props.title);

// The pet client is on the page but the menu route fails: hiding the corner
// button then would leave no way into the panel, so the button must come back.
petMenuRouteOk = false;
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const failedMenuView = renderComponent(Panel, petProps);
check("a failed pet menu registration brings the corner button back", failedMenuView !== null && byClass(failedMenuView, "dsc-icon").length === 1, failedMenuView && failedMenuView.type);
petMenuRouteOk = true;
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);

// --- pet quick actions -------------------------------------------------------
// The menu registers independent items; a destructive one is only step one —
// it arms the panel's inline confirmation instead of running directly.
const lastLabels = petRegistrations[petRegistrations.length - 1];
check("the pet menu registers the quick actions", Array.isArray(lastLabels) && lastLabels.join("|") === "服务控制|重启服务|停止服务|检查更新", JSON.stringify(lastLabels));

// --- pet menu items are individually selectable -----------------------------
check("the pet menu lists its four items", ["panel", "restart", "stop", "update"].every((name) => byRole(settings, "pet-item-" + name) !== null), textOf(settings));
check("every item starts on", ["panel", "restart", "stop", "update"].every((name) => byRole(settings, "pet-item-" + name).props["data-active"] === "true"), "defaults");

byRole(settings, "pet-item-update").props.onClick();
settings = render(Settings);
check("an item can be turned off", byRole(settings, "pet-item-update").props["data-active"] === "false", byRole(settings, "pet-item-update").props["data-active"]);
check("the item choice is stored", store.get("dsh-service-panel/prefs").includes('"update":false'), store.get("dsh-service-panel/prefs"));
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
const withoutUpdate = petRegistrations[petRegistrations.length - 1];
check("the registration omits the item turned off", Array.isArray(withoutUpdate) && withoutUpdate.join("|") === "服务控制|重启服务|停止服务", JSON.stringify(withoutUpdate));

["panel", "restart", "stop"].forEach(function (name) {
	byRole(settings, "pet-item-" + name).props.onClick();
	settings = render(Settings);
});
check("every item can be turned off", ["panel", "restart", "stop", "update"].every((name) => byRole(settings, "pet-item-" + name).props["data-active"] === "false"), "all off");
check("an empty selection clears pet-only", JSON.parse(store.get("dsh-service-panel/prefs")).petOnly === false, store.get("dsh-service-panel/prefs"));
check("an empty selection is explained", textOf(settings).includes("四项都关闭时"), textOf(settings));
check("the pet-only row hides with no items", byRole(settings, "pet-only") === null, byRole(settings, "pet-only") && byRole(settings, "pet-only").props.className);
const postsBeforeEmpty = petRegistrations.length;
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
check("an empty selection registers nothing", petRegistrations.length === postsBeforeEmpty, petRegistrations.length - postsBeforeEmpty);
check("an empty selection unregisters the pet menu", petClears.length > 0 && petClears[petClears.length - 1].includes("owner=dsh-service-panel"), JSON.stringify(petClears));

// Restore the defaults so the quick-action checks below still have a menu.
["panel", "restart", "stop", "update"].forEach(function (name) {
	byRole(settings, "pet-item-" + name).props.onClick();
	settings = render(Settings);
});
check("the menu can be restored", byRole(settings, "pet-item-update").props["data-active"] === "true", "restored");
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);

petClicks = 1;
petClickLabel = "重启服务";
await new Promise((resolve) => setTimeout(resolve, 900));
const petRestartView = renderComponent(Panel, petProps);
check("the pet restart item arms the inline confirmation", textOf(petRestartView).includes("确认重启"), textOf(petRestartView));
check("the pet restart item never restarts directly", !rpcCalls.some((c) => c.method === "restart"), rpcCalls.map((c) => c.method).join(","));

petClicks = 1;
petClickLabel = "停止服务";
await new Promise((resolve) => setTimeout(resolve, 900));
const petStopView = renderComponent(Panel, petProps);
check("the pet stop item arms the stop confirmation", textOf(petStopView).includes("确认关闭"), textOf(petStopView));
check("the pet stop item never stops directly", !rpcCalls.some((c) => c.method === "stop"), rpcCalls.map((c) => c.method).join(","));

const checksBefore = rpcCalls.filter((c) => c.method === "check-update").length;
petClicks = 1;
petClickLabel = "检查更新";
await new Promise((resolve) => setTimeout(resolve, 900));
renderComponent(Panel, petProps);
check("the pet update item runs a fresh check", rpcCalls.filter((c) => c.method === "check-update").length > checksBefore, String(checksBefore));

// With work running the same item lands on the safety-gate view instead.
statusActivity = { active: true, items: [{ kind: "agent", id: "a1" }] };
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
petClicks = 1;
petClickLabel = "重启服务";
await new Promise((resolve) => setTimeout(resolve, 900));
const petBlockedView = renderComponent(Panel, petProps);
check("the guarded pet restart shows the safety gate", textOf(petBlockedView).includes("仍然重启"), textOf(petBlockedView));
statusActivity = null;

// --- the pet announces a fresh restart result --------------------------------
statusHistory = { lastRestart: { id: "say-1", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 8200, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("a fresh restart result is spoken", petBroadcasts.length === 1, JSON.stringify(petBroadcasts));
check("the bubble names the duration", petBroadcasts.length === 1 && petBroadcasts[0].body.text.includes("8.2"), JSON.stringify(petBroadcasts));
check("the bubble targets a real pet", petBroadcasts.length === 1 && /pet=pet-[ab]&surface=any$/.test(petBroadcasts[0].url), petBroadcasts[0] && petBroadcasts[0].url);
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
check("another tab does not repeat the bubble", petBroadcasts.length === 1, JSON.stringify(petBroadcasts));
statusHistory = { lastRestart: { id: "say-2", at: new Date().toISOString(), action: "restart", outcome: "failed", durationMs: null, trigger: "manual" }, failureStreak: 1, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("a failed restart is announced too", petBroadcasts.length === 2 && petBroadcasts[1].body.text.includes("重启没成功"), JSON.stringify(petBroadcasts));
statusHistory = { lastRestart: { id: "say-old", at: new Date(Date.now() - 600000).toISOString(), action: "restart", outcome: "relaunched", durationMs: 1000, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
check("an old result is not announced", petBroadcasts.length === 2, JSON.stringify(petBroadcasts));

// A rejected broadcast must not record the result as spoken; the next fresh
// result still retries and is only persisted when the host accepts it.
const beforeRejected = petBroadcasts.length;
const saidBefore = store.get("dsh-service-panel/pet-said");
petBroadcastResult = { ok: false, reason: "sleeping" };
statusHistory = { lastRestart: { id: "say-rejected", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 1000, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("a rejected broadcast is attempted", petBroadcasts.length === beforeRejected + 1, JSON.stringify(petBroadcasts));
check("a rejected broadcast is not marked spoken", store.get("dsh-service-panel/pet-said") === saidBefore, store.get("dsh-service-panel/pet-said"));
// A sleeping pet refuses for now, not forever: the next status poll must try
// again, and only an accepted bubble is recorded as spoken.
petBroadcastResult = { ok: true };
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
check("a sleeping pet is retried on the next poll", petBroadcasts.length === beforeRejected + 2, JSON.stringify(petBroadcasts));
check("the accepted bubble is recorded as spoken", store.get("dsh-service-panel/pet-said") === "say-rejected", store.get("dsh-service-panel/pet-said"));

// dsh-pet 0.4 answers a broadcast while the pet is locked with "lock-required"
// (or "lock-lost" when a lock id was sent): both mean "not now" and retry.
const beforeLocked = petBroadcasts.length;
petBroadcastResult = { ok: false, reason: "lock-required" };
statusHistory = { lastRestart: { id: "say-locked", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 1000, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("a busy-pet broadcast is attempted", petBroadcasts.length === beforeLocked + 1, JSON.stringify(petBroadcasts));
check("a busy-pet broadcast is not marked spoken", store.get("dsh-service-panel/pet-said") === "say-rejected", store.get("dsh-service-panel/pet-said"));
petBroadcastResult = { ok: true };
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
check("a busy pet is retried on the next poll", petBroadcasts.length === beforeLocked + 2, JSON.stringify(petBroadcasts));
check("the accepted busy-pet retry is recorded as spoken", store.get("dsh-service-panel/pet-said") === "say-locked", store.get("dsh-service-panel/pet-said"));

const beforeLockLost = petBroadcasts.length;
petBroadcastResult = { ok: false, reason: "lock-lost" };
statusHistory = { lastRestart: { id: "say-locklost", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 1000, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("a stale-lock broadcast is attempted", petBroadcasts.length === beforeLockLost + 1, JSON.stringify(petBroadcasts));
check("a stale-lock broadcast is not marked spoken", store.get("dsh-service-panel/pet-said") === "say-locked", store.get("dsh-service-panel/pet-said"));
petBroadcastResult = { ok: true };
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
check("a stale lock is retried on the next poll", petBroadcasts.length === beforeLockLost + 2, JSON.stringify(petBroadcasts));
check("the accepted stale-lock retry is recorded as spoken", store.get("dsh-service-panel/pet-said") === "say-locklost", store.get("dsh-service-panel/pet-said"));

// Without a last-clicked pet and with an empty page snapshot, the bubble
// falls back to the configured pet list.
store.delete("dsh-service-panel/pet-last");
const beforeConfig = petBroadcasts.length;
statusHistory = { lastRestart: { id: "say-config", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 1200, trigger: "manual" }, failureStreak: 0, diagnosis: null, entries: [] };
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
renderComponent(Panel, petProps);
await settle();
await settle();
check("the bubble falls back to the configured pet list", petBroadcasts.length === beforeConfig + 1 && /pet=pet-c&surface=any$/.test(petBroadcasts[petBroadcasts.length - 1].url), petBroadcasts[petBroadcasts.length - 1] && petBroadcasts[petBroadcasts.length - 1].url);
// A timer-armed restart is not a manual click: the last-restart line says so.
statusHistory = { lastRestart: { id: "say-sched", at: new Date().toISOString(), action: "restart", outcome: "relaunched", durationMs: 3000, trigger: "schedule" }, failureStreak: 0, diagnosis: null, entries: [] };
const schedPrefs = JSON.parse(store.get("dsh-service-panel/prefs"));
const schedPrevOnly = schedPrefs.petOnly;
schedPrefs.petOnly = false;
store.set("dsh-service-panel/prefs", JSON.stringify(schedPrefs));
hookStores.delete(Panel);
renderComponent(Panel, petProps);
await settle();
const schedCollapsed = renderComponent(Panel, petProps);
byClass(schedCollapsed, "dsc-icon")[0].props.onClick();
await settle();
const schedView = renderComponent(Panel, petProps);
check("the last-restart line names the schedule trigger", textOf(schedView).includes("定时"), textOf(schedView));
schedPrefs.petOnly = schedPrevOnly;
store.set("dsh-service-panel/prefs", JSON.stringify(schedPrefs));
statusHistory = null;

petRootNode = null;
petMenuRouteOk = false;
hookStores.delete(Panel);
renderComponent(Panel, {});
await settle();
const fallbackView = renderComponent(Panel, {});
check("the button returns when the pet host is unreachable", byClass(fallbackView, "dsc-icon").length === 1, byClass(fallbackView, "dsc-icon").length);
petMenuRouteOk = true;
// Later sections need the corner button back: lift pet-only again.
const fallbackPrefs = JSON.parse(store.get("dsh-service-panel/prefs"));
fallbackPrefs.petOnly = false;
store.set("dsh-service-panel/prefs", JSON.stringify(fallbackPrefs));

// A page whose boot manifest carries no dsh-pet row must not probe the pet
// route at all: the host answers unknown POST routes with 405, which would log
// a console error on every load. With the pet row present the probe still runs.
const registrationsBeforeNoPet = petRegistrations.length;
const clearsBeforeNoPet = petClears.length;
globalThis.__DSH_BOOT__ = { entries: [{ id: "dsh-service-panel", url: "plugins/??dsh-service-panel/client.js&rev=1" }] };
hookStores.delete(Panel);
renderComponent(Panel, {});
await settle();
renderComponent(Panel, {});
await settle();
check("a page without dsh-pet skips the pet menu probe", petRegistrations.length === registrationsBeforeNoPet, petRegistrations.length - registrationsBeforeNoPet);
check("a page without dsh-pet does not clear a pet menu", petClears.length === clearsBeforeNoPet, petClears.length - clearsBeforeNoPet);
globalThis.__DSH_BOOT__ = { entries: [{ id: "dsh-pet", url: "plugins/??dsh-pet/client.js&rev=1" }] };
hookStores.delete(Panel);
renderComponent(Panel, {});
await settle();
renderComponent(Panel, {});
await settle();
check("a page with dsh-pet still probes the pet menu", petRegistrations.length > registrationsBeforeNoPet, petRegistrations.length - registrationsBeforeNoPet);
delete globalThis.__DSH_BOOT__;
hookStores.delete(Panel);

// The embedded card fills its sidebar pane with width:100%; without
// border-box the horizontal padding would add 28px and overflow the pane.
const cssTag = styleTags.find((tag) => tag.dataset && tag.dataset.plugin === "dsh-service-panel");
check("the card css is border-box", cssTag !== undefined && cssTag.textContent.includes(".dsc-card{box-sizing:border-box;width:296px"), cssTag && cssTag.textContent.slice(0, 60));
check("the embedded root stays in flow", cssTag !== undefined && cssTag.textContent.includes(".dsc-root-embedded{position:static") && cssTag.textContent.includes("flex:1 1 auto;min-height:0;width:100%;overflow:hidden;display:flex;flex-direction:column"), cssTag && cssTag.textContent.slice(0, 60));
check("the embedded card scrolls inside its pane", cssTag !== undefined && cssTag.textContent.includes(".dsc-card[data-embedded='true']{width:100%;max-width:none;max-height:none;flex:1 1 auto;min-height:0;overflow:auto"), cssTag && cssTag.textContent.slice(0, 60));

// --- cross-tab preference sync ----------------------------------------------
// Another tab writes the same localStorage key; the storage event (which never
// fires in the writing tab) must update this tab's corner button without a reload.
const prefsKey = "dsh-service-panel/prefs";
const otherTabPrefs = JSON.parse(store.get(prefsKey));
otherTabPrefs.icon = "custom";
otherTabPrefs.customIcon = iconDataUrl;
store.set(prefsKey, JSON.stringify(otherTabPrefs));
for (const listener of Array.from(windowListeners.get("storage") || [])) listener({ key: prefsKey });
const syncedView = renderComponent(Panel, {});
const syncedImage = byClass(syncedView, "dsc-icon-img")[0];
check("a cross-tab icon change reaches the corner button", syncedImage !== undefined && syncedImage.props.src === iconDataUrl, syncedImage && syncedImage.props.src);
// An unrelated storage key must not trigger a re-read: the store now holds the
// power glyph again, but the button keeps the custom icon until the right key fires.
store.set(prefsKey, JSON.stringify(Object.assign({}, otherTabPrefs, { icon: "power", customIcon: "" })));
for (const listener of Array.from(windowListeners.get("storage") || [])) listener({ key: "someone-else/key" });
const unrelatedView = renderComponent(Panel, {});
check("an unrelated storage key is ignored", byClass(unrelatedView, "dsc-icon-img").length === 1, byClass(unrelatedView, "dsc-icon-img").length);
for (const listener of Array.from(windowListeners.get("storage") || [])) listener({ key: prefsKey });
const restoredView = renderComponent(Panel, {});
check("the right key restores the stored glyph", byClass(restoredView, "dsc-icon-img").length === 0, byClass(restoredView, "dsc-icon-img").length);
for (const cleanup of effectCleanups) cleanup();
effectCleanups = [];
check("the storage listener is removed on cleanup", (windowListeners.get("storage") || new Set()).size === 0, (windowListeners.get("storage") || new Set()).size);

// --- the better-sidebar tab --------------------------------------------------
check("the sidebar tab is registered", sidebarDescriptor !== null && sidebarDescriptor.id === "dsh-service-panel:service", sidebarDescriptor && sidebarDescriptor.id);
check("the sidebar tab is single-instance", sidebarDescriptor !== null && sidebarDescriptor.single === true, sidebarDescriptor && sidebarDescriptor.single);
check("the sidebar tab sits near the front of the guide", sidebarDescriptor !== null && sidebarDescriptor.order === 12, sidebarDescriptor && sidebarDescriptor.order);
check("the sidebar tab title follows the language", typeof sidebarDescriptor.title === "function" && sidebarDescriptor.title() === "服务控制", sidebarDescriptor && sidebarDescriptor.title);
check("the sidebar tab describes itself", typeof sidebarDescriptor.description === "function" && sidebarDescriptor.description() === "重启 / 关闭服务，检查与安装更新", sidebarDescriptor && sidebarDescriptor.description);
const sidebarIcon = sidebarDescriptor.icon(16);
const sidebarIconTree = sidebarIcon.type(sidebarIcon.props);
check("the sidebar tab icon is a sized glyph", sidebarIconTree !== null && sidebarIconTree.type === "svg" && sidebarIconTree.props.width === 16, sidebarIconTree && sidebarIconTree.props);
const tabElement = sidebarDescriptor.component({ visible: true, ctx: {}, tab: { id: "t1" } });
// The stub keeps hook state per component: the embedded mount must start fresh,
// exactly as a second React root would, instead of inheriting the overlay's open=false.
hookStores.delete(tabElement.type);
renderComponent(tabElement.type, tabElement.props);
await settle();
const embeddedView = renderComponent(tabElement.type, tabElement.props);
const embeddedCard = byClass(embeddedView, "dsc-card")[0];
check("the embedded card marks itself", embeddedCard !== undefined && embeddedCard.props["data-embedded"] === "true", embeddedCard && embeddedCard.props);
check("the embedded card is not a modal dialog", embeddedCard !== undefined && embeddedCard.props.role === undefined && embeddedCard.props["aria-modal"] === undefined, embeddedCard && embeddedCard.props);
check("the embedded root loses the corner positioning", String(embeddedView.props.className).includes("dsc-root-embedded"), embeddedView.props.className);
check("the embedded card has no collapse control", byClass(embeddedView, "dsc-close").length === 0, byClass(embeddedView, "dsc-close").length);
check("the embedded card has no corner button", byClass(embeddedView, "dsc-icon").length === 0, byClass(embeddedView, "dsc-icon").length);
check("the embedded card shows the live status", textOf(embeddedView).includes("运行中"), textOf(embeddedView));
check("the embedded card offers the restart action", buttonWithText(embeddedView, "重启服务") !== null, textOf(embeddedView));
sidebarDispose();
check("the tab disposer is wired", sidebarDisposed === true, sidebarDisposed);
// Leave the overlay panel mounted collapsed again for the sections below.
hookStores.delete(tabElement.type);
render(Panel);
await settle();

// A host that refuses the write is reported instead of swallowed.
const failing = async function (url, init) {
	const body = JSON.parse(init.body);
	if (body.method === "set-autostart") {
		return { ok: true, json: async () => ({ type: "server-response", rpcId: body.rpcId, result: { ok: false, error: { code: "autostart-failed", message: "could not change autostart: denied" } } }) };
	}
	return fetchStub(url, init);
};
store.clear();
let second = null;
new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid-2" }, failing);
const api2 = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});
api2.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") second = component;
			return () => {};
		}
	}
});
render(second);
await settle();
let failingSettings = render(second);
byClass(failingSettings, "dsc-toggle")[0].props.onClick();
await settle();
failingSettings = render(second);
check("a refused write is explained", textOf(failingSettings).includes("无法修改开机自启动"), textOf(failingSettings));
check("the refusal names the cause", textOf(failingSettings).includes("denied"), textOf(failingSettings));
check("a refusal leaves the toggle off", textOf(byClass(failingSettings, "dsc-toggle")[0]) === "已关闭", textOf(byClass(failingSettings, "dsc-toggle")[0]));

// A status read that fails must not be rendered as "off": the switch says it
// does not know, and clicking it retries the read instead of flipping a guess.
let statusFailures = 0;
const broken = async function (url, init) {
	const body = JSON.parse(init.body);
	if (body.method === "status" && statusFailures < 2) {
		statusFailures += 1;
		throw new Error("host not ready");
	}
	return fetchStub(url, init);
};
store.clear();
let third = null;
new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid-3" }, broken);
const api3 = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});
api3.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") third = component;
			return () => {};
		}
	}
});
render(third);
await settle();
let brokenSettings = render(third);
const unknownToggle = byClass(brokenSettings, "dsc-toggle")[0];
check("an unread autostart state is not shown as off", textOf(unknownToggle) !== "已关闭", textOf(unknownToggle));
check("an unread state says it is unknown", textOf(unknownToggle).includes("状态未知"), textOf(unknownToggle));
check("an unread state is flagged", unknownToggle.props["data-known"] === "false", unknownToggle.props["data-known"]);
check("a failed read is explained", textOf(brokenSettings).includes("读取开机自启动状态失败"), textOf(brokenSettings));
check("the read is retried once", statusFailures === 2, statusFailures);
const beforeRetry = rpcCalls.filter((item) => item.method === "status").length;
unknownToggle.props.onClick();
await settle();
brokenSettings = render(third);
const retried = byClass(brokenSettings, "dsc-toggle")[0];
check("clicking an unknown state retries the read", rpcCalls.filter((item) => item.method === "status").length > beforeRetry, rpcCalls.filter((item) => item.method === "status").length);
check("a successful retry shows the real state", retried.props["data-known"] === "true" && textOf(retried) === "已关闭", textOf(retried));
check("a successful retry clears the error", !textOf(brokenSettings).includes("读取开机自启动状态失败"), textOf(brokenSettings));

// A host that answers with ok:false is not an exception: its own explanation
// must survive instead of being flattened to a bare "null".
let refusedStatus = 0;
const refused = async function (url, init) {
	const body = JSON.parse(init.body);
	if (body.method === "status" && refusedStatus < 2) {
		refusedStatus += 1;
		return {
			ok: true,
			json: async () => ({ type: "server-response", rpcId: body.rpcId, result: { ok: false, error: { code: "busy", message: "host is busy" } } })
		};
	}
	return fetchStub(url, init);
};
store.clear();
let fourth = null;
new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid-4" }, refused);
const api4 = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});
api4.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") fourth = component;
			return () => {};
		}
	}
});
render(fourth);
await settle();
const refusedSettings = render(fourth);
check("a refused status is retried once", refusedStatus === 2, refusedStatus);
check("a refused status keeps the host message", textOf(refusedSettings).includes("host is busy"), textOf(refusedSettings));
check("a refused status is explained", textOf(refusedSettings).includes("读取开机自启动状态失败"), textOf(refusedSettings));

// --- the corner button is a glyph, and it can follow a theme plugin --------
render(Settings);
await settle();
settings = render(Settings);
const accentChips = byClass(settings, "dsc-accent-chip");
check("the accent choice is offered", accentChips.length === 2, accentChips.length);
check("the accent chips are labelled", accentChips.map(textOf).join(",") === "跟随主题,跟随插件", accentChips.map(textOf).join(","));
check("the harness accent is the default", accentChips[0].props["data-active"] === "true", accentChips[0].props["data-active"]);

accentChips[1].props.onClick();
settings = render(Settings);
check("picking the plugin accent marks it", byClass(settings, "dsc-accent-chip")[1].props["data-active"] === "true", "marks");

// With the plugin accent chosen but nothing detected yet, the page says so
// instead of pretending the harness blue is the plugin colour.
const undetected = byClass(settings, "dsc-swatch");
check("an undetected accent is admitted", undetected.length === 1 && textOf(undetected[0]) === "未检测到", undetected.map(textOf).join(","));

// No skin on the page yet: the button keeps the harness accent.
// Rendering the settings page tore down the panel's listeners, so the panel is
// re-mounted here to pick the stored preference up again.
hookStores.delete(Panel);
render(Panel);
await settle();
let themed = render(Panel);
check("without a skin the accent is left to the theme", themed.props.style === undefined || themed.props.style["--dsc-accent"] === undefined, JSON.stringify(themed.props.style));

// dsh-claude-style is installed: its own orange wins.
skinAttrs.add("data-dsh-claude-style");
render(Panel);
await settle();
themed = render(Panel);
check("the claude skin hands over its accent", themed.props.style !== undefined && themed.props.style["--dsc-accent"] === "#d97757", JSON.stringify(themed.props.style));

// The settings page is painted by the same hook, so its chips and the on
// toggle turn orange too instead of staying harness blue.
hookStores.delete(Settings);
render(Settings);
await settle();
const themedSettings = render(Settings);
check("the settings page repaints with the theme accent", themedSettings.props.style !== undefined && themedSettings.props.style["--dsc-accent"] === "#d97757", JSON.stringify(themedSettings.props.style));
const resolved = byClass(themedSettings, "dsc-swatch");
check("the settings page shows the resolved accent", resolved.length === 1 && textOf(resolved[0]) === "#d97757", resolved.map(textOf).join(","));

// And the corner button itself carries no text label any more.
const plainIcon = byClass(themed, "dsc-icon")[0];
check("the corner button is glyph only", plainIcon !== undefined && textOf(plainIcon) === "", plainIcon && textOf(plainIcon));
check("the corner button carries only the glyph and its dot", plainIcon !== undefined && plainIcon.children.length === 2 && plainIcon.children[1].props.className === "dsc-badge", plainIcon && plainIcon.children.length);

// --- diagnostics copy -------------------------------------------------------
const copyButton = byClass(themedSettings, "dsc-btn-inline").filter((item) => textOf(item) === "复制诊断信息")[0];
check("diagnostics offers a copy button", copyButton !== undefined && copyButton.type === "button", copyButton && textOf(copyButton));
copiedText = "";
copyButton.props.onClick();
await settle();
const copiedSettings = render(Settings);
check("diagnostics asks the host", rpcCalls.some((item) => item.method === "diagnostics"), JSON.stringify(rpcCalls.map((item) => item.method)));
check("the report is written to the clipboard", copiedText === diagnosticsText, copiedText);
check("a successful copy is confirmed", textOf(copiedSettings).includes("已复制（" + diagnosticsText.length + " 字符）"), textOf(copiedSettings));

// --- opening the log folder -------------------------------------------------
const logsButton = byClass(themedSettings, "dsc-btn-inline").filter((item) => textOf(item) === "打开目录")[0];
check("the log folder offers an open button", logsButton !== undefined && logsButton.type === "button", logsButton && textOf(logsButton));
logsButton.props.onClick();
await settle();
const openedSettings = render(Settings);
check("opening the log folder asks the host", rpcCalls.some((item) => item.method === "open-logs"), JSON.stringify(rpcCalls.map((item) => item.method)));
check("a successful open is confirmed", textOf(openedSettings).includes("已打开日志目录"), textOf(openedSettings));

// --- host-owned preferences, rollback and the log viewer --------------------
// The rows above come from a status without prefs or rollback, which is what an
// older host reports; the page must still be usable there. This block uses a
// host that answers the newer endpoints and drives each control end to end.
const reply = (body, result) => ({ ok: true, json: async () => ({ type: "server-response", rpcId: body.rpcId, result }) });
const hostState = {
	prefs: { channel: "latest", pin: null },
	rollback: { available: true, version: "0.4.4", at: "2026-12-01T10:00:00.000Z", replaced: true },
	recurring: { schedule: null, nextAt: null, description: null, armed: false },
	failBundle: null,
	logs: [
		{ id: "harness:startup-1.log", source: "harness", name: "startup-1.log", kind: "startup", bytes: 2048, modifiedAt: "2026-12-07T09:00:00.000Z" },
		{ id: "restart:restart-2.log", source: "restart", name: "restart-2.log", kind: "restart", bytes: 300, modifiedAt: "2026-12-07T08:00:00.000Z" }
	],
	checks: [
		{ id: "node", status: "pass", detail: "26.13.1" },
		{ id: "node-binary", status: "pass", detail: "C:/Program Files/nodejs/node.exe" },
		{ id: "helper", status: "pass", detail: "C:/dsh/node_modules/dsh-service-panel/lib/relaunch-helper.mjs" },
		{ id: "state-dir", status: "pass", detail: "C:/Users/test/.dsh/state" },
		{ id: "logs-dir", status: "warn", detail: "C:/Users/test/.dsh/logs", count: 3 },
		{ id: "port", status: "pass", detail: "18082", origin: "http://127.0.0.1:18082" },
		{ id: "history", status: "pass", count: 2 },
		{ id: "prefs", status: "pass", detail: "C:/Users/test/.dsh/state/settings.json" },
		{ id: "disk", status: "pass", bytes: 5368709120 }
	],
	failSelfCheck: null,
	history: [
		{ id: "h2", at: "2026-12-07T09:00:00.000Z", action: "restart", trigger: "manual", ok: true, outcome: "relaunched", durationMs: 2000, port: 18082, version: "0.4.4", update: "0.4.4", fromVersion: "0.4.3", dueAt: "2026-12-07T09:00:00.000Z" },
		{ id: "h1", at: "2026-12-06T09:00:00.000Z", action: "restart", trigger: "watchdog", ok: true, outcome: "failed", errorCode: "relaunch-failed", durationMs: 4000, port: 18082, version: "0.4.3" }
	]
};
// The base stub records into rpcCalls; the calls answered here are recorded
// separately so the delegated status polls do not drown them out.
const hostCalls = [];
const hostFetch = async function (url, init) {
	const body = JSON.parse(init.body);
	hostCalls.push({ method: body.method, payload: body.payload });
	if (body.method === "set-prefs") {
		const patch = body.payload || {};
		if (patch.channel !== undefined) hostState.prefs.channel = patch.channel;
		if (patch.pin !== undefined) hostState.prefs.pin = patch.pin;
		return reply(body, { ok: true, action: "set-prefs", prefs: { channel: hostState.prefs.channel, pin: hostState.prefs.pin } });
	}
	if (body.method === "rollback") {
		return reply(body, { ok: true, action: "rollback", restart: { dueAt: "2026-12-07T09:00:05.000Z" } });
	}
	if (body.method === "list-logs") return reply(body, { ok: true, logs: hostState.logs });
	if (body.method === "self-check") {
		if (hostState.failSelfCheck !== null) return reply(body, { ok: false, error: { code: "unknown-method", message: hostState.failSelfCheck } });
		const summary = { pass: 0, warn: 0, fail: 0 };
		for (const item of hostState.checks) summary[item.status] += 1;
		return reply(body, { ok: true, action: "self-check", checkedAt: "2026-12-07T09:10:00.000Z", summary, checks: hostState.checks });
	}
	if (body.method === "list-history") {
		const outcome = body.payload && typeof body.payload.outcome === "string" ? body.payload.outcome : "all";
		const isOk = (item) => item.outcome === "relaunched" || item.outcome === "stopped";
		const entries = outcome === "all" ? hostState.history : hostState.history.filter((item) => (outcome === "ok" ? isOk(item) : item.outcome === outcome));
		const durations = entries.map((item) => item.durationMs).filter((value) => typeof value === "number");
		const averageMs = durations.length === 0 ? null : Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
		return reply(body, {
			ok: true,
			action: "list-history",
			total: entries.length,
			allTotal: hostState.history.length,
			offset: 0,
			limit: 50,
			hasMore: false,
			stats: {
				total: entries.length,
				ok: entries.filter(isOk).length,
				failed: entries.filter((item) => item.outcome === "failed").length,
				cancelled: 0,
				unknown: 0,
				pending: 0,
				averageMs,
				lastAt: entries.length === 0 ? null : entries[0].at
			},
			entries
		});
	}
	if (body.method === "get-schedule") {
		return reply(body, {
			ok: true,
			action: "get-schedule",
			schedule: hostState.recurring.schedule,
			nextAt: hostState.recurring.nextAt,
			description: hostState.recurring.description,
			armed: hostState.recurring.armed
		});
	}
	if (body.method === "set-schedule") {
		const wanted = body.payload ? body.payload.schedule : null;
		if (wanted === null || wanted === undefined) {
			hostState.recurring = { schedule: null, nextAt: null, description: null, armed: false };
			return reply(body, { ok: true, action: "set-schedule", schedule: null, nextAt: null, description: null, armed: false, message: "the recurring restart was cleared" });
		}
		const at = String(wanted.at === undefined ? "" : wanted.at);
		if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(at) || (wanted.mode !== "daily" && wanted.mode !== "weekly")) {
			return reply(body, { ok: false, error: { code: "invalid-schedule", message: "the schedule needs mode daily or weekly and a 24-hour HH:MM time" } });
		}
		const padded = at.length === 4 ? "0" + at : at;
		const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][wanted.weekday];
		const description = wanted.mode === "weekly" ? "every " + day + " at " + padded : "every day at " + padded;
		hostState.recurring = {
			schedule: { mode: wanted.mode, at: padded, weekday: wanted.mode === "weekly" ? wanted.weekday : null },
			nextAt: "2026-12-08T03:30:00.000Z",
			description: description,
			armed: true
		};
		return reply(body, { ok: true, action: "set-schedule", schedule: hostState.recurring.schedule, nextAt: hostState.recurring.nextAt, description: description, armed: true, message: "the harness will restart " + description });
	}
	if (body.method === "export-bundle") {
		if (hostState.failBundle !== null) return reply(body, { ok: false, error: { code: "bundle-failed", message: hostState.failBundle } });
		return reply(body, {
			ok: true,
			action: "export-bundle",
			path: "C:/Users/test/.dsh/state/bundles/dsh-service-panel-diagnostics-20261207-091000.zip",
			filename: "dsh-service-panel-diagnostics-20261207-091000.zip",
			bytes: 2048,
			entries: ["diagnostics.txt", "manifest.json"],
			data: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA=="
		});
	}
	if (body.method === "read-log") {
		const wanted = body.payload && body.payload.id ? body.payload.id : "restart:restart-2.log";
		const meta = hostState.logs.filter((item) => item.id === wanted)[0] || hostState.logs[1];
		return reply(body, { ok: true, log: { id: meta.id, source: meta.source, name: meta.name, kind: meta.kind, bytes: meta.bytes, shownBytes: meta.bytes, modifiedAt: meta.modifiedAt, truncated: false, text: "restarting harness\nspawned pid 4242" } });
	}
	const response = await fetchStub(url, init);
	if (body.method !== "status") return response;
	const json = await response.json();
	json.result.status.prefs = { channel: hostState.prefs.channel, pin: hostState.prefs.pin };
	json.result.status.rollback = hostState.rollback;
	json.result.status.recurring = hostState.recurring;
	return { ok: true, json: async () => json };
};

store.clear();
let hostSettings = null;
let hostPanel = null;
new Function("window", "document", "crypto", "fetch", code)(windowStub, documentStub, { randomUUID: () => "test-uuid-4" }, hostFetch);
const apiHost = entry.factory((name) => {
	if (name === "react") return react;
	throw new Error("unexpected require: " + name);
});
apiHost.apply({
	slots: {
		inject(name, factory) {
			factory();
		},
		register(options, component) {
			if (options.name === "settings.section") hostSettings = component;
			else hostPanel = component;
			return () => {};
		}
	}
});
render(hostSettings);
await settle();
let hostPage = render(hostSettings);

check("the host rows appear when the host reports them", byClass(hostPage, "dsc-set-row").length === 14, byClass(hostPage, "dsc-set-row").length);
check("the update channel is named", textOf(hostPage).includes("更新通道"), textOf(hostPage));
check("the pin row is named", textOf(hostPage).includes("锁定版本"), textOf(hostPage));

const channelNames = ["latest", "next", "alpha"];
const channelChips = byClass(hostPage, "dsc-chip").filter((chip) => channelNames.includes(textOf(chip)));
check("every channel is offered", channelChips.length === 3, channelChips.map(textOf).join(","));
check("the stored channel is marked", channelChips[0].props["data-active"] === "true", channelChips.map((chip) => chip.props["data-active"]).join(","));
check("only one channel is marked", channelChips.filter((chip) => chip.props["data-active"] === "true").length === 1, "marks");

channelChips[1].props.onClick();
await settle();
hostPage = render(hostSettings);
check("picking a channel asks the host", hostCalls.some((item) => item.method === "set-prefs" && item.payload.channel === "next"), JSON.stringify(hostCalls.filter((call) => call.method === "set-prefs")));
const pickedChips = byClass(hostPage, "dsc-chip").filter((chip) => channelNames.includes(textOf(chip)));
check("the picked channel is marked", pickedChips[1].props["data-active"] === "true", pickedChips.map((chip) => chip.props["data-active"]).join(","));
check("a saved preference is confirmed", textOf(hostPage).includes("已保存"), textOf(hostPage));

const pinInput = byClass(hostPage, "dsc-pin-input")[0];
check("the pin is a text input", pinInput !== undefined && pinInput.type === "input", pinInput && pinInput.type);
pinInput.props.onChange({ target: { value: "not-a-version" } });
hostPage = render(hostSettings);
// The recurring row reuses .dsc-pin for its time input, so the version pin is
// the one that carries the pin input.
const pinBoxOf = (page) => byClass(page, "dsc-pin").filter((item) => byClass(item, "dsc-pin-input").length > 0)[0];
const pinBox = pinBoxOf(hostPage);
check("the pin offers an apply button", pinBox !== undefined && buttonWithText(pinBox, "应用") !== null, pinBox && textOf(pinBox));
buttonWithText(pinBox, "应用").props.onClick();
await settle();
hostPage = render(hostSettings);
check("a malformed pin is refused", textOf(hostPage).includes("版本号格式不对"), textOf(hostPage));
check("a malformed pin is never sent", hostCalls.filter((item) => item.method === "set-prefs" && item.payload.pin !== undefined).length === 0, JSON.stringify(hostCalls.filter((call) => call.method === "set-prefs")));

byClass(hostPage, "dsc-pin-input")[0].props.onChange({ target: { value: "0.4.4" } });
hostPage = render(hostSettings);
buttonWithText(pinBoxOf(hostPage), "应用").props.onClick();
await settle();
hostPage = render(hostSettings);
check("applying a pin asks the host", hostCalls.some((item) => item.method === "set-prefs" && item.payload.pin === "0.4.4"), JSON.stringify(hostCalls.filter((call) => call.method === "set-prefs")));
check("the pinned version is shown", textOf(hostPage).includes("已锁定 0.4.4"), textOf(hostPage));

buttonWithText(pinBoxOf(hostPage), "清除").props.onClick();
await settle();
hostPage = render(hostSettings);
check("clearing a pin asks the host", hostCalls.some((item) => item.method === "set-prefs" && item.payload.pin === null), JSON.stringify(hostCalls.filter((call) => call.method === "set-prefs")));
check("a cleared pin is no longer shown", textOf(hostPage).includes("已锁定") === false, textOf(hostPage));

const rollbackButton = buttonWithText(hostPage, "回滚到 0.4.4");
check("a rollback is offered when the host reports one", rollbackButton !== null, textOf(hostPage));
rollbackButton.props.onClick();
hostPage = render(hostSettings);
const confirmRollback = buttonWithText(hostPage, "确认回滚到 0.4.4");
check("a rollback asks for a second click", confirmRollback !== null, textOf(hostPage));
check("the first click sends nothing", hostCalls.some((item) => item.method === "rollback") === false, JSON.stringify(hostCalls.map((call) => call.method)));
const broadcastMessages = [];
const nativeBroadcastChannel = globalThis.BroadcastChannel;
globalThis.BroadcastChannel = class {
	constructor(name) { this.name = name; }
	postMessage(message) { broadcastMessages.push({ channel: this.name, message: message }); }
	close() {}
};
confirmRollback.props.onClick();
await settle();
globalThis.BroadcastChannel = nativeBroadcastChannel;
hostPage = render(hostSettings);
const rollbackCall = hostCalls.filter((item) => item.method === "rollback").pop();
check("the confirmed rollback names the version", rollbackCall !== undefined && rollbackCall.payload.version === "0.4.4", rollbackCall && rollbackCall.payload);
check("a started rollback is reported", textOf(hostPage).includes("正在回滚到 0.4.4"), textOf(hostPage));
check("a started rollback broadcasts the restart", broadcastMessages.some((item) => item.channel === "dsh-service-panel/closing" && item.message.type === "closing" && item.message.action === "restart"), JSON.stringify(broadcastMessages));
const lockedRollback = buttonWithText(hostPage, "回滚到 0.4.4");
check("a started rollback locks the page controls", lockedRollback !== null && lockedRollback.props.disabled === true, lockedRollback && lockedRollback.props.disabled);

// The viewer is a child component; the walker does not invoke it, so it is
// rendered on its own once the row has mounted it.
const viewerRow = byClass(hostPage, "dsc-btn-inline").filter((item) => textOf(item) === "查看日志")[0];
check("the log row offers the viewer", viewerRow !== undefined, textOf(hostPage));
viewerRow.props.onClick();
hostPage = render(hostSettings);
const viewerElement = findAll(hostPage, (item) => typeof item.type === "function" && item.type.name === "LogViewer")[0];
check("the viewer is mounted by the row", viewerElement !== undefined, "LogViewer");
let viewer = renderComponent(viewerElement.type, viewerElement.props);
await settle();
viewer = renderComponent(viewerElement.type, viewerElement.props);
check("the viewer lists the log files", textOf(viewer).includes("startup-1.log") && textOf(viewer).includes("restart-2.log"), textOf(viewer));
check("the viewer asks the host for the list", hostCalls.some((item) => item.method === "list-logs"), JSON.stringify(hostCalls.map((call) => call.method)));
const logSources = byClass(viewer, "dsc-log-source").map((item) => textOf(item));
check("the viewer labels harness and restart logs", logSources.join(",") === "宿主,重启", logSources.join(","));

const logItem = byClass(viewer, "dsc-log-item").filter((item) => textOf(item).includes("restart-2.log"))[0];
check("each log is a button", logItem !== undefined && logItem.type === "button", logItem && logItem.type);
logItem.props.onClick();
await settle();
viewer = renderComponent(viewerElement.type, viewerElement.props);
check("opening a log asks the host", hostCalls.some((item) => item.method === "read-log" && item.payload.id === "restart:restart-2.log"), JSON.stringify(hostCalls.filter((call) => call.method === "read-log")));
check("the viewer shows the log text", textOf(viewer).includes("spawned pid 4242"), textOf(viewer));
check("the log text keeps its lines", byClass(viewer, "dsc-log-body")[0] !== undefined && byClass(viewer, "dsc-log-body")[0].type === "pre", "pre");

copiedText = "";
const copyLogButton = buttonWithText(viewer, "复制");
check("the viewer offers a copy button", copyLogButton !== null, textOf(viewer));
// The copy button acts on the log that is on screen; the render after it is
// what the real renderer would do, and this stub re-runs the list effect on
// every render, so the outcome is checked without forcing another pass.
copyLogButton.props.onClick();
await settle();
check("the shown log is copied verbatim", copiedText === "restarting harness\nspawned pid 4242", JSON.stringify(copiedText));

const backButton = buttonWithText(viewer, "返回列表");
check("the viewer can go back to the list", backButton !== null, textOf(viewer));
backButton.props.onClick();
await settle();
viewer = renderComponent(viewerElement.type, viewerElement.props);
check("going back shows the list again", byClass(viewer, "dsc-log-item").length === 2, byClass(viewer, "dsc-log-item").length);

// --- the self check ---------------------------------------------------------
const settingsCheckButton = findAll(hostPage, (item) => item.type === "button" && textOf(item) === "运行自检")[0];
check("the diagnostics row offers a self check", settingsCheckButton !== undefined, textOf(hostPage));
settingsCheckButton.props.onClick();
hostPage = render(hostSettings);
const checkElement = findAll(hostPage, (item) => typeof item.type === "function" && item.type.name === "SelfCheck")[0];
check("the self check is mounted by the row", checkElement !== undefined, "SelfCheck");
let report = renderComponent(checkElement.type, checkElement.props);
await settle();
report = renderComponent(checkElement.type, checkElement.props);
check("the self check asks the host", hostCalls.some((item) => item.method === "self-check"), JSON.stringify(hostCalls.map((call) => call.method)));
check("every probe is listed", byClass(report, "dsc-check").length === 9, byClass(report, "dsc-check").length);
check("a probe names itself", textOf(report).includes("Node 版本") && textOf(report).includes("监听端口") && textOf(report).includes("磁盘空间"), textOf(report));
check("a probe shows its value", textOf(report).includes("26.13.1") && textOf(report).includes("剩余 5 GB"), textOf(report));
check("a long path is shown by name", textOf(report).includes("relaunch-helper.mjs"), textOf(report));
check("a counted probe counts", textOf(report).includes("3 个文件") && textOf(report).includes("2 条记录"), textOf(report));
check("the summary counts a warning", textOf(report).includes("0 项异常、1 项注意"), textOf(report));
check("a healthy probe is labelled", byClass(report, "dsc-check-dot")[0].props["aria-label"] === "正常", JSON.stringify(byClass(report, "dsc-check-dot")[0].props));
check("a warning probe is labelled", byClass(report, "dsc-check-dot")[4].props["aria-label"] === "注意", JSON.stringify(byClass(report, "dsc-check-dot")[4].props));

hostState.checks[0] = { id: "node", status: "fail", detail: "18.0.0", error: "too-old", minimum: "20" };
const againButton = buttonWithText(report, "重新检查");
check("the report offers a re-check", againButton !== null, textOf(report));
againButton.props.onClick();
await settle();
report = renderComponent(checkElement.type, checkElement.props);
check("a re-check asks the host again", hostCalls.filter((item) => item.method === "self-check").length === 2, hostCalls.filter((item) => item.method === "self-check").length);
check("a failure is counted", textOf(report).includes("1 项异常、1 项注意"), textOf(report));
check("a failure explains itself", textOf(report).includes("低于要求的 v20"), textOf(report));

// A panel newer than its host must say so instead of showing an empty report.
hostState.failSelfCheck = "unknown method: self-check";
buttonWithText(report, "重新检查").props.onClick();
await settle();
report = renderComponent(checkElement.type, checkElement.props);
check("an unsupported probe is reported", textOf(report).includes("自检失败：unknown method: self-check"), textOf(report));
hostState.failSelfCheck = null;

// --- the panel: self check and history --------------------------------------
render(hostPanel);
await settle();
let panelView = render(hostPanel);
check("the panel starts as a corner button", byClass(panelView, "dsc-icon").length === 1, textOf(panelView));
byClass(panelView, "dsc-icon")[0].props.onClick();
panelView = render(hostPanel);
check("the open panel is a narrow card", panelView.children[0].props["data-wide"] === "false", panelView.children[0].props["data-wide"]);
const panelCheckButton = findAll(panelView, (item) => item.type === "button" && textOf(item) === "运行自检")[0];
check("the panel offers a self check", panelCheckButton !== undefined, textOf(panelView));
panelCheckButton.props.onClick();
panelView = render(hostPanel);
check("a wide card opens for the self check", panelView.children[0].props["data-wide"] === "true", panelView.children[0].props["data-wide"]);
check("the panel mounts the self check", findAll(panelView, (item) => typeof item.type === "function" && item.type.name === "SelfCheck").length === 1, "SelfCheck");

const panelHistoryButton = findAll(panelView, (item) => item.type === "button" && textOf(item) === "查看历史")[0];
check("the panel offers the history", panelHistoryButton !== undefined, textOf(panelView));
panelHistoryButton.props.onClick();
panelView = render(hostPanel);
check("one viewer at a time", findAll(panelView, (item) => typeof item.type === "function" && item.type.name === "SelfCheck").length === 0, "SelfCheck");
const historyElement = findAll(panelView, (item) => typeof item.type === "function" && item.type.name === "HistoryView")[0];
check("the panel mounts the history", historyElement !== undefined, "HistoryView");
let hist = renderComponent(historyElement.type, historyElement.props);
await settle();
hist = renderComponent(historyElement.type, historyElement.props);
check("the history lists both restarts", byClass(hist, "dsc-hist").length === 2, byClass(hist, "dsc-hist").length);
check("the newest restart is first", byClass(hist, "dsc-hist")[0].props.key === "h2", byClass(hist, "dsc-hist")[0].props.key);
const histTime = textOf(byClass(byClass(hist, "dsc-hist")[0], "dsc-hist-time")[0]);
check("an older restart keeps its date", /^\d{2}-\d{2} \d{2}:\d{2}$/.test(histTime), histTime);
check("a scheduled restart shows its due time", /到点 (\d{2}-\d{2} )?\d{2}:\d{2}/.test(textOf(byClass(hist, "dsc-hist")[0])), textOf(byClass(hist, "dsc-hist")[0]));
check("an unscheduled entry has no due time", textOf(byClass(hist, "dsc-hist")[1]).includes("到点") === false, textOf(byClass(hist, "dsc-hist")[1]));
check("the history summarises the page", textOf(hist).includes("共 2 次 · 失败 1 · 平均 3 秒"), textOf(hist));
check("the history names outcomes", textOf(hist).includes("成功") && textOf(hist).includes("失败"), textOf(hist));
check("the history shows the version change", textOf(hist).includes("0.4.3 → 0.4.4"), textOf(hist));
check("the history names the trigger", textOf(hist).includes("手动") && textOf(hist).includes("看门狗"), textOf(hist));
hostState.history[0].trigger = "schedule";
hist = renderComponent(historyElement.type, historyElement.props);
hist = renderComponent(historyElement.type, historyElement.props);
check("the history names the schedule trigger", textOf(hist).includes("定时"), textOf(hist));
hostState.history[0].trigger = "manual";
hist = renderComponent(historyElement.type, historyElement.props);

const failedChip = byClass(hist, "dsc-chip").filter((chip) => textOf(chip) === "失败")[0];
check("the filters cover the outcomes", byClass(hist, "dsc-chip").length === 4, byClass(hist, "dsc-chip").map(textOf).join(","));
failedChip.props.onClick();
await settle();
hist = renderComponent(historyElement.type, historyElement.props);
check("a filter asks the host", hostCalls.some((item) => item.method === "list-history" && item.payload.outcome === "failed"), JSON.stringify(hostCalls.filter((call) => call.method === "list-history")));
check("a filter narrows the list", byClass(hist, "dsc-hist").length === 1, byClass(hist, "dsc-hist").length);
check("the chosen filter is marked", byClass(hist, "dsc-chip").filter((chip) => chip.props["data-active"] === "true").map(textOf).join(",") === "失败", byClass(hist, "dsc-chip").map((chip) => textOf(chip) + "=" + chip.props["data-active"]).join(","));
check("a narrow page says so", textOf(hist).includes("共 1 次 · 失败 1 · 平均 4 秒"), textOf(hist));

copiedText = "";
buttonWithText(hist, "复制 JSON").props.onClick();
await settle();
const exported = JSON.parse(copiedText);
check("the export is json", Array.isArray(exported.entries) && exported.entries.length === 1, copiedText.slice(0, 60));
check("the export is timestamped", Number.isFinite(Date.parse(exported.exportedAt)), exported.exportedAt);
check("the export keeps the failure", exported.entries[0].outcome === "failed" && exported.entries[0].errorCode === "relaunch-failed", JSON.stringify(exported.entries[0]));
hist = renderComponent(historyElement.type, historyElement.props);
check("a copy is confirmed", textOf(hist).includes("已复制 1 条记录"), textOf(hist));

// An empty history is a normal state, not an error.
hostState.history = [];
const allChip = byClass(hist, "dsc-chip").filter((chip) => textOf(chip) === "全部")[0];
allChip.props.onClick();
await settle();
hist = renderComponent(historyElement.type, historyElement.props);
check("an empty history says so", textOf(hist).includes("还没有重启记录"), textOf(hist));
check("an empty history has no average", textOf(hist).includes("共 0 次") && textOf(hist).includes("平均") === false, textOf(hist));
check("an empty history lists nothing", byClass(hist, "dsc-hist").length === 0, byClass(hist, "dsc-hist").length);

historyElement.props.onClose();
panelView = render(hostPanel);
check("closing the history narrows the card", panelView.children[0].props["data-wide"] === "false", panelView.children[0].props["data-wide"]);

// --- the recurring restart and the diagnostics bundle ------------------------
// Both live on the host, not in the browser: the plan survives a restart and the
// bundle is written even when this page cannot download it.
hostPage = render(hostSettings);
const recurringRowOf = (page) => byClass(page, "dsc-set-row").filter((item) => textOf(item).includes("每天或每周定时重启"))[0];
let recurringRow = recurringRowOf(hostPage);
check("the recurring row is offered", recurringRow !== undefined, textOf(hostPage));
check("the recurring row stacks its controls under the text", String(recurringRow.props.className || "").split(/\s+/).includes("dsc-set-row-stack"), recurringRow.props.className);
check("the host page grows one more row", byClass(hostPage, "dsc-set-row").length === 14, byClass(hostPage, "dsc-set-row").length);
check("the row offers daily and weekly", byClass(recurringRow, "dsc-chip").length === 2, byClass(recurringRow, "dsc-chip").map(textOf).join(","));
check("no weekday is shown before weekly is picked", textOf(recurringRow).includes("周一") === false, textOf(recurringRow));
check("the row starts at 03:00", byClass(recurringRow, "dsc-time")[0].props.value === "03:00", byClass(recurringRow, "dsc-time")[0].props.value);

byClass(recurringRow, "dsc-chip").filter((chip) => textOf(chip) === "每周")[0].props.onClick();
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
check("weekly reveals the seven weekdays", byClass(recurringRow, "dsc-chip").length === 9, byClass(recurringRow, "dsc-chip").map(textOf).join(","));
check("monday is the default weekday", byClass(recurringRow, "dsc-chip").filter((chip) => chip.props["data-active"] === "true").map(textOf).join(",") === "每周,周一", byClass(recurringRow, "dsc-chip").map((chip) => textOf(chip) + "=" + chip.props["data-active"]).join(","));

// A time the host cannot parse must never leave the page.
byClass(recurringRow, "dsc-time")[0].props.onChange({ target: { value: "3:5" } });
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
buttonWithText(recurringRow, "应用").props.onClick();
await settle();
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
check("a malformed time is refused", textOf(recurringRow).includes("请填写 24 小时制的时间"), textOf(recurringRow));
check("a malformed time is never sent", hostCalls.some((item) => item.method === "set-schedule") === false, JSON.stringify(hostCalls.map((call) => call.method)));

byClass(recurringRow, "dsc-time")[0].props.onChange({ target: { value: "03:30" } });
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
buttonWithText(recurringRow, "应用").props.onClick();
await settle();
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
const scheduleCall = hostCalls.filter((item) => item.method === "set-schedule").pop();
check("applying a schedule asks the host", scheduleCall !== undefined && scheduleCall.payload.schedule.mode === "weekly" && scheduleCall.payload.schedule.at === "03:30" && scheduleCall.payload.schedule.weekday === 1, scheduleCall && JSON.stringify(scheduleCall.payload));
check("the saved plan is confirmed", textOf(recurringRow).includes("已设置：every mon at 03:30"), textOf(recurringRow));
check("the next run is shown", textOf(recurringRow).includes("下次"), textOf(recurringRow));
check("a saved plan can be cleared", buttonWithText(recurringRow, "清除计划") !== null, textOf(recurringRow));
// The panel surfaces the armed plan without opening the settings page.
// It reads status once on mount, so a fresh mount is what a reload would do.
hookStores.delete(hostPanel);
render(hostPanel);
await settle();
byClass(render(hostPanel), "dsc-icon")[0].props.onClick();
const panelWithPlan = render(hostPanel);
check("the panel names the recurring plan", textOf(panelWithPlan).includes("定时重启计划"), textOf(panelWithPlan));
check("the panel shows when it fires next", textOf(panelWithPlan).includes("下次"), textOf(panelWithPlan));

buttonWithText(recurringRow, "清除计划").props.onClick();
await settle();
hostPage = render(hostSettings);
recurringRow = recurringRowOf(hostPage);
check("clearing the plan asks the host", hostCalls.some((item) => item.method === "set-schedule" && item.payload.schedule === null), JSON.stringify(hostCalls.filter((call) => call.method === "set-schedule")));
check("a cleared plan is confirmed", textOf(recurringRow).includes("已清除定时重启计划"), textOf(recurringRow));
check("a cleared plan offers no clear button", buttonWithText(recurringRow, "清除计划") === null, textOf(recurringRow));

const bundleButton = findAll(hostPage, (item) => item.type === "button" && textOf(item) === "导出诊断包")[0];
check("the diagnostics row offers a bundle", bundleButton !== undefined, textOf(hostPage));
bundleButton.props.onClick();
await settle();
hostPage = render(hostSettings);
check("exporting asks the host", hostCalls.some((item) => item.method === "export-bundle"), JSON.stringify(hostCalls.map((call) => call.method)));
check("a page that cannot download names the host copy", textOf(hostPage).includes("dsh-service-panel-diagnostics-20261207-091000.zip") && textOf(hostPage).includes("C:/Users/test/.dsh/state/bundles"), textOf(hostPage));

hostState.failBundle = "the archive could not be written";
findAll(hostPage, (item) => item.type === "button" && textOf(item) === "导出诊断包")[0].props.onClick();
await settle();
hostPage = render(hostSettings);
check("a failed bundle is reported", textOf(hostPage).includes("导出失败：the archive could not be written"), textOf(hostPage));
hostState.failBundle = null;

rmSync(root, { recursive: true, force: true });

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("settings unit: OK (" + rpcCalls.length + " rpc calls)");
process.exit(0);
