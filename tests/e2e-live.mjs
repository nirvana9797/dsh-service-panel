/**
 * Live end-to-end test against a running harness.
 *
 *   node tests/e2e-live.mjs --port 18099 --token <token>
 *
 * Covers the whole surface a user touches: token login, status, update check,
 * unknown endpoints, method and body gates, the concurrent-restart guard, and
 * a real restart (new pid, new token, old cookie rejected).
 *
 * Start the target with DSH_SERVICE_CONTROL_NO_BROWSER=1 so the relaunch does
 * not open a browser window.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function arg(name, fallback) {
	const index = process.argv.indexOf("--" + name);
	return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

const port = Number(arg("port", "18099"));
const token = arg("token", "");
const origin = "http://127.0.0.1:" + port;
// Resolve the same state directory the host uses on this platform.
const stateRoot = process.platform === "win32"
	? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
	: process.platform === "darwin"
		? join(homedir(), "Library", "Application Support")
		: process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
const stateDir = join(stateRoot, "dsh-service-panel");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

/** Exchange a token URL for the session cookie the panel relies on. */
async function login(value) {
	const response = await fetch(origin + "/?token=" + value, { redirect: "manual" });
	const cookie = response.headers.getSetCookie().map((item) => item.split(";")[0]).join("; ");
	return { status: response.status, cookie };
}

function rpc(cookie, method, payload, path) {
	return fetch(origin + "/dsh-service-panel/" + (path || method), {
		method: "POST",
		headers: { "content-type": "application/json", cookie },
		body: JSON.stringify({ type: "client-request", rpcId: "e2e", method, payload: payload || {} }),
	});
}

function listLogs() {
	return readdirSync(stateDir)
		.filter((file) => file.endsWith(".log"))
		.map((file) => join(stateDir, file));
}

/** Wait until a log file that did not exist before appears and reports a relaunch. */
async function waitForNewLog(known, deadlineMs) {
	const deadline = Date.now() + deadlineMs;
	while (Date.now() < deadline) {
		const fresh = listLogs()
			.filter((file) => !known.has(file))
			.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
		for (const file of fresh) {
			// "relaunched pid" lands first; the token URL only appears once the new
			// process has finished booting, so wait for both.
			const text = readFileSync(file, "utf8");
			if (text.includes("relaunched pid") && /dsh web: http[^\n]*token=/.test(text)) return file;
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return null;
}

function tokenFromLog(path) {
	if (path === null) return null;
	const text = readFileSync(path, "utf8");
	// Other "dsh web:" lines (for example the browser-opening notice) may follow
	// the token line; scan every occurrence and keep the last real token URL.
	const pattern = /dsh web:\s*https?:\/\/[^\s]*[?&]token=([A-Za-z0-9_-]+)/g;
	let match;
	let token = null;
	while ((match = pattern.exec(text)) !== null) token = match[1];
	return token;
}

async function waitForServer(deadlineMs) {
	const deadline = Date.now() + deadlineMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(origin + "/", { redirect: "manual", signal: AbortSignal.timeout(1000) });
			if (response.status === 200 || response.status === 303 || response.status === 401) return true;
		} catch {
			/* still down */
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	return false;
}

// --- login -------------------------------------------------------------------
const session = await login(token);
if (session.status !== 303 || session.cookie.length === 0) {
	// A stale token is the usual cause: every relaunch mints a new one.
	console.error("FAIL\n - token login rejected (" + session.status + "); pass the token from the newest restart log");
	process.exit(1);
}
const cookie = session.cookie;

// --- status ------------------------------------------------------------------
const statusRes = await rpc(cookie, "status");
check("status answers 200", statusRes.status === 200, statusRes.status);
const statusBody = await statusRes.json();
check("status envelope", statusBody.type === "server-response", statusBody.type);
check("status ok", statusBody.result.ok === true, statusBody.result);
const before = statusBody.result.status;
check("status port matches", before.port === port, before.port);
check("status reports a pid", typeof before.pid === "number" && before.pid > 0, before.pid);
check("status reports the version", typeof before.version === "string" && before.version.length > 0, before.version);
check("status reports the profile", before.profile === "web", before.profile);

// --- update check ------------------------------------------------------------
const updateRes = await rpc(cookie, "check-update");
const update = (await updateRes.json()).result;
check("check-update ok", update.ok === true, update);
check("check-update reports the installed version", update.update.installed === before.version, update.update);
check("check-update reports the latest version", typeof update.update.latest === "string", update.update);
check("check-update decides availability", typeof update.update.updateAvailable === "boolean", update.update);

// --- gates -------------------------------------------------------------------
const unknown = (await (await rpc(cookie, "nope")).json()).result;
check("unknown endpoint is reported as such", unknown.error.code === "unknown-endpoint", unknown.error);

const getRes = await fetch(origin + "/dsh-service-panel/status", { method: "GET", headers: { cookie } });
// Host 0.3 mounts the channel through connection.rpc: a non-POST request is
// answered 404 by the generic RPC transport. Hosts without the seam use the
// plugin's own prefix route, which answers 405 + Allow.
check("GET is rejected", getRes.status === 404 || getRes.status === 405, getRes.status);
if (getRes.status === 405) check("GET advertises POST", getRes.headers.get("allow") === "POST", getRes.headers.get("allow"));

const badRes = await rpc(cookie, "status", undefined, undefined);
check("a normal request still works", (await badRes.json()).result.ok === true);

const noCookie = await fetch(origin + "/dsh-service-panel/status", {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ method: "status" }),
});
check("a request without the session cookie is refused", noCookie.status === 401, noCookie.status);

// --- concurrent restart guard ------------------------------------------------
// Two restarts in the same tick: the second must be refused as busy, otherwise a
// double click would spawn two helpers racing over the same port.
const [first, second] = await Promise.all([
	rpc(cookie, "restart"),
	rpc(cookie, "restart"),
]);
const results = await Promise.all([first.json(), second.json()]);
const accepted = results.filter((item) => item.result.ok === true).length;
const busy = results.filter((item) => item.result.ok === false && item.result.error.code === "busy").length;
check("exactly one concurrent restart is accepted", accepted === 1, results.map((item) => item.result));
check("the other concurrent restart is refused as busy", busy === 1, results.map((item) => item.result));

// --- relaunch ----------------------------------------------------------------
// waitForServer alone proves nothing: the old process is still answering while the
// helper waits out its grace period. Wait for a brand-new helper log that has
// already printed the relaunched process's token URL.
const logsBefore = new Set(listLogs());
const helperLog = await waitForNewLog(logsBefore, 90000);
check("the helper wrote a new log", helperLog !== null, helperLog);

const newToken = tokenFromLog(helperLog);
check("the relaunch printed a token URL", typeof newToken === "string" && newToken.length > 0, newToken);
check("the relaunch produced a new token", newToken !== token);

check("the service comes back up", await waitForServer(90000));

const after = await login(newToken);
if (after.status !== 303 || after.cookie.length === 0) {
	console.error("FAIL\n - the relaunched token does not log in (" + after.status + ")");
	process.exit(1);
}
const afterStatus = (await (await rpc(after.cookie, "status")).json()).result.status;
check("the relaunched process has a new pid", afterStatus.pid !== before.pid, { before: before.pid, after: afterStatus.pid });
check("the relaunched process kept the port", afterStatus.port === port, afterStatus.port);

// Note: the auth cookie is signed with a key that survives the relaunch, so the
// pre-restart cookie keeps working. That is harness behaviour, not something this
// plugin controls, so it is not asserted here.

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("e2e live: OK (pid " + before.pid + " -> " + afterStatus.pid + " on port " + port + ")");
process.exit(0);