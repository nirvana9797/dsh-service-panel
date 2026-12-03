/**
 * dsh-service-panel - host half.
 *
 * Mounts a loopback HTTP channel at /dsh-service-panel with three endpoints:
 *
 *   status        pid / port / uptime / command line of the running harness
 *   check-update  ask npm which version sits behind the tracked dist-tag
 *   restart       exit, then a detached helper installs a requested update and
 *                 relaunches the exact same command line, re-opening the
 *                 browser on the fresh token URL
 *   stop          exit, no relaunch
 *
 * Exit follows the one shutdown path known to work in this tree
 * (dsh-auto-update): answer the RPC first, then exit on a short timer. The
 * helper only waits for the listening socket to close, never for the pid.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isNewerVersion, parseVersion } from "./version.js";

const RPC_CHANNEL_PATH = "/dsh-service-panel";
const MAX_BODY_BYTES = 16 * 1024;
const HELPER_PATH = fileURLToPath(new URL("./relaunch-helper.mjs", import.meta.url));
/** Harness package the update check tracks, and the dist-tag it resolves. */
const PACKAGE_NAME = "@deepseek-ai/dsh";
const DIST_TAG = "latest";
const NPM_TIMEOUT_MS = 90 * 1000;
const PROXY_VARS = [
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"http_proxy",
	"https_proxy",
	"ALL_PROXY",
	"all_proxy",
	"ELECTRON_RUN_AS_NODE",
	"NODE_OPTIONS",
	"NODE_EXTRA_CA_CERTS"
];

export const name = "service-control";
export const inject = ["connection", "webServer"];

/** Read one HTTP request body as UTF-8 text with a hard size cap. */
function readRequestBody(req, limit) {
	return new Promise(function (resolvePromise, rejectPromise) {
		const chunks = [];
		let size = 0;
		req.on("data", function (chunk) {
			size += chunk.length;
			if (size > limit) {
				rejectPromise(new Error("request body too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", function () {
			resolvePromise(Buffer.concat(chunks).toString("utf8"));
		});
		req.on("error", rejectPromise);
	});
}

/**
 * Spawn a detached process and wait for the 'spawn' event, the only proof that
 * the OS actually started it. A spawn failure arrives as an asynchronous
 * 'error' event; reporting success before it fires is how a "restarted" service
 * ends up dead.
 */
function spawnAndConfirm(command, args, options) {
	return new Promise(function (resolvePromise) {
		let child;
		let settled = false;
		const settle = function (error) {
			if (settled) return;
			settled = true;
			resolvePromise({ child: error === null ? child : null, error: error });
		};
		try {
			child = spawn(command, args, options);
		} catch (error) {
			settle(error);
			return;
		}
		child.once("spawn", function () {
			settle(null);
		});
		child.once("error", function (error) {
			settle(error);
		});
	});
}

/** State directory for the helper plan and its logs. */
function stateDir() {
	const base = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
	return join(base, "dsh-service-panel");
}

/** Environment for the relaunched harness: loopback must never go via a proxy. */
function relaunchEnv() {
	const env = Object.assign({}, process.env);
	for (const key of PROXY_VARS) delete env[key];
	env.NO_PROXY = "127.0.0.1,localhost,::1";
	env.no_proxy = env.NO_PROXY;
	return env;
}

/** Best-effort version of the installed harness package. */
function harnessVersion() {
	try {
		const entry = process.argv[1];
		if (typeof entry === "string" && entry.length > 0) {
			const manifest = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"));
			if (typeof manifest.version === "string") return manifest.version;
		}
	} catch {
		/* version is cosmetic */
	}
	return null;
}

//#region update check
/** Directory of the installed harness package, or null outside an npm install. */
function installRoot() {
	const entry = process.argv[1];
	if (typeof entry !== "string" || entry.length === 0) return null;
	try {
		const root = join(dirname(entry), "..");
		return existsSync(join(root, "package.json")) ? root : null;
	} catch {
		return null;
	}
}

/** Run one npm command, resolving with its stdout; rejects on failure or timeout. */
function runNpm(args) {
	return new Promise(function (resolvePromise, rejectPromise) {
		// Windows only resolves npm through the shell. Pass the whole command as one
		// string in that case: an args array plus shell:true is both deprecated and
		// unescaped (DEP0190), and these arguments are fixed literals anyway.
		const command = process.platform === "win32" ? "npm " + args.join(" ") : "npm";
		let child;
		try {
			child = spawn(command, process.platform === "win32" ? [] : args, {
				shell: process.platform === "win32",
				windowsHide: true,
				stdio: ["ignore", "pipe", "pipe"]
			});
		} catch (error) {
			rejectPromise(error);
			return;
		}
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(function () {
			try {
				child.kill();
			} catch {
				/* already gone */
			}
			rejectPromise(new Error("npm " + args[0] + " timed out after " + Math.round(NPM_TIMEOUT_MS / 1000) + "s"));
		}, NPM_TIMEOUT_MS);
		child.stdout.on("data", function (chunk) {
			stdout += chunk;
		});
		child.stderr.on("data", function (chunk) {
			stderr += chunk;
		});
		child.once("error", function (error) {
			clearTimeout(timer);
			rejectPromise(error);
		});
		child.once("close", function (code) {
			clearTimeout(timer);
			if (code === 0) {
				resolvePromise(stdout);
				return;
			}
			const detail = (stderr || stdout || "").trim().slice(-400);
			rejectPromise(new Error("npm " + args.join(" ") + " failed (code " + code + "): " + detail));
		});
	});
}

/** Ask the configured registry which version sits behind the tracked dist-tag. */
async function fetchLatestVersion() {
	const output = await runNpm(["view", PACKAGE_NAME + "@" + DIST_TAG, "version", "--json"]);
	const text = output.trim();
	if (text === "") throw new Error("npm view returned no version for " + PACKAGE_NAME + "@" + DIST_TAG);
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = text;
	}
	const version = typeof parsed === "string" ? parsed : parsed && parsed.version ? parsed.version : null;
	if (typeof version !== "string" || parseVersion(version) === null) {
		throw new Error("unexpected npm view output: " + text.slice(-200));
	}
	return version;
}

/** Compare the installed harness with the registry without installing anything. */
async function checkUpdate() {
	const installed = harnessVersion();
	try {
		const latest = await fetchLatestVersion();
		return {
			ok: true,
			update: {
				installed: installed,
				latest: latest,
				updateAvailable: installed === null ? true : isNewerVersion(latest, installed),
				distTag: DIST_TAG,
				package: PACKAGE_NAME,
				checkedAt: new Date().toISOString()
			}
		};
	} catch (error) {
		return {
			ok: false,
			error: {
				code: "check-failed",
				message: error && error.message ? error.message : String(error),
				details: { installed: installed }
			}
		};
	}
}
//#endregion

/** Value of a CLI flag in the current command line, if present. */
function argvValue(flag) {
	const argv = process.argv;
	for (let index = 0; index < argv.length; index += 1) {
		if (argv[index] === flag && index + 1 < argv.length) return argv[index + 1];
	}
	return null;
}

export function apply(ctx, config) {
	const options = config && typeof config === "object" ? config : {};
	const exitTimeoutMs = Number.isFinite(options.exitTimeoutMs) ? options.exitTimeoutMs : 20000;
	const readyTimeoutMs = Number.isFinite(options.readyTimeoutMs) ? options.readyTimeoutMs : 90000;
	let logger;
	try {
		logger = ctx.logger("service-control");
	} catch {
		logger = { info: console.log, warn: console.warn, error: console.error };
	}
	/** Set once a restart/stop was accepted; blocks a second request. */
	let pending = null;

	/** Advertised origin, e.g. http://127.0.0.1:18082 (never carries the token). */
	function origin() {
		try {
			return ctx.webServer.getOrigin();
		} catch {
			return null;
		}
	}

	function port() {
		const value = origin();
		if (typeof value !== "string") return null;
		try {
			const parsed = new URL(value);
			if (parsed.port !== "") return Number(parsed.port);
			return parsed.protocol === "https:" ? 443 : 80;
		} catch {
			return null;
		}
	}

	function status() {
		return {
			pid: process.pid,
			port: port(),
			origin: origin(),
			version: harnessVersion(),
			node: process.versions.node,
			uptimeSec: Math.round(process.uptime()),
			platform: process.platform,
			cwd: process.cwd(),
			profile: argvValue("--profile"),
			argv: process.argv.slice(1),
			pending: pending
		};
	}

	/**
	 * Terminate the harness process.
	 *
	 * The Host publishes no exit service, so this follows the one shutdown path
	 * that is known to work in this tree (dsh-auto-update): answer the RPC first,
	 * then exit on a short timer so the response is flushed. The relaunch helper
	 * only waits for the listening socket to close, never for the pid.
	 */
	function exitHost(code) {
		setTimeout(function () {
			process.exit(code);
		}, 150);
	}

	/** Write the plan, start the detached helper, then exit the harness. */
	async function restart(payload) {
		const updateVersion = payload && typeof payload.update === "string" && parseVersion(payload.update) !== null
			? payload.update
			: null;
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		if (!existsSync(HELPER_PATH)) {
			return { ok: false, error: { code: "helper-missing", message: "relaunch helper is missing: " + HELPER_PATH, details: {} } };
		}
		const directory = stateDir();
		const stamp = new Date().toISOString().split(":").join("-").split(".").join("-");
		const logPath = join(directory, "restart-" + stamp + ".log");
		const planPath = join(directory, "restart-" + stamp + ".json");
		try {
			mkdirSync(directory, { recursive: true });
			writeFileSync(
				planPath,
				JSON.stringify(
					{
						pid: process.pid,
						node: process.execPath,
						args: process.argv.slice(1),
						cwd: process.cwd(),
						env: relaunchEnv(),
						port: port(),
						log: logPath,
						// The helper installs this version after the process is gone, then
						// relaunches: on Windows npm cannot replace files a live process holds.
						update: updateVersion === null
							? null
							: { package: PACKAGE_NAME, version: updateVersion, distTag: DIST_TAG },
						exitTimeoutMs: exitTimeoutMs,
						readyTimeoutMs: readyTimeoutMs
					},
					null,
					2
				),
				"utf8"
			);
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plan-failed",
					message: "could not write the restart plan: " + (error && error.message ? error.message : String(error)),
					details: {}
				}
			};
		}
		const started = await spawnAndConfirm(process.execPath, [HELPER_PATH, planPath], {
			cwd: directory,
			detached: true,
			stdio: "ignore",
			windowsHide: true
		});
		if (started.error !== null) {
			return {
				ok: false,
				error: {
					code: "helper-spawn-failed",
					message: "could not start the relaunch helper: " + (started.error.message || String(started.error)),
					details: {}
				}
			};
		}
		if (started.child !== null) started.child.unref();
		pending = "restart";
		logger.info("restart requested; plan %s, log %s", planPath, logPath);
		setTimeout(function () {
			exitHost(0);
		}, 700);
		return {
			ok: true,
			action: "restart",
			pid: process.pid,
			port: port(),
			update: updateVersion,
			log: logPath,
			message: updateVersion === null
				? "restarting; the browser will reopen on the new token URL"
				: "installing " + PACKAGE_NAME + "@" + updateVersion + ", then restarting"
		};
	}

	/** Stop the service: graceful exit, nothing is relaunched. */
	function stop() {
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		pending = "stop";
		logger.info("stop requested; shutting the harness down");
		setTimeout(function () {
			exitHost(0);
		}, 500);
		return { ok: true, action: "stop", pid: process.pid, message: "the harness is shutting down" };
	}

	async function handleRpc(method, payload) {
		try {
			switch (method) {
				case "status":
					return { ok: true, status: status() };
				case "check-update":
					return await checkUpdate();
				case "restart":
					return await restart(payload);
				case "stop":
					return stop();
				default:
					return {
						ok: false,
						error: { code: "not-found", message: "unknown service-control endpoint: " + method, details: {} }
					};
			}
		} catch (error) {
			return {
				ok: false,
				error: { code: "internal", message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/** Host/Origin + browser-session fence, using the connection service policy. */
	function rejectUntrusted(req) {
		try {
			const connection = ctx.connection;
			if (connection && typeof connection.requestRejection === "function") return connection.requestRejection(req);
		} catch {
			/* connection unavailable - the route is loopback only */
		}
		return undefined;
	}

	async function handleHttp(req, res) {
		const send = function (code, body) {
			res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
			res.end(JSON.stringify(body));
		};
		const rejection = rejectUntrusted(req);
		if (rejection !== undefined) {
			res.writeHead(rejection, { "content-type": "text/plain; charset=utf-8" });
			res.end(rejection === 401 ? "unauthorized" : "forbidden");
			return;
		}
		if (req.method !== "POST") {
			res.writeHead(405, { "content-type": "text/plain; charset=utf-8", allow: "POST" });
			res.end("method not allowed");
			return;
		}
		let endpoint = "";
		try {
			const pathname = new URL(req.url === undefined ? "/" : req.url, "http://127.0.0.1").pathname;
			if (pathname.startsWith(RPC_CHANNEL_PATH + "/")) {
				endpoint = decodeURIComponent(pathname.slice(RPC_CHANNEL_PATH.length + 1));
			}
		} catch {
			/* malformed url - treated as an unknown endpoint */
		}
		let body;
		try {
			body = JSON.parse(await readRequestBody(req, MAX_BODY_BYTES));
		} catch (error) {
			send(200, {
				type: "server-response",
				rpcId: null,
				result: {
					ok: false,
					error: {
						code: "bad-request",
						message: "request body is not valid JSON: " + (error && error.message ? error.message : String(error)),
						details: {}
					}
				}
			});
			return;
		}
		const rpcId = body && typeof body.rpcId === "string" ? body.rpcId : null;
		const method = body && typeof body.method === "string" && body.method.length > 0 ? body.method : endpoint;
		const payload = body && typeof body.payload === "object" && body.payload !== null ? body.payload : {};
		send(200, { type: "server-response", rpcId: rpcId, result: await handleRpc(method, payload) });
	}

	try {
		const webServer = ctx.webServer;
		ctx.effect(
			function () {
				return webServer.register({
					kind: "prefix",
					path: RPC_CHANNEL_PATH,
					handler: function (req, res) {
						return handleHttp(req, res);
					}
				});
			},
			"service-control: panel channel"
		);
		logger.info("panel channel mounted at %s (pid %d)", RPC_CHANNEL_PATH, process.pid);
	} catch (error) {
		logger.error("failed to register %s route: %s", RPC_CHANNEL_PATH, error && error.message ? error.message : String(error));
	}
}
