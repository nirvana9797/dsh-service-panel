/**
 * A throwaway harness process for the safety-gate tests.
 *
 * It loads the real host half with a fake ctx, drives exactly one RPC through
 * the registered HTTP handler, prints the result, and then behaves like the
 * plugin would: an accepted restart/stop leaves the process on its own, a
 * refusal keeps it alive so the test can inspect what the plugin remembered.
 *
 * Usage: node host-child.mjs <mode>
 *   delay | delay-safety-off | idle | idle-timeout | force | refuse | refuse-stop
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

const mode = process.argv[2];
const stateRoot = mkdtempSync(join(tmpdir(), "dsc-child-"));
// One temp root for every platform's state location, so the child never writes
// into the developer's real profile.
process.env.LOCALAPPDATA = stateRoot;
process.env.XDG_STATE_HOME = stateRoot;
process.env.HOME = stateRoot;
process.env.USERPROFILE = stateRoot;
const { apply } = await import("../../lib/index.js");

/** mode -> the single request this child makes. */
const REQUESTS = {
	delay: { method: "stop", payload: { delayMs: 400 } },
	"delay-safety-off": { method: "stop", payload: { delayMs: 300 } },
	idle: { method: "stop", payload: { waitForIdle: true } },
	"idle-timeout": { method: "stop", payload: { waitForIdle: true } },
	force: { method: "stop", payload: { force: true } },
	refuse: { method: "restart", payload: {} },
	"refuse-stop": { method: "stop", payload: {} },
	"schedule-refuse": { method: "schedule-restart", payload: { delayMs: 600000 } },
	"schedule-stop-refuse": { method: "schedule-restart", payload: { delayMs: 600000 } }
};
const request = REQUESTS[mode];
if (!request) {
	process.stdout.write("UNKNOWN MODE " + mode + "\n");
	process.exit(2);
}

// Only the "idle" mode has nothing in flight; every other mode holds a turn so
// the gate has something to protect.
const agents = mode === "idle" ? [] : [{ session: { id: "sess-1" }, status: "running" }];

let handler = null;
const ctx = {
	logger: () => ({ info() {}, warn() {}, error() {} }),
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
	},
	reflect: {
		get(name) {
			if (name !== "agents") return undefined;
			return { list: () => agents };
		}
	}
};

const config = mode === "idle-timeout" ? { idlePollMs: 30, idleTimeoutMs: 200 } : { idlePollMs: 50 };
if (mode === "delay-safety-off") config.safety = false;
apply(ctx, config);

function call(method, payload) {
	const req = new EventEmitter();
	req.method = "POST";
	req.url = "/dsh-service-panel/" + method;
	req.destroyed = false;
	req.destroy = () => {};
	const res = { statusCode: 0, body: "", writeHead(code) { res.statusCode = code; return res; }, end(chunk) { if (chunk) res.body += String(chunk); } };
	setImmediate(() => {
		req.emit("data", Buffer.from(JSON.stringify({ type: "client-request", rpcId: "r1", method: method, payload: payload }), "utf8"));
		req.emit("end");
	});
	return handler(req, res).then(() => JSON.parse(res.body).result);
}

process.stdout.write("STATE " + stateRoot + "\n");
const result = await call(request.method, request.payload);
process.stdout.write("RESULT " + JSON.stringify(result) + "\n");
if (mode === "schedule-refuse" || mode === "schedule-stop-refuse") {
	const refused = await call(mode === "schedule-refuse" ? "restart" : "stop", {});
	const status = await call("status", {});
	process.stdout.write("REFUSED " + JSON.stringify(refused) + "\n");
	process.stdout.write("STATUS " + JSON.stringify(status.status) + "\n");
	process.exit(0);
}

if (mode === "idle-timeout") {
	// The deadline cancels the stop; read the panel state back to prove the
	// process is still alive and that the cancellation was explained.
	await new Promise((resolve) => setTimeout(resolve, 400));
	const status = await call("status", {});
	process.stdout.write("STATUS " + JSON.stringify(status.status) + "\n");
	process.exit(0);
}
if (mode === "refuse" || mode === "refuse-stop") {
	// A refusal must not schedule anything, so this child stays alive on its own.
	process.exit(0);
}
// Every other mode exits through the plugin's own shutdown path.
