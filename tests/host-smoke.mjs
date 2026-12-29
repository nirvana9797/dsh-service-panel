/**
 * Host-half smoke test: drives the real HTTP handler with fake req/res objects.
 *
 * Every assertion goes through the same code path the panel uses, so a broken
 * envelope, status code, or method gate fails here instead of in the browser.
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

function makeRequest(method, url, body, headers) {
	const req = new EventEmitter();
	req.method = method;
	req.url = url;
	req.destroyed = false;
	req.headers = headers || {};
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

async function call(method, endpoint, payload, rawBody, headers, peer) {
	const body = rawBody !== undefined ? rawBody : JSON.stringify({ type: "client-request", rpcId: "r1", method: endpoint, payload: payload || {} });
	const req = makeRequest(method, "/dsh-service-panel/" + endpoint, body, headers);
	const res = makeResponse();
	await handler(req, res, peer);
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
// This test process launches tests/host-smoke.mjs, not the CLI's bin.js, so the
// package.json beside argv[1] is this plugin's own. A packaged runtime has the
// same shape: reading that manifest would report the wrapper's version as the
// harness version and break every update / compatibility comparison.
const ownManifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
check("the harness version is never this plugin's own version", status.version !== ownManifest.version, status.version);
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
check("diagnostics lists its actionable suggestions", typeof diagText === "string" && diagText.includes("suggestions:\n- none"), diagText && diagText.slice(-200));
check("diagnostics returns the suggestions as data", Array.isArray(diagBody.result.suggestions), diagBody.result.suggestions);
check("diagnostics never copies the command line", typeof diagText === "string" && !diagText.includes("argv:") && !diagText.includes('"command"') && !diagText.includes("--token"), diagText && diagText.slice(0, 200));
check("diagnostics offers a filename", diagBody.result && diagBody.result.filename === "dsh-service-panel-diagnostics.txt", diagBody.result && diagBody.result.filename);

// --- unknown endpoint --------------------------------------------------------
const unknownRes = await call("POST", "nope");
const unknown = JSON.parse(unknownRes.body).result;
check("unknown endpoint fails", unknown.ok === false, unknown);
check("unknown endpoint code", unknown.error.code === "unknown-endpoint", unknown.error);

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

// --- full compatibility report -----------------------------------------------
const reportRes = await call("POST", "plugin-compat-report", { version: "0.2.3" });
check("plugin-compat-report answers 200", reportRes.statusCode === 200, reportRes.statusCode);
const report = JSON.parse(reportRes.body).result;
check("plugin-compat-report succeeds", report.ok === true && report.action === "plugin-compat-report", report);
check("plugin-compat-report returns every installed bundle", report.report && Array.isArray(report.report.plugins) && report.report.total === 3, report.report);
check("plugin-compat-report echoes the target version", report.report && report.report.target === "0.2.3", report.report);
check("plugin-compat-report marks legacy requirements incompatible", report.report && report.report.plugins.some((plugin) => plugin.name === "dsh-old" && plugin.status === "incompatible" && plugin.requirements["peerDependencies.@deepseek-ai/dsh"] === ">=0.3.0"), report.report && report.report.plugins);
check("plugin-compat-report keeps compatible plugins", report.report && report.report.plugins.some((plugin) => plugin.name === "dsh-good" && plugin.status === "ok"), report.report && report.report.plugins);
let reportNoManager;
const manager = ctx.pluginManager;
delete ctx.pluginManager;
try {
	reportNoManager = JSON.parse((await call("POST", "plugin-compat-report", { version: "0.2.3" })).body).result;
} finally {
	ctx.pluginManager = manager;
}
check("a report without a plugin manager is structured", reportNoManager.ok === false && reportNoManager.error.code === "plugin-manager-unavailable", reportNoManager);

	const reportPartial = JSON.parse((await call("POST", "plugin-compat-report", { version: "0.3" })).body).result;
	check("plugin-compat-report rejects a partial target version", reportPartial.ok === false && reportPartial.error.code === "invalid-version", reportPartial);

	// The version plan and the switch refuse invalid input before touching the
	// network or the profile, so the smoke test only exercises the guards.
	const planPartial = JSON.parse((await call("POST", "plugin-version-plan", { version: "0.3" })).body).result;
	check("the version plan rejects a partial target version", planPartial.ok === false && planPartial.error.code === "invalid-version", planPartial);
	const applyNoVersion = JSON.parse((await call("POST", "plugin-version-apply", { name: "dsh-old" })).body).result;
	check("a switch without a version is refused", applyNoVersion.ok === false && applyNoVersion.error.code === "invalid-request", applyNoVersion);
	const applyNoConfirm = JSON.parse((await call("POST", "plugin-version-apply", { name: "dsh-old", version: "1.0.0" })).body).result;
	check("a switch without confirmation is refused", applyNoConfirm.ok === false && applyNoConfirm.error.code === "confirmation-required", applyNoConfirm);
	const applyPartial = JSON.parse((await call("POST", "plugin-version-apply", { name: "dsh-old", version: "1.0", confirm: true })).body).result;
	check("a switch to a partial version is refused", applyPartial.ok === false && applyPartial.error.code === "invalid-version", applyPartial);
	const applySelf = JSON.parse((await call("POST", "plugin-version-apply", { name: "dsh-service-panel", version: "0.21.0", confirm: true })).body).result;
	check("the panel refuses to replace itself", applySelf.ok === false && applySelf.error.code === "self-managed", applySelf);
	const resolveBad = JSON.parse((await call("POST", "plugin-version-resolve", { name: "bad;calc", version: "0.2.2-rc.5" })).body).result;
	check("the resolver refuses a shell-shaped package name", resolveBad.ok === false && resolveBad.error.code === "invalid-name", resolveBad);
	const resolveNoName = JSON.parse((await call("POST", "plugin-version-resolve", { version: "0.2.2-rc.5" })).body).result;
	check("the resolver needs a package name", resolveNoName.ok === false && resolveNoName.error.code === "invalid-name", resolveNoName);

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
check("get-prefs offers the published channels", Array.isArray(prefs.channels) && prefs.channels.includes("latest") && prefs.channels.includes("next") && prefs.channels.includes("alpha") && !prefs.channels.includes("rc"), prefs.channels);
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
const legacy = JSON.parse((await call("POST", "set-prefs", { channel: "rc" })).body).result;
check("a legacy rc channel is stored as next", legacy.ok === true && legacy.prefs.channel === "next", legacy);
const backToLatest = JSON.parse((await call("POST", "set-prefs", { channel: "latest" })).body).result;
check("a channel patch keeps the other field", backToLatest.ok === true && backToLatest.prefs.channel === "latest" && backToLatest.prefs.pin === null, backToLatest);
const afterPrefs = JSON.parse((await call("POST", "status")).body).result;
check("status reports the stored preferences", afterPrefs.status.prefs.channel === "latest" && afterPrefs.status.prefs.pin === null, afterPrefs.status.prefs);
check("status offers the channels", Array.isArray(afterPrefs.status.channels) && afterPrefs.status.channels.includes("alpha"), afterPrefs.status.channels);
check("status offers a rollback slot", afterPrefs.status.rollback !== null && typeof afterPrefs.status.rollback.available === "boolean", afterPrefs.status.rollback);
check("status reports no scheduled restart", afterPrefs.status.scheduledRestart === null, afterPrefs.status.scheduledRestart);
const nothingScheduled = JSON.parse((await call("POST", "cancel-schedule")).body).result;
check("cancelling nothing is refused", nothingScheduled.ok === false && nothingScheduled.error.code === "nothing-scheduled", nothingScheduled);
const zeroDelay = JSON.parse((await call("POST", "schedule-restart", { delayMs: 0 })).body).result;
check("a zero delay is refused instead of becoming a minute", zeroDelay.ok === false && zeroDelay.error.code === "invalid-delay", zeroDelay);

// --- the recurring restart and the diagnostics bundle ------------------------
// Nothing is scheduled on a fresh profile, and asking is never destructive.
const noSchedule = JSON.parse((await call("POST", "get-schedule")).body).result;
check("get-schedule answers ok", noSchedule.ok === true && noSchedule.action === "get-schedule", noSchedule);
check("a fresh profile has no schedule", noSchedule.schedule === null && noSchedule.armed === false && noSchedule.nextAt === null, noSchedule);
check("no schedule means no description", noSchedule.description === null, noSchedule.description);

const badSchedule = JSON.parse((await call("POST", "set-schedule", { schedule: { mode: "hourly", at: "03:00" } })).body).result;
check("an unknown schedule mode is refused", badSchedule.ok === false && badSchedule.error.code === "invalid-schedule", badSchedule);
const badClock = JSON.parse((await call("POST", "set-schedule", { schedule: { mode: "daily", at: "25:00" } })).body).result;
check("an impossible time is refused", badClock.ok === false && badClock.error.code === "invalid-schedule", badClock);
const missingSchedule = JSON.parse((await call("POST", "set-schedule", {})).body).result;
check("a missing schedule field is refused instead of clearing", missingSchedule.ok === false && missingSchedule.error.code === "invalid-schedule", missingSchedule);
const noWeekday = JSON.parse((await call("POST", "set-schedule", { schedule: { mode: "weekly", at: "03:00" } })).body).result;
check("a weekly schedule needs a weekday", noWeekday.ok === false && noWeekday.error.code === "invalid-schedule", noWeekday);

const setDaily = JSON.parse((await call("POST", "set-schedule", { schedule: { mode: "daily", at: "3:30" } })).body).result;
check("set-schedule stores a daily time", setDaily.ok === true && setDaily.schedule.mode === "daily" && setDaily.schedule.at === "03:30", setDaily);
check("a stored schedule is armed", setDaily.armed === true && Number.isFinite(Date.parse(setDaily.nextAt)), setDaily);
check("a stored schedule is described", setDaily.description === "every day at 03:30", setDaily.description);
const armedDaily = JSON.parse((await call("POST", "get-schedule")).body).result;
check("the daily schedule survives a re-read", armedDaily.schedule !== null && armedDaily.schedule.at === "03:30" && armedDaily.armed === true, armedDaily);

const setWeekly = JSON.parse((await call("POST", "set-schedule", { schedule: { mode: "weekly", at: "21:05", weekday: 5 } })).body).result;
check("set-schedule replaces it with a weekly time", setWeekly.ok === true && setWeekly.schedule.mode === "weekly" && setWeekly.schedule.weekday === 5 && setWeekly.schedule.at === "21:05", setWeekly);
check("a weekly schedule is described by day", setWeekly.description === "every fri at 21:05", setWeekly.description);
check("the next weekly run lands on that weekday", new Date(setWeekly.nextAt).getDay() === 5 && new Date(setWeekly.nextAt).getHours() === 21, setWeekly.nextAt);
const statusWithSchedule = JSON.parse((await call("POST", "status")).body).result;
check("status reports the recurring restart", statusWithSchedule.status.recurring !== null && statusWithSchedule.status.recurring.armed === true && statusWithSchedule.status.recurring.schedule.weekday === 5, statusWithSchedule.status.recurring);
const clearedSchedule = JSON.parse((await call("POST", "set-schedule", { schedule: null })).body).result;
check("a null schedule clears it", clearedSchedule.ok === true && clearedSchedule.schedule === null && clearedSchedule.armed === false, clearedSchedule);
check("clearing says so", clearedSchedule.message === "the recurring restart was cleared", clearedSchedule.message);
const afterClear = JSON.parse((await call("POST", "get-schedule")).body).result;
check("the cleared schedule stays cleared", afterClear.schedule === null && afterClear.nextAt === null, afterClear);

// The bundle is what a user attaches to a bug report: it has to exist, decode,
// and carry the report, the self check and a manifest.
const bundleRes = await call("POST", "export-bundle");
check("export-bundle answers 200", bundleRes.statusCode === 200, bundleRes.statusCode);
const bundle = JSON.parse(bundleRes.body).result;
check("export-bundle answers ok", bundle.ok === true, bundle);
check("the bundle is named like a timestamped archive", /^dsh-service-panel-diagnostics-[0-9]{8}-[0-9]{6}\.zip$/.test(bundle.filename), bundle.filename);
check("the bundle reports its size", typeof bundle.bytes === "number" && bundle.bytes > 0, bundle.bytes);
check("the bundle travels as base64", typeof bundle.data === "string" && bundle.data.length > 0, typeof bundle.data);
const decodedBundle = Buffer.from(bundle.data, "base64");
check("the base64 decodes to the reported size", decodedBundle.length === bundle.bytes, decodedBundle.length);
check("the archive starts with a zip signature", decodedBundle[0] === 0x50 && decodedBundle[1] === 0x4b, decodedBundle.subarray(0, 4).toString("hex"));
check("the bundle lists its entries", Array.isArray(bundle.entries) && bundle.entries.some((entry) => entry.name === "diagnostics.txt"), bundle.entries);
check("the bundle keeps a manifest", bundle.entries.some((entry) => entry.name === "manifest.json"), bundle.entries);
check("the bundle carries the self check", bundle.entries.some((entry) => entry.name === "self-check.json"), bundle.entries);
check("the bundle carries the history", bundle.entries.some((entry) => entry.name === "history.json"), bundle.entries);
check("the bundle is written on disk", typeof bundle.path === "string" && existsSync(bundle.path), bundle.path);
check("the bundle path sits under the state folder", bundle.path.includes("bundles"), bundle.path);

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

// --- an invalid delay is refused ---------------------------------------------
// A negative or non-numeric delay used to fold to zero, which turned the
// request into an immediate stop. It must be rejected instead.
const badDelay = JSON.parse((await call("POST", "stop", { delayMs: -1 })).body).result;
check("a negative delay is refused", badDelay.ok === false && badDelay.error.code === "invalid-delay", badDelay);
const nanDelay = JSON.parse((await call("POST", "stop", { delayMs: "soon" })).body).result;
check("a non-numeric delay is refused", nanDelay.ok === false && nanDelay.error.code === "invalid-delay", nanDelay);

// --- missing connection service ----------------------------------------------
// Without the connection service the route must fall back to the loopback
// check instead of trusting every request.
const savedConnection = ctx.connection;
delete ctx.connection;
const noHostRes = await call("POST", "status");
check("a request without a host is refused", noHostRes.statusCode === 403, noHostRes.statusCode);
const rebindingRes = await call("POST", "status", undefined, undefined, { host: "evil.example:18099" });
check("a foreign host is refused", rebindingRes.statusCode === 403, rebindingRes.statusCode);
const loopbackRes = await call("POST", "status", undefined, undefined, { host: "127.0.0.1:18099", origin: "http://127.0.0.1:18099" });
check("a loopback request is allowed", loopbackRes.statusCode === 200, loopbackRes.statusCode);
// Host 0.3 authenticates the route before the handler and passes the admitted
// peer; a non-loopback trusted host must be allowed then.
const peerRes = await call("POST", "status", undefined, undefined, { host: "trusted.example:18099", origin: "https://trusted.example" }, { id: "peer-1" });
check("an authenticated peer is allowed from a trusted host", peerRes.statusCode === 200, peerRes.statusCode);
ctx.connection = savedConnection;

// --- a broken connection service ---------------------------------------------
// If the service exists but throws, the same fence must apply.
ctx.connection = { requestRejection() { throw new Error("boom"); } };
const brokenRes = await call("POST", "status", undefined, undefined, { host: "127.0.0.1:18099" });
check("a throwing connection service still allows loopback", brokenRes.statusCode === 200, brokenRes.statusCode);
const brokenForeign = await call("POST", "status", undefined, undefined, { host: "evil.example:18099" });
check("a throwing connection service refuses a foreign host", brokenForeign.statusCode === 403, brokenForeign.statusCode);
ctx.connection = savedConnection;
// --- the host RPC seam (dsh 0.3) ---------------------------------------------
// With connection.rpc available the panel registers on the host's generic
// channel instead of mounting its own web route: authentication and the
// deployment's Host / Origin policy are enforced by the host, and no second
// HTTP surface exists. Hosts without the seam keep the route tested above.
let seamChannel = null;
let seamHandler = null;
let seamWebRoute = false;
const seamCtx = {
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
	webServer: {
		getOrigin: () => "http://127.0.0.1:18099",
		register() {
			seamWebRoute = true;
			return () => {};
		}
	},
	connection: {
		rpc: {
			handle(channel, handler) {
				seamChannel = channel;
				seamHandler = handler;
				return () => {};
			}
		},
		requestRejection: () => undefined
	},
	effect(fn) {
		fn();
	}
};
apply(seamCtx, {});
check("the panel mounts on the host RPC channel", seamChannel === "/dsh-service-panel" && typeof seamHandler === "function", seamChannel);
check("the seam path mounts no second web route", seamWebRoute === false);
const seamStatus = await seamHandler("status", {});
check("the seam answers a status request", seamStatus && seamStatus.ok === true && seamStatus.status.pid === process.pid, seamStatus);
const seamUnknown = await seamHandler("nope", {});
check("an unknown endpoint still gets a shaped error", seamUnknown && seamUnknown.ok === false && seamUnknown.error.code === "unknown-endpoint", seamUnknown);

// Drive both timers through the real RPC handler with a fixed local clock.
// Active work keeps the real restart helper out of this test.
const realDate = Date;
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
const timers = new Set();
let now = new realDate(2026, 0, 5, 12, 0).getTime();
seamCtx.agents = { list: () => [{ status: "running", id: "busy" }] };
try {
	globalThis.Date = class extends realDate {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	};
	globalThis.setTimeout = (fire, delay) => {
		const timer = { fire, at: now + delay, unref() {} };
		timers.add(timer);
		return timer;
	};
	globalThis.clearTimeout = (timer) => timers.delete(timer);
	const status = async () => (await seamHandler("status", {})).status;
	const minute = 60000;
	const plan = await seamHandler("set-schedule", { schedule: { mode: "daily", at: "12:05" } });
	const once = await seamHandler("schedule-restart", { delayMs: 12 * minute });
	const first = (await status()).nextRestart;
	check("the earlier recurring occurrence wins", first?.recurring === true && first.dueAt === plan.nextAt, first);
	const original = [...timers].find((timer) => timer.at === now + 5 * minute);
	const shifted = await seamHandler("postpone-restart", { expected: first });
	check("only the earlier occurrence moves", Date.parse(shifted.nextAt) === now + 15 * minute, shifted);
	check("the original timer is disarmed", !timers.has(original) && timers.size === 2);
	await original.fire();
	const after = await status();
	check("an obsolete callback does nothing", after.lastScheduledRestart === null && after.recurring.nextAt === shifted.nextAt, after.lastScheduledRestart);
	const second = after.nextRestart;
	check("the one-shot now comes first", second?.recurring === false && second.dueAt === once.dueAt, second);
	const stalePush = await seamHandler("postpone-restart", { expected: first });
	check("a stale warning cannot move the other timer", stalePush.error?.code === "schedule-changed", stalePush);
	const moved = await seamHandler("postpone-restart", { expected: second, delayMs: minute });
	check("the one-shot moves from its original deadline", Date.parse(moved.dueAt) === now + 13 * minute, moved);
	const staleCancel = await seamHandler("cancel-schedule", { expectedDueAt: once.dueAt });
	check("an old cancel cannot drop a new deadline", staleCancel.error?.code === "schedule-changed", staleCancel);

	for (const dueAt of [moved.dueAt, shifted.nextAt]) {
		now = Date.parse(dueAt);
		const timer = [...timers].find((item) => item.at === now);
		timers.delete(timer);
		await timer.fire();
		const live = await status();
		check("live work cancels this occurrence", live.lastScheduledRestart?.reason === "active-work" && live.pending === null, live.lastScheduledRestart);
		const entry = live.history.lastRestart;
		check("the cancellation records its own deadline", entry?.trigger === "schedule" && entry.dueAt === dueAt && entry.outcome === "cancelled", entry);
	}
	const tomorrow = await status();
	check("the recurring plan returns to its original time", tomorrow.recurring.nextAt === new Date(2026, 0, 6, 12, 5).toISOString(), tomorrow.recurring);
	await seamHandler("set-schedule", { schedule: null });
	check("clearing the plan leaves no timer", timers.size === 0 && (await status()).nextRestart === null, timers.size);

	for (const delayMs of [false, true, [], [100], "   ", null, 0.1]) {
		for (const method of ["stop", "schedule-restart", "postpone-restart"]) {
			const result = await seamHandler(method, { delayMs });
			check(method + " refuses an invalid delay", result.error?.code === "invalid-delay", { delayMs, result });
		}
	}
	const deferred = await seamHandler("stop", { delayMs: "30000" });
	check("a numeric string still schedules a stop", deferred.scheduled === true && timers.size === 1, deferred);
	const wrongCancel = await seamHandler("cancel-schedule", { expectedDueAt: once.dueAt });
	check("an old restart button cannot cancel a stop", wrongCancel.error?.code === "schedule-changed" && (await status()).scheduledStop !== null, wrongCancel);
	await seamHandler("cancel-stop", {});
} finally {
	globalThis.Date = realDate;
	globalThis.setTimeout = realSetTimeout;
	globalThis.clearTimeout = realClearTimeout;
}

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
rmSync(profile, { recursive: true, force: true });
console.log("host smoke: OK (" + logs.length + " log lines)");
process.exit(0);
