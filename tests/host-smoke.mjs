/**
 * Host-half smoke test: drives the real HTTP handler with fake req/res objects.
 *
 * Every assertion goes through the same code path the panel uses, so a broken
 * envelope, status code, or method gate fails here instead of in the browser.
 */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep every path the host resolves inside a temp profile. The self check proves
// the state directory is writable, and that probe must never land in the
// developer's real profile.
const profile = mkdtempSync(join(tmpdir(), "dsc-host-"));
process.env.LOCALAPPDATA = profile;
process.env.XDG_STATE_HOME = profile;
process.env.HOME = profile;
process.env.USERPROFILE = profile;

// Make the update check fail fast instead of reaching the real registry.
process.env.npm_config_registry = "http://127.0.0.1:1/";
process.env.npm_config_fetch_retries = "0";
process.env.npm_config_fetch_timeout = "2000";

const { apply, inject, name } = await import("../lib/index.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

check("plugin name", name === "service-control", name);
check("injects connection + webServer", Array.isArray(inject) && inject.includes("connection") && inject.includes("webServer"), inject);

const logs = [];
let handler = null;
let rejection = undefined;
let effectDisposers = 0;

// A small profile inventory lets check-plugin-compat exercise the real handler.
const installedBundles = [
	{ name: "dsh-good", version: "1.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-old", version: "2.0.0", installed: true, enabled: false, availability: "profile" },
	{ name: "dsh-missing", version: "3.0.0", installed: true, enabled: true, availability: "missing" },
	{ name: "dsh-not-installed", version: "4.0.0", installed: false, enabled: false, availability: "profile" },
	{ name: "dsh-skipped", version: "5.0.0", installed: true, enabled: true, availability: "profile" },
];
const installedManifests = {
	"dsh-good": { name: "dsh-good", version: "1.0.0", engines: { dsh: ">=0.2.0" } },
	"dsh-old": { name: "dsh-old", version: "2.0.0", peerDependencies: { "@deepseek-ai/dsh": ">=0.3.0" } },
};

const ctx = {
	logger() {
		return {
			info: (...args) => logs.push(["info", args.join(" ")]),
			warn: (...args) => logs.push(["warn", args.join(" ")]),
			error: (...args) => logs.push(["error", args.join(" ")]),
		};
	},
	webServer: {
		getOrigin: () => "http://127.0.0.1:18099",
		register(spec) {
			check("route is a prefix route", spec.kind === "prefix", spec.kind);
			check("route path", spec.path === "/dsh-service-panel", spec.path);
			handler = spec.handler;
			return () => {
				effectDisposers += 1;
			};
		},
	},
	connection: {
		requestRejection: () => rejection,
	},
	pluginManager: {
		async listBundles() {
			return installedBundles;
		},
	},
	pluginPackages: {
		packageOf(name) {
			const manifest = installedManifests[name];
			return manifest ? { name, version: manifest.version, dir: "C:/plugins/" + name, manifestPath: "C:/plugins/" + name + "/package.json", manifest } : undefined;
		},
	},
	baseUrl: "file:///C:/profile/",
	effect(fn) {
		fn();
	},
};

apply(ctx, {});
check("handler registered", typeof handler === "function");
check("mount logged", logs.some(([, line]) => line.includes("panel channel mounted")), logs);

function makeRequest(method, url, body) {
	const req = new EventEmitter();
	req.method = method;
	req.url = url;
	req.destroyed = false;
	req.destroy = () => {
		req.destroyed = true;
	};
	setImmediate(() => {
		if (req.destroyed) return;
		if (body !== undefined) req.emit("data", Buffer.from(body, "utf8"));
		req.emit("end");
	});
	return req;
}

function makeResponse() {
	const res = {
		statusCode: null,
		headers: null,
		body: "",
		writeHead(code, headers) {
			res.statusCode = code;
			res.headers = headers || {};
			return res;
		},
		end(chunk) {
			if (chunk !== undefined) res.body += String(chunk);
		},
	};
	return res;
}

async function call(method, endpoint, payload, rawBody) {
	const body = rawBody !== undefined ? rawBody : JSON.stringify({ type: "client-request", rpcId: "r1", method: endpoint, payload: payload || {} });
	const req = makeRequest(method, "/dsh-service-panel/" + endpoint, body);
	const res = makeResponse();
	await handler(req, res);
	return res;
}

// --- status ------------------------------------------------------------------
const statusRes = await call("POST", "status");
check("status answers 200", statusRes.statusCode === 200, statusRes.statusCode);
const statusBody = JSON.parse(statusRes.body);
check("status envelope type", statusBody.type === "server-response", statusBody.type);
check("status echoes the rpc id", statusBody.rpcId === "r1", statusBody.rpcId);
check("status result is ok", statusBody.result.ok === true, statusBody.result);
const status = statusBody.result.status;
check("status reports this pid", status.pid === process.pid, status.pid);
check("status reports the port from the origin", status.port === 18099, status.port);
check("status reports the origin", status.origin === "http://127.0.0.1:18099", status.origin);
check("status reports node", typeof status.node === "string" && status.node.length > 0, status.node);
check("status reports uptime", typeof status.uptimeSec === "number" && status.uptimeSec >= 0, status.uptimeSec);
check("status reports the log folder", typeof status.logsPath === "string" && status.logsPath.endsWith("logs"), status.logsPath);
check("status reports memory use", status.resources && typeof status.resources.rssBytes === "number" && status.resources.rssBytes > 0, status.resources);
check("status reports cpu use", status.resources && typeof status.resources.cpuPercent === "number" && status.resources.cpuPercent >= 0, status.resources);
check("status has no pending action yet", status.pending === null, status.pending);
check("status is not cached", statusRes.headers["cache-control"] === "no-store", statusRes.headers);

// --- diagnostics -------------------------------------------------------------
const diagRes = await call("POST", "diagnostics");
check("diagnostics answers 200", diagRes.statusCode === 200, diagRes.statusCode);
const diagBody = JSON.parse(diagRes.body);
check("diagnostics result is ok", diagBody.result && diagBody.result.ok === true, diagBody.result);
const diagText = diagBody.result && diagBody.result.text;
check("diagnostics is plain text", typeof diagText === "string" && diagText.startsWith("dsh-service-panel diagnostics\n"), diagText && diagText.slice(0, 80));
check("diagnostics names versions", typeof diagText === "string" && diagText.includes("plugin: ") && diagText.includes("harness: "), diagText && diagText.slice(0, 200));
check("diagnostics reports resources", typeof diagText === "string" && diagText.includes("memory: rss=") && diagText.includes("cpuPercent: "), diagText && diagText.slice(0, 300));
check("diagnostics names the log folder", typeof diagText === "string" && diagText.includes("logs: " + status.logsPath), diagText && diagText.slice(0, 300));
check("diagnostics includes history", typeof diagText === "string" && diagText.includes("history:\n"), diagText && diagText.slice(-200));
check("diagnostics never copies the command line", typeof diagText === "string" && !diagText.includes("argv:") && !diagText.includes('"command"') && !diagText.includes("--token"), diagText && diagText.slice(0, 200));
check("diagnostics offers a filename", diagBody.result && diagBody.result.filename === "dsh-service-panel-diagnostics.txt", diagBody.result && diagBody.result.filename);

// --- unknown endpoint --------------------------------------------------------
const unknownRes = await call("POST", "nope");
const unknown = JSON.parse(unknownRes.body).result;
check("unknown endpoint fails", unknown.ok === false, unknown);
check("unknown endpoint code", unknown.error.code === "not-found", unknown.error);

// --- method gate -------------------------------------------------------------
const getRes = await call("GET", "status", undefined, undefined);
check("GET is rejected with 405", getRes.statusCode === 405, getRes.statusCode);
check("405 advertises POST", getRes.headers.allow === "POST", getRes.headers);
check("405 body is plain text", getRes.body === "method not allowed", getRes.body);

// --- malformed body ----------------------------------------------------------
const badRes = await call("POST", "status", undefined, "{not json");
check("malformed json still answers 200", badRes.statusCode === 200, badRes.statusCode);
const bad = JSON.parse(badRes.body);
check("malformed json keeps the envelope", bad.type === "server-response", bad.type);
check("malformed json reports bad-request", bad.result.error.code === "bad-request", bad.result.error);

// --- oversized body ----------------------------------------------------------
const hugeReq = makeRequest("POST", "/dsh-service-panel/status", JSON.stringify({ pad: "x".repeat(20 * 1024) }));
const hugeRes = makeResponse();
await handler(hugeReq, hugeRes);
const huge = JSON.parse(hugeRes.body);
check("oversized body answers 413", hugeRes.statusCode === 413, hugeRes.statusCode);
check("oversized body is refused", huge.result.error.code === "bad-request", huge.result.error);
check("refusing an oversized body keeps the socket alive", hugeReq.destroyed === false, hugeReq.destroyed);

// --- untrusted origin --------------------------------------------------------
rejection = 401;
const deniedRes = await call("POST", "status");
check("a rejected request answers 401", deniedRes.statusCode === 401, deniedRes.statusCode);
check("401 body is plain text", deniedRes.body === "unauthorized", deniedRes.body);
rejection = 403;
const forbiddenRes = await call("POST", "status");
check("a forbidden request answers 403", forbiddenRes.statusCode === 403, forbiddenRes.statusCode);
check("403 body is plain text", forbiddenRes.body === "forbidden", forbiddenRes.body);
rejection = undefined;

// --- check-update failure path ----------------------------------------------
const updateRes = await call("POST", "check-update");
const update = JSON.parse(updateRes.body).result;
check("an unreachable registry is reported, not thrown", update.ok === false, update);
check("check-update error code", update.error.code === "check-failed", update.error);
check("check-update reports the installed version", "installed" in update.error.details, update.error.details);

// The plugin tracks its own package through a separate endpoint.
const pluginRes = await call("POST", "check-plugin-update");
const pluginUpdate = JSON.parse(pluginRes.body).result;
check("an unreachable registry fails the plugin check too", pluginUpdate.ok === false, pluginUpdate);
check("check-plugin-update error code", pluginUpdate.error.code === "check-failed", pluginUpdate.error);
check("check-plugin-update reports the installed plugin version", typeof pluginUpdate.error.details.installed === "string", pluginUpdate.error.details);

// --- plugin compatibility probe ---------------------------------------------
const compatRes = await call("POST", "check-plugin-compat", { version: "0.2.3" });
check("check-plugin-compat answers 200", compatRes.statusCode === 200, compatRes.statusCode);
const compat = JSON.parse(compatRes.body).result;
check("check-plugin-compat succeeds", compat.ok === true, compat);
check("check-plugin-compat echoes the target", compat.compatibility && compat.compatibility.target === "0.2.3", compat.compatibility);
check("check-plugin-compat skips missing and uninstalled bundles", compat.compatibility && compat.compatibility.total === 3, compat.compatibility);
check("check-plugin-compat counts readable manifests", compat.compatibility && compat.compatibility.checked === 2, compat.compatibility);
check("check-plugin-compat counts unreadable manifests", compat.compatibility && compat.compatibility.skipped === 1, compat.compatibility);
check("check-plugin-compat reports the disabled mismatch", compat.compatibility && compat.compatibility.plugins.length === 1 && compat.compatibility.plugins[0].name === "dsh-old" && compat.compatibility.plugins[0].enabled === false, compat.compatibility && compat.compatibility.plugins);
const compatCleanRes = await call("POST", "check-plugin-compat", { version: "0.3.0" });
const compatClean = JSON.parse(compatCleanRes.body).result;
check("a compatible target reports no plugins", compatClean.ok === true && compatClean.compatibility.plugins.length === 0, compatClean);
const compatInvalid = JSON.parse((await call("POST", "check-plugin-compat", {})).body).result;
check("a missing target version is rejected", compatInvalid.ok === false && compatInvalid.error.code === "invalid-version", compatInvalid);

// --- log listing and the preference store ------------------------------------
// These endpoints are read-only or refuse before touching the disk, so the
// smoke test exercises the dispatch without scheduling a real restart.
const list = JSON.parse((await call("POST", "list-logs")).body).result;
check("list-logs answers ok", list.ok === true && Array.isArray(list.logs), list);
const missingLog = JSON.parse((await call("POST", "read-log", { id: "harness:nope.log" })).body).result;
check("a missing log is reported", missingLog.ok === false && missingLog.error.code === "log-missing", missingLog);
const badLog = JSON.parse((await call("POST", "read-log", { id: "../secret" })).body).result;
check("a log id cannot escape the log folder", badLog.ok === false && badLog.error.code === "invalid-log-id", badLog);
const unknownLog = JSON.parse((await call("POST", "read-log", {})).body).result;
check("a log read without an id is refused", unknownLog.ok === false && unknownLog.error.code === "invalid-log-id", unknownLog);

const prefs = JSON.parse((await call("POST", "get-prefs")).body).result;
check("get-prefs answers ok", prefs.ok === true && prefs.prefs && typeof prefs.prefs.channel === "string", prefs);
check("get-prefs offers the channels", Array.isArray(prefs.channels) && prefs.channels.includes("latest") && prefs.channels.includes("rc"), prefs.channels);
const badChannel = JSON.parse((await call("POST", "set-prefs", { channel: "nightly" })).body).result;
check("an unknown channel is refused", badChannel.ok === false && badChannel.error.code === "invalid-channel", badChannel);
const badPin = JSON.parse((await call("POST", "set-prefs", { pin: "latest" })).body).result;
check("a non-version pin is refused", badPin.ok === false && badPin.error.code === "invalid-version", badPin);
const written = JSON.parse((await call("POST", "set-prefs", { channel: "next", pin: "0.9.9" })).body).result;
check("set-prefs stores the channel and the pin", written.ok === true && written.prefs.channel === "next" && written.prefs.pin === "0.9.9", written);
const reread = JSON.parse((await call("POST", "get-prefs")).body).result;
check("a preference survives the round trip", reread.prefs.channel === "next" && reread.prefs.pin === "0.9.9", reread.prefs);
const cleared = JSON.parse((await call("POST", "set-prefs", { pin: null })).body).result;
check("a null pin clears only the pin", cleared.ok === true && cleared.prefs.pin === null && cleared.prefs.channel === "next", cleared);
const backToLatest = JSON.parse((await call("POST", "set-prefs", { channel: "latest" })).body).result;
check("a channel patch keeps the other field", backToLatest.ok === true && backToLatest.prefs.channel === "latest" && backToLatest.prefs.pin === null, backToLatest);
const afterPrefs = JSON.parse((await call("POST", "status")).body).result;
check("status reports the stored preferences", afterPrefs.status.prefs.channel === "latest" && afterPrefs.status.prefs.pin === null, afterPrefs.status.prefs);
check("status offers a rollback slot", afterPrefs.status.rollback !== null && typeof afterPrefs.status.rollback.available === "boolean", afterPrefs.status.rollback);
check("status reports no scheduled restart", afterPrefs.status.scheduledRestart === null, afterPrefs.status.scheduledRestart);
const nothingScheduled = JSON.parse((await call("POST", "cancel-schedule")).body).result;
check("cancelling nothing is refused", nothingScheduled.ok === false && nothingScheduled.error.code === "nothing-scheduled", nothingScheduled);

// --- self check and the history page -----------------------------------------
const selfCheckRes = await call("POST", "self-check");
check("self-check answers 200", selfCheckRes.statusCode === 200, selfCheckRes.statusCode);
const selfCheck = JSON.parse(selfCheckRes.body).result;
check("self-check answers ok", selfCheck.ok === true, selfCheck);
check("self-check lists every probe", Array.isArray(selfCheck.checks) && selfCheck.checks.length === 9, selfCheck.checks && selfCheck.checks.length);
check("self-check names the probes", selfCheck.checks.map((entry) => entry.id).join(",") === "node,node-binary,helper,state-dir,logs-dir,port,history,prefs,disk", selfCheck.checks.map((entry) => entry.id));
check("self-check proves the state folder is writable", selfCheck.checks.some((entry) => entry.id === "state-dir" && entry.status === "pass"), selfCheck.checks);
check("self-check reports the port it serves", selfCheck.checks.some((entry) => entry.id === "port" && entry.status === "pass" && entry.origin === "http://127.0.0.1:18099"), selfCheck.checks);
check("self-check summary counts the probes", selfCheck.summary.pass + selfCheck.summary.warn + selfCheck.summary.fail === selfCheck.checks.length, selfCheck.summary);
check("self-check is timestamped", Number.isFinite(Date.parse(selfCheck.checkedAt)), selfCheck.checkedAt);

const historyRes = await call("POST", "list-history", { limit: 3 });
check("list-history answers 200", historyRes.statusCode === 200, historyRes.statusCode);
const historyPage = JSON.parse(historyRes.body).result;
check("list-history answers ok", historyPage.ok === true, historyPage);
check("list-history pages", Array.isArray(historyPage.entries) && historyPage.entries.length <= 3, historyPage.entries);
check("list-history reports both totals", typeof historyPage.total === "number" && typeof historyPage.allTotal === "number", historyPage);
check("list-history carries stats", historyPage.stats !== null && typeof historyPage.stats === "object" && "averageMs" in historyPage.stats, historyPage.stats);
check("list-history is newest first", historyPage.entries.every((entry, index) => index === 0 || Date.parse(historyPage.entries[index - 1].at) >= Date.parse(entry.at)), historyPage.entries);
const badHistoryFilter = JSON.parse((await call("POST", "list-history", { outcome: "nope" })).body).result;
check("an unknown history filter is ignored", badHistoryFilter.ok === true && badHistoryFilter.total === historyPage.allTotal, badHistoryFilter);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
rmSync(profile, { recursive: true, force: true });
console.log("host smoke: OK (" + logs.length + " log lines)");
process.exit(0);
