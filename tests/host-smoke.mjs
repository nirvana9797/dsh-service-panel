/**
 * Host-half smoke test: drives the real HTTP handler with fake req/res objects.
 *
 * Every assertion goes through the same code path the panel uses, so a broken
 * envelope, status code, or method gate fails here instead of in the browser.
 */
import { EventEmitter } from "node:events";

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

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("host smoke: OK (" + logs.length + " log lines)");
process.exit(0);
