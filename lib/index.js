/**
 * dsh-service-panel - host half.
 *
 * Serves these endpoints over the host's RPC channel at /dsh-service-panel
 * (host 0.3's connection.rpc), or over a panel-owned prefix route with the same
 * path and checks on hosts that do not publish that seam:
 *
 *   status        pid / port / uptime / command line, active work, restart
 *                 history and any scheduled stop
 *   diagnostics   a copy/paste report for issues: versions, resources, state
 *                 and recent history, with no command line or environment
 *   open-logs     open the folder where the harness writes its own logs
 *   check-update  ask npm which version sits behind the tracked dist-tag
 *   check-plugin-update
 *                 the same question for this plugin's own package
 *   plugin-self-update
 *                 update this plugin itself to the newest release, then verify
 *                 the installed manifest; a restart is still required
 *   check-plugin-compat
 *                 which installed plugins declare a DSH range that excludes
 *                 the version the user is about to install
 *   plugin-compat-report
 *                 the whole inventory: every installed plugin, the DSH range it
 *                 declares, and whether that range admits a target version
 *   plugin-version-plan
 *                 what each plugin would need if the harness moved to a target
 *                 version: the newest release that still accepts it
 *   plugin-version-apply
 *                 move one plugin to one exact version, then verify the result
 *   plugin-alternatives
 *                 stand-ins for the plugins a target version rejects: installed
 *                 ones first, then registry packages that accept the target
 *   harness-notes what changed in each published dsh version: the GitHub
 *                 release notes, parsed, newest first and cached
 *   self-check    probe the runtime this panel needs: node, the launch files,
 *                 the state directory, the port, the disk; report, never repair
 *   list-history  restart / stop records, filtered and paged for the panel
 *   list-logs     the harness log folder and this panel's own restart logs
 *   read-log      the tail of one of those logs, picked by id from list-logs
 *   get-prefs     the update channel and an optional pinned version
 *   set-prefs     change either one
 *   schedule-restart
 *                 restart after a delay instead of immediately
 *   cancel-schedule
 *                 drop a scheduled stop or a scheduled restart
 *   get-schedule  the recurring restart ("every day at HH:MM"), if any
 *   set-schedule  store, change or clear it; the spec survives a restart
 *   export-bundle a zip with the report, the self check, history and log
 *                 tails, with every credential masked
 *   rollback      reinstall the harness version the last update replaced
 *   restart       exit, then a detached helper installs a requested update and
 *                 relaunches the exact same command line, serving a local
 *                 progress page that follows the fresh token URL back to the
 *                 previous view
 *   stop          exit, no relaunch - now, after a delay, or once idle
 *   cancel-stop   drop a scheduled stop
 *
 * Two rules shape the whole file:
 *
 *   1. Safety first. A restart or a stop is refused while the harness still has
 *      work the user would lose, unless the request explicitly forces it. The
 *      check reads the agent and job registries through ctx.reflect, so a host
 *      without them still loads this plugin.
 *   2. Minimum privilege. This plugin only ever signals its own pid: the plan
 *      records process.pid and the helper terminates that one pid after the
 *      listening socket closes. No process is scanned, listed, or touched.
 *
 * Exit follows the one shutdown path known to work in this tree
 * (dsh-auto-update): answer the RPC first, then exit on a short timer. The
 * helper only waits for the listening socket to close, never for the pid.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectActivity, describeActivity } from "./activity.js";
import { readAutostart, writeAutostart, autostartFormat } from "./autostart.js";
import { BUNDLE_MAX_LOGS, buildBundle } from "./bundle.js";
import { stateDir as pathsStateDir, logsDir as pathsLogsDir } from "./paths.js";
import { HISTORY_MAX_PAGE, onHistoryWrite, patchEntry, pruneRestartFiles, queryHistory, recordEntry, setPersistErrorHandler, settleHistory, summarizeHistory } from "./history.js";
import { CHANNELS, readPrefs, writePrefs } from "./host-prefs.js";
import { listLogs, readLog, readRestartLogByPath } from "./logs.js";
import { checkPluginCompatibility, pluginCompatibilityReport, optionalService } from "./plugin-compat.js";
import { pluginAlternatives } from "./plugin-alternatives.js";
import { applyPluginVersion, pluginUpgradePlan, resolveVersionViaNpm, updatePanelPlugin } from "./plugin-upgrade.js";
import { harnessReleaseNotes } from "./release-notes.js";
import { reveal } from "./reveal.js";
import { clearSchedule, describeSchedule, nextOccurrence, normalizeSchedule, readSchedule, writeSchedule } from "./schedule.js";
import { runSelfCheck } from "./self-check.js";
import { compareVersions, isNewerVersion, parseVersion } from "./version.js";

const RPC_CHANNEL_PATH = "/dsh-service-panel";
const MAX_BODY_BYTES = 16 * 1024;
/** A slow or vanishing client must not hold a request handler open forever. */
const BODY_TIMEOUT_MS = 15 * 1000;
/** Successful update checks are reused for this long; failures stay retryable. */
const UPDATE_CACHE_MS = 30 * 1000;
/**
 * Status polls arrive every five seconds from an open panel and every ten
 * seconds from a collapsed one, in every tab. The three tiny files below are
 * only written by this plugin, so a window that covers the slowest poll keeps
 * the reads down; every setter clears its memo, so a choice just made is never
 * shown stale.
 */
const STATUS_CACHE_MS = 10 * 1000;
const HELPER_PATH = fileURLToPath(new URL("./relaunch-helper.mjs", import.meta.url));
/** Harness package the update check tracks, and the dist-tag it resolves. */
const PACKAGE_NAME = "@deepseek-ai/dsh";
/** This plugin's own package, so its settings page can report and check itself. */
const PLUGIN_PACKAGE = "dsh-service-panel";
const DIST_TAG = "latest";
const NPM_TIMEOUT_MS = 90 * 1000;
/** Longest tail kept from an npm command's stdout/stderr. */
const NPM_OUTPUT_MAX_CHARS = 400000;
/** Longest accepted view to restore, and the longest accepted stop delay. */
const MAX_RETURN_TO = 512;
const MAX_STOP_DELAY_MS = 60 * 60 * 1000;
/** Bundles kept in the state directory; each one is a few hundred KB. */
const BUNDLE_MAX_KEPT = 5;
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

/** Read one HTTP request body as UTF-8 text with a hard size cap and deadline. */
function readRequestBody(req, limit) {
	return new Promise(function (resolvePromise, rejectPromise) {
		const chunks = [];
		let size = 0;
		let settled = false;
		const finish = function (error, text) {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			req.removeListener("end", onEnd);
			req.removeListener("error", onError);
			req.removeListener("close", onClose);
			if (error !== null) rejectPromise(error);
			else resolvePromise(text);
		};
		const onData = function (chunk) {
			size += chunk.length;
			if (size > limit) {
				const error = new Error("request body too large");
				error.code = "body-too-large";
				req.removeListener("data", onData);
				// Drain instead of destroying: the rejection still has to be answered
				// on this socket, and destroying the request tears down the response.
				if (typeof req.resume === "function") req.resume();
				finish(error, null);
				return;
			}
			chunks.push(chunk);
		};
		const onEnd = function () {
			finish(null, Buffer.concat(chunks).toString("utf8"));
		};
		const onError = function (error) {
			finish(error, null);
		};
		const onClose = function () {
			// 'close' fires on abort as well as on normal completion; a client that
			// vanishes mid-body must not leave the handler waiting forever.
			const error = new Error("request body was not fully received");
			error.code = "body-incomplete";
			finish(error, null);
		};
		const timer = setTimeout(function () {
			const error = new Error("request body timed out after " + Math.round(BODY_TIMEOUT_MS / 1000) + "s");
			error.code = "body-timeout";
			req.removeListener("data", onData);
			if (typeof req.resume === "function") req.resume();
			finish(error, null);
		}, BODY_TIMEOUT_MS);
		req.on("data", onData);
		req.on("end", onEnd);
		req.on("error", onError);
		req.on("close", onClose);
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

/** State directory for the helper plan, its logs, and the restart history. */
function stateDir() {
	return pathsStateDir();
}

/** Directory where the harness writes its own logs. */
function logsDir() {
	return pathsLogsDir();
}

/** Environment for the relaunched harness: loopback must never go via a proxy. */
function relaunchEnv() {
	const env = Object.assign({}, process.env);
	for (const key of PROXY_VARS) delete env[key];
	env.NO_PROXY = "127.0.0.1,localhost,::1";
	env.no_proxy = env.NO_PROXY;
	// Node 22+ can cache compiled bytecode between boots. The plugin tree is the
	// slow part of a restart, so a warm cache on the second and later starts
	// removes repeated parse/compile work without changing any application data.
	try {
		const cacheDir = join(stateDir(), "node-compile-cache");
		mkdirSync(cacheDir, { recursive: true });
		env.NODE_COMPILE_CACHE = cacheDir;
	} catch {
		/* a read-only state directory must not block the relaunch */
	}
	return env;
}

/**
 * The version in one manifest, but only when that manifest belongs to the
 * harness itself.
 *
 * A packaged or desktop runtime does not launch the CLI's bin.js: argv[1] is
 * the application's own entry, and the package.json beside it is the app's
 * manifest with the app's version. Reading that as the harness version would
 * break every comparison built on it (update checks, plugin ranges, rollback),
 * so the name has to match before the version is trusted.
 */
function harnessManifestVersion(manifest) {
	if (!manifest || typeof manifest !== "object" || manifest.name !== PACKAGE_NAME) return null;
	return typeof manifest.version === "string" ? manifest.version : null;
}

/**
 * Best-effort version of the installed harness package. A running process
 * cannot swap its own manifest, so the first read is cached: status polls
 * arrive every few seconds from every open tab and must not re-read the disk.
 * A restart is a new process, which reads the (possibly updated) manifest fresh.
 */
let harnessVersionCache;
function harnessVersion() {
	if (harnessVersionCache !== undefined) return harnessVersionCache;
	harnessVersionCache = null;
	try {
		const entry = process.argv[1];
		if (typeof entry === "string" && entry.length > 0) {
			const manifest = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"));
			const version = harnessManifestVersion(manifest);
			if (version !== null) harnessVersionCache = version;
		}
	} catch {
		/* version is cosmetic */
	}
	if (harnessVersionCache === null) {
		// Packaged/desktop runtimes do not launch from the CLI's bin.js; the
		// app-boot package ships beside the runtime and carries the same version.
		for (const base of [process.argv[1], import.meta.url]) {
			if (typeof base !== "string" || base === "") continue;
			try {
				const require = createRequire(base);
				const resolved = require.resolve("@deepseek-ai/dsh-app-boot");
				const manifest = JSON.parse(readFileSync(join(dirname(resolved), "..", "package.json"), "utf8"));
				if (manifest && manifest.name === "@deepseek-ai/dsh-app-boot" && typeof manifest.version === "string") {
					harnessVersionCache = manifest.version;
					break;
				}
			} catch {
				/* try the next resolution base */
			}
		}
	}
	return harnessVersionCache;
}

/** Best-effort version of this plugin's own package; cached for the same reason. */
let pluginVersionCache;
function pluginVersion() {
	if (pluginVersionCache !== undefined) return pluginVersionCache;
	pluginVersionCache = null;
	try {
		const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
		if (typeof manifest.version === "string") pluginVersionCache = manifest.version;
	} catch {
		/* version is cosmetic */
	}
	return pluginVersionCache;
}

//#region update check
/** Run one npm command, resolving with its stdout; rejects on failure or timeout. */
function runNpm(args) {
	return new Promise(function (resolvePromise, rejectPromise) {
		// Windows only resolves npm through the shell. Pass the whole command as one
		// string in that case: an args array plus shell:true is both deprecated and
		// unescaped (DEP0190), and these arguments are fixed literals anyway.
		const command = process.platform === "win32" ? "npm " + args.join(" ") : "npm";
		let child;
		let settled = false;
		let timer = null;
		const settle = function (error, output) {
			if (settled) return;
			settled = true;
			if (timer !== null) clearTimeout(timer);
			if (error !== null) rejectPromise(error);
			else resolvePromise(output);
		};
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
		timer = setTimeout(function () {
			// On Windows the shell owns npm's node child, so killing the shell alone
			// would leave npm running. Tree-kill only this child we spawned ourselves;
			// no other process is touched. Elsewhere npm is the direct child.
			if (process.platform === "win32" && typeof child.pid === "number") {
				try {
					spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
				} catch {
					/* already gone */
				}
			} else {
				try {
					child.kill();
				} catch {
					/* already gone */
				}
			}
			settle(new Error("npm " + args[0] + " timed out after " + Math.round(NPM_TIMEOUT_MS / 1000) + "s"), null);
		}, NPM_TIMEOUT_MS);
		child.stdout.on("data", function (chunk) {
			stdout = (stdout + chunk).slice(-NPM_OUTPUT_MAX_CHARS);
		});
		child.stderr.on("data", function (chunk) {
			stderr = (stderr + chunk).slice(-NPM_OUTPUT_MAX_CHARS);
		});
		child.once("error", function (error) {
			settle(error, null);
		});
		child.once("close", function (code) {
			if (code === 0) {
				settle(null, stdout);
				return;
			}
			const detail = (stderr || stdout || "").trim().slice(-400);
			settle(new Error("npm " + args.join(" ") + " failed (code " + code + "): " + detail), null);
		});
	});
}

/** Ask the configured registry which version sits behind a dist-tag. */
async function fetchLatestVersion(packageName, distTag) {
	const target = typeof packageName === "string" && packageName !== "" ? packageName : PACKAGE_NAME;
	const tag = typeof distTag === "string" && distTag !== "" ? distTag : DIST_TAG;
	const output = await runNpm(["view", target + "@" + tag, "version", "--json"]);
	const text = output.trim();
	if (text === "") throw new Error("npm view returned no version for " + target + "@" + tag);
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

/**
 * Compare an installed version with the registry without installing anything.
 * Concurrent checks for the same package share one npm run, and a successful
 * result is reused for a short window so several open tabs (or a double click)
 * do not each spawn npm. A failed check is never cached: it stays retryable.
 */
const updateCache = new Map();
const updateInFlight = new Map();
/** Bound the update result cache: entries for old pins must not pile up forever. */
const UPDATE_CACHE_MAX = 100;
async function compareWithRegistry(packageName, installed, options) {
	const tag = options && typeof options.tag === "string" && options.tag !== "" ? options.tag : DIST_TAG;
	const pin = options && typeof options.pin === "string" && options.pin !== "" ? options.pin : null;
	const key = packageName + "|" + tag + "|" + (pin === null ? "-" : pin);
	const cached = updateCache.get(key);
	if (cached && Date.now() - cached.at < UPDATE_CACHE_MS && cached.installed === installed) {
		return cached.result;
	}
	const flying = updateInFlight.get(key);
	if (flying !== undefined) return flying;
	const task = (async function () {
		try {
			// A pinned version outranks the channel: it is an explicit request to sit
			// on (or go back to) exactly that build, so npm is not even asked.
			const latest = pin === null ? await fetchLatestVersion(packageName, tag) : pin;
			const different = installed === null
				? true
				: pin === null
					? isNewerVersion(latest, installed)
					: compareVersions(latest, installed) !== 0;
			return {
				ok: true,
				update: {
					installed: installed,
					latest: latest,
					updateAvailable: different,
					distTag: tag,
					channel: tag,
					pin: pin,
					package: packageName,
					checkedAt: new Date().toISOString()
				}
			};
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "check-failed",
					message: error && error.message ? error.message : String(error),
					details: { installed: installed, distTag: tag }
				}
			};
		}
	})();
	updateInFlight.set(key, task);
	try {
		const result = await task;
		if (result.ok) {
			if (updateCache.size >= UPDATE_CACHE_MAX) {
				const oldest = updateCache.keys().next();
				if (!oldest.done) updateCache.delete(oldest.value);
			}
			updateCache.set(key, { at: Date.now(), installed: installed, result: result });
		}
		return result;
	} finally {
		updateInFlight.delete(key);
	}
}

/** Compare the installed harness with the registry, through the stored channel. */
async function checkUpdate() {
	const prefs = readPrefs();
	return compareWithRegistry(PACKAGE_NAME, harnessVersion(), { tag: prefs.channel, pin: prefs.pin });
}

/** Compare this plugin's own installed version with the registry. */
async function checkPluginUpdate() {
	return compareWithRegistry(PLUGIN_PACKAGE, pluginVersion());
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

/**
 * Reduce a browser-reported location to a safe view to restore: path, query
 * without the token, and hash. The token itself is never accepted from the
 * client - every restart mints a new one - and a protocol-relative or absolute
 * URL is rejected so the helper can never be pointed at another host.
 */
function sanitizeReturnTo(value) {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_RETURN_TO) return null;
	if (value.charAt(0) !== "/" || value.slice(0, 2) === "//") return null;
	let parsed;
	try {
		parsed = new URL(value, "http://127.0.0.1");
	} catch {
		return null;
	}
	const search = new URLSearchParams();
	for (const pair of parsed.searchParams) {
		if (pair[0] === "token") continue;
		search.append(pair[0], pair[1]);
	}
	const query = search.toString();
	const path = parsed.pathname === "" ? "/" : parsed.pathname;
	if (path === "/" && query === "" && parsed.hash === "") return null;
	return path + (query === "" ? "" : "?" + query) + parsed.hash;
}

/** Longest accepted delay for a scheduled stop, 0 when not a number. */
function normalizeDelay(value) {
	const delay = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(delay) || delay <= 0) return 0;
	return Math.min(Math.round(delay), MAX_STOP_DELAY_MS);
}

/** Identifier for one history entry; unique across processes. */
function entryId() {
	return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

/**
 * A short-lived memo for one cheap disk read.
 *
 * Only the polling path uses it; every setter that writes the same file calls
 * clear(), so a choice just made is never shown stale on the next poll.
 */
function memo(ms) {
	let at = 0;
	let value;
	let filled = false;
	return {
		read: function (load) {
			const now = Date.now();
			if (filled && now - at < ms) return value;
			value = load();
			at = now;
			filled = true;
			return value;
		},
		clear: function () {
			filled = false;
			value = undefined;
		}
	};
}

export function apply(ctx, config) {
	const options = config && typeof config === "object" ? config : {};
	const exitTimeoutMs = Number.isFinite(options.exitTimeoutMs) ? options.exitTimeoutMs : 20000;
	const readyTimeoutMs = Number.isFinite(options.readyTimeoutMs) ? options.readyTimeoutMs : 90000;
	/** Safety gate: refuse an interrupting action while work is in flight. */
	const safety = options.safety !== false;
	const idlePollMs = Number.isFinite(options.idlePollMs) && options.idlePollMs > 0 ? options.idlePollMs : 2000;
	const idleTimeoutMs = Number.isFinite(options.idleTimeoutMs) && options.idleTimeoutMs > 0 ? options.idleTimeoutMs : 5 * 60 * 1000;
	let logger;
	try {
		logger = ctx.logger("service-control");
	} catch {
		logger = { info: console.log, warn: console.warn, error: console.error };
	}
	// A lost history entry must be visible: the file is the only record of what
	// happened, and a silent failure leaves the panel disagreeing with the disk.
	setPersistErrorHandler(function (operation, id) {
		logger.warn("could not write history (%s %s); the entry will be lost", operation, id === undefined ? "-" : id);
	});
	/** Set once a restart/stop was accepted; blocks a second request. */
	let pending = null;
	/** The stop waiting on its timer, if any. */
	let scheduledStop = null;
	/** Why the last scheduled stop did not run, shown by the panel. */
	let lastStop = null;
	/** A restart armed for later, if any. */
	let scheduledRestart = null;
	/** Why the last scheduled restart did not run, shown by the panel. */
	let lastScheduledRestart = null;
	/** The recurring restart ("every day at HH:MM"), armed from disk at boot. */
	let recurringRestart = null;
	/** Status polls must not re-read the same three small files every few seconds. */
	const prefsMemo = memo(STATUS_CACHE_MS);
	const scheduleMemo = memo(STATUS_CACHE_MS);
	const autostartMemo = memo(STATUS_CACHE_MS);
	// summarizeHistory() parses the whole history file on every status poll; the memo
	// drops its copy whenever a history write lands (onHistoryWrite).
	const historyMemo = memo(STATUS_CACHE_MS);
	onHistoryWrite(function () { historyMemo.clear(); });

	// Settle whatever the previous process left behind and surface a repeated
	// failure at boot, where a user looking at a dead panel will see it.
	try {
		// The process that wrote these entries is gone, so this is the one moment a
		// pending restart or scheduled stop can be judged without a live helper.
		// status() may settle a restart later when its helper has finally stopped.
		settleHistory();
		// A machine that restarts rarely still needs its old restart logs trimmed;
		// this is also the first moment the previous log is no longer being written.
		pruneRestartFiles(stateDir());
		// A schedule the user set for 03:00 has to survive a restart, so the spec
		// lives on disk and is re-armed here, before the panel can be asked for it.
		armRecurringRestart(readSchedule(stateDir()));
		const history = summarizeHistory();
		if (history.failureStreak >= 2 && history.diagnosis !== null) {
			logger.warn("the last %d restart(s) failed: %s", history.failureStreak, history.diagnosis.hint);
		}
	} catch (error) {
		logger.warn("could not read the restart history: %s", error && error.message ? error.message : String(error));
	}

	// Process-local resource sampling: cpuUsage is a delta between two calls, so
	// the previous sample is kept here. Nothing outside this process is read.
	let cpuSample = process.cpuUsage();
	let cpuSampleAt = Date.now();
	let lastCpuPercent = 0;
	function sampleCpuPercent() {
		const now = Date.now();
		const elapsed = now - cpuSampleAt;
		// Both the panel and the settings page poll status; a window under half a
		// second is too noisy to report, so the previous figure is kept.
		if (elapsed < 500) return lastCpuPercent;
		const usage = process.cpuUsage(cpuSample);
		cpuSample = process.cpuUsage();
		cpuSampleAt = now;
		const percent = ((usage.user + usage.system) / 1000 / elapsed) * 100;
		lastCpuPercent = Math.max(0, Math.round(percent * 10) / 10);
		return lastCpuPercent;
	}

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
		// A restart entry is written by the old process and settled by the new one.
		// The first boot usually happens while the helper is still finalising its
		// log, so retry an incomplete restart on the status poll. Only re-settle
		// while an unsettled restart is actually visible: a healthy history must
		// not cost a second read (and possible write) on every poll. Stop entries
		// are deliberately excluded: their timer may still be live.
		let history = historyMemo.read(summarizeHistory);
		const unsettled = history.entries.some(function (entry) {
			return entry.action === "restart" && entry.outcome === null;
		});
		if (unsettled) {
			try {
				settleHistory({ restartsOnly: true });
				history = historyMemo.read(summarizeHistory);
			} catch {
				/* history is diagnostic only */
			}
		}
		return {
			pid: process.pid,
			port: port(),
			origin: origin(),
			version: harnessVersion(),
			// This panel's own version, shown next to the star links in settings.
			pluginVersion: pluginVersion(),
			node: process.versions.node,
			uptimeSec: Math.round(process.uptime()),
			// This process's own footprint, so the panel can show when a restart
			// would actually help.
			resources: (function () {
				const memory = process.memoryUsage();
				return {
					rssBytes: memory.rss,
					heapUsedBytes: memory.heapUsed,
					heapTotalBytes: memory.heapTotal,
					cpuPercent: sampleCpuPercent(),
					sampledAt: new Date().toISOString()
				};
			})(),
			platform: process.platform,
			cwd: process.cwd(),
			// Where the harness itself writes startup logs; the settings page can
			// open this folder without guessing a path in the browser.
			logsPath: logsDir(),
			profile: argvValue("--profile"),
			// The command line can carry tokens; diagnostics omits it and status has
			// no consumer that needs it, so keep it out of this public payload.
			argv: [],
			pending: pending,
			// Active work, so the panel can explain a refusal before the user asks.
			activity: collectActivity(ctx),
			// Restart history and the diagnosis of the last failure.
			history: history,
			scheduledStop: scheduledStop === null
				? null
				: {
					dueAt: scheduledStop.dueAt,
					mode: scheduledStop.mode,
					waitForIdle: scheduledStop.mode === "idle",
					force: scheduledStop.force,
					trigger: scheduledStop.trigger
				},
			lastStop: lastStop,
			// A restart can be armed for later, the same way a stop can.
			scheduledRestart: scheduledRestart === null
				? null
				: {
					dueAt: scheduledRestart.dueAt,
					force: scheduledRestart.force,
					trigger: scheduledRestart.trigger
				},
			// Why the last scheduled restart did not run, so a timer that gave way
			// to live work is explained instead of silently vanishing.
			lastScheduledRestart: lastScheduledRestart,
			// The recurring restart on disk, plus the next time it will fire.
			recurring: scheduleView(),
			// The version the last update replaced, so a bad build can be undone
			// without the user remembering what was installed before.
			rollback: rollbackInfo(history),
			// The update channel and version pin, the two host-side preferences.
			prefs: prefsMemo.read(readPrefs),
			// The dist-tags this host offers, so the panel never hardcodes a list
			// that npm may no longer publish.
			channels: CHANNELS,
			// Whether this machine starts the harness on login, read from the one
			// shortcut file this plugin owns.
			autostart: autostartMemo.read(readAutostart),
			safety: {
				enabled: safety,
				idlePollMs: idlePollMs,
				idleTimeoutMs: idleTimeoutMs,
				maxStopDelayMs: MAX_STOP_DELAY_MS
			}
		};
	}

	/**
	 * A copy/paste report for a bug report. Deliberately leaves out argv and the
	 * environment: argv can carry a token or a private path, and an issue is public.
	 * Everything else is the same state the panel renders, so support sees what the
	 * user sees. A caller that already holds a fresh status (the bundle export)
	 * passes it in so the state is not collected twice.
	 */
	function diagnostics(liveStatus) {
		const live = liveStatus === undefined || liveStatus === null ? status() : liveStatus;
		const lines = [
			"dsh-service-panel diagnostics",
			"generated: " + new Date().toISOString(),
			"plugin: " + (live.pluginVersion === null ? "unknown" : live.pluginVersion),
			"harness: " + (live.version === null ? "unknown" : live.version),
			"node: " + live.node,
			"platform: " + live.platform + " " + process.arch,
			"pid: " + live.pid,
			"port: " + (live.port === null ? "-" : live.port),
			"origin: " + (live.origin === null ? "-" : live.origin),
			"uptimeSec: " + live.uptimeSec,
			"profile: " + (live.profile === null ? "-" : live.profile),
			"cwd: " + live.cwd,
			"logs: " + live.logsPath,
			"memory: rss=" + live.resources.rssBytes + " heapUsed=" + live.resources.heapUsedBytes + " heapTotal=" + live.resources.heapTotalBytes,
			"cpuPercent: " + live.resources.cpuPercent,
			"autostart: " + JSON.stringify({ supported: live.autostart.supported, format: live.autostart.format, enabled: live.autostart.enabled, openBrowser: live.autostart.openBrowser, path: live.autostart.path }),
			"safety: " + JSON.stringify(live.safety),
			"pending: " + (live.pending === null ? "none" : JSON.stringify(live.pending)),
			"activity: " + JSON.stringify(live.activity),
			"scheduledStop: " + (live.scheduledStop === null ? "none" : JSON.stringify(live.scheduledStop)),
			"lastStop: " + (live.lastStop === null ? "none" : JSON.stringify(live.lastStop)),
			"scheduledRestart: " + (live.scheduledRestart === null ? "none" : JSON.stringify(live.scheduledRestart)),
			"recurring: " + JSON.stringify(live.recurring),
			"rollback: " + (live.rollback.available ? live.rollback.version : "none"),
			"prefs: " + JSON.stringify(live.prefs),
			"history:"
		];
		for (const entry of live.history.entries) lines.push("- " + JSON.stringify(entry));
		if (live.history.diagnosis !== null) lines.push("diagnosis: " + JSON.stringify(live.history.diagnosis));
		// The report is for a human; these are the one or two things they can
		// actually do about it, each with the reason it was suggested. They ride
		// along in the pasted text so an issue carries the advice with the state.
		const suggestions = suggestionsFor(live);
		lines.push("suggestions:");
		if (suggestions.length === 0) lines.push("- none");
		for (const item of suggestions) {
			lines.push("- [" + item.action + "] " + item.message + " — " + item.hint + (item.log === null ? "" : " (" + item.log + ")"));
		}
		return {
			text: lines.join("\n") + "\n",
			filename: "dsh-service-panel-diagnostics.txt",
			suggestions: suggestions
		};
	}

	/**
	 * The harness version the newest update replaced, when that is still a
	 * different build than the one running. Only the history knows this, so it is
	 * derived from the entries the panel already keeps instead of a second file.
	 */
	function rollbackInfo(history) {
		let summary = history;
		if (summary === null || summary === undefined || !Array.isArray(summary.updates)) {
			try {
				summary = summarizeHistory();
			} catch {
				summary = null;
			}
		}
		if (summary === null) return { available: false, version: null, at: null, replaced: null };
		const current = harnessVersion();
		for (const pair of summary.updates) {
			const previous = pair.fromVersion;
			if (typeof previous !== "string" || parseVersion(previous) === null) continue;
			// Nothing to roll back to when the update never changed the version.
			if (previous === current) continue;
			return { available: true, version: previous, at: pair.at, replaced: pair.update };
		}
		return { available: false, version: null, at: null, replaced: null };
	}

	/**
	 * Turn the current state into a short list of things the user can do next.
	 * Every entry names one action this panel can perform itself plus the reason
	 * it is suggested, so a failure becomes a button instead of a paragraph.
	 */
	function suggestionsFor(live) {
		const list = [];
		const history = live.history === null || live.history === undefined ? null : live.history;
		const diagnosis = history === null ? null : history.diagnosis;
		const lastRestart = history === null ? null : history.lastRestart;
		if (diagnosis !== null && diagnosis !== undefined) {
			list.push({
				code: diagnosis.code,
				message: diagnosis.message,
				hint: diagnosis.hint,
				action: "read-log",
				log: lastRestart !== null && lastRestart !== undefined && typeof lastRestart.log === "string" ? lastRestart.log : null
			});
		}
		if (history !== null && history.failureStreak >= 2) {
			list.push({
				code: "repeated-failures",
				message: "the last " + history.failureStreak + " restarts failed",
				hint: "read the newest restart log before trying again",
				action: "open-logs",
				log: null
			});
		}
		if (live.rollback !== null && live.rollback !== undefined && live.rollback.available) {
			list.push({
				code: "rollback-available",
				message: "the previous harness version " + live.rollback.version + " can be reinstalled",
				hint: "roll back if this build misbehaves",
				action: "rollback",
				log: null
			});
		}
		if (live.prefs !== null && live.prefs !== undefined && live.prefs.pin !== null && live.prefs.pin !== undefined) {
			list.push({
				code: "version-pinned",
				message: "updates are pinned to " + live.prefs.pin,
				hint: "clear the pin to follow the " + live.prefs.channel + " channel again",
				action: "clear-pin",
				log: null
			});
		}
		return list;
	}

	/**
	 * Open the folder where the harness writes its own logs. The folder is fixed
	 * on the host, never taken from the request, so this cannot be used to open
	 * an arbitrary directory.
	 */
	async function openLogs() {
		const directory = logsDir();
		try {
			mkdirSync(directory, { recursive: true });
		} catch (error) {
			const message = error && error.message ? error.message : String(error);
			return {
				ok: false,
				error: { code: "open-failed", message: "could not create the log directory: " + message, details: { path: directory } }
			};
		}
		const result = await reveal(directory);
		if (result.ok !== true) {
			return {
				ok: false,
				error: { code: "open-failed", message: "could not open the log directory: " + result.message, details: { path: directory } }
			};
		}
		logger.info("log directory opened: %s", directory);
		return { ok: true, action: "open-logs", path: directory };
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

	/** Refusal payload for an action the safety gate stopped. */
	function refuse(action, activity) {
		const summary = describeActivity(activity);
		return {
			ok: false,
			error: {
				code: "active-work",
				message: "refusing to " + action + ": " + summary + " still running",
				details: {
					action: action,
					agents: activity.agents,
					jobs: activity.jobs,
					sources: activity.sources,
					// The two ways forward, so the panel never has to guess them.
					hint: "wait for the work to finish, or repeat the request with force: true"
				}
			}
		};
	}

	/** Record a refused or failed attempt so the diagnosis has evidence. */
	function recordFailure(action, trigger, code, detail, extra) {
		try {
			const now = new Date().toISOString();
			recordEntry(
				Object.assign(
					{
						id: entryId(),
						at: now,
						action: action,
						trigger: trigger,
						ok: false,
						errorCode: code,
						detail: detail === undefined ? null : detail,
						port: port(),
						version: harnessVersion(),
						// A refused request never becomes a helper run. Record it as
						// finished so the panel never shows it as still in progress.
						outcome: code === "active-work" ? "cancelled" : "failed",
						settledAt: now
					},
					extra || {}
				)
			);
		} catch {
			/* history is diagnostic only; never fail the action over it */
		}
	}

	function triggerOf(payload) {
		if (payload && payload.trigger === "watchdog") return "watchdog";
		if (payload && payload.trigger === "schedule") return "schedule";
		return "manual";
	}

	/** Write the plan, start the detached helper, then exit the harness. */
	async function restart(payload) {
		const trigger = triggerOf(payload);
		const force = payload && payload.force === true;
		const returnTo = sanitizeReturnTo(payload && payload.returnTo);
		// When a timer fired this restart, the history entry keeps the time it
		// was due, so a 03:00 recurring restart is not mistaken for a manual one.
		const dueAt = payload && typeof payload.dueAt === "string" && payload.dueAt !== "" ? payload.dueAt : null;
		const updateVersion = payload && typeof payload.update === "string" && parseVersion(payload.update) !== null
			? payload.update
			: null;
		// What an update replaces, recorded with the entry so a bad build can be
		// rolled back without the user remembering the version before it.
		const fromVersion = updateVersion === null ? null : harnessVersion();
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		const activity = collectActivity(ctx);
		if (safety && activity.active && !force) {
			recordFailure("restart", trigger, "active-work", describeActivity(activity));
			logger.warn("restart refused: %s", describeActivity(activity));
			return refuse("restart", activity);
		}
		if (!existsSync(HELPER_PATH)) {
			recordFailure("restart", trigger, "helper-missing", HELPER_PATH);
			return { ok: false, error: { code: "helper-missing", message: "relaunch helper is missing: " + HELPER_PATH, details: {} } };
		}
		const directory = stateDir();
		const stamp = new Date().toISOString().split(":").join("-").split(".").join("-");
		const logPath = join(directory, "restart-" + stamp + ".log");
		const planPath = join(directory, "restart-" + stamp + ".json");
		try {
			mkdirSync(directory, { recursive: true, mode: 0o700 });
			pruneRestartFiles(directory);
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
						// Path + query + hash of the view the user was on, so the
						// relaunched browser tab lands back where it was.
						returnTo: returnTo,
						// The helper installs this version after the process is gone, then
						// relaunches: on Windows npm cannot replace files a live process holds.
						update: updateVersion === null
							? null
							: { package: PACKAGE_NAME, version: updateVersion, distTag: DIST_TAG },
						// What to put back if the new version never becomes ready. The
						// helper rolls back at most once, so a bad install cannot loop.
						rollback: updateVersion === null || fromVersion === null || fromVersion === updateVersion
							? null
							: { package: PACKAGE_NAME, version: fromVersion },
						exitTimeoutMs: exitTimeoutMs,
						readyTimeoutMs: readyTimeoutMs
					},
					null,
					2
				),
				{ encoding: "utf8", mode: 0o600 }
			);
		} catch (error) {
			// A partial plan can still contain part of the environment copy.
			try {
				rmSync(planPath, { force: true });
			} catch {
				/* pruning removes it later */
			}
			const message = error && error.message ? error.message : String(error);
			recordFailure("restart", trigger, "plan-failed", message);
			return {
				ok: false,
				error: {
					code: "plan-failed",
					message: "could not write the restart plan: " + message,
					details: {}
				}
			};
		}
		// Reserve the transition before yielding to the spawn. The spawn event is
		// asynchronous, so a second request arriving in that window would otherwise
		// pass the busy check and start a second helper against the same process.
		pending = "restart";
		const started = await spawnAndConfirm(process.execPath, [HELPER_PATH, planPath], {
			cwd: directory,
			detached: true,
			stdio: "ignore",
			windowsHide: true
		});
		if (started.error !== null) {
			pending = null;
			// The plan embeds a copy of the environment, secrets included. If the
			// helper never starts, do not leave that copy behind for the pruning pass.
			try {
				rmSync(planPath, { force: true });
			} catch {
				/* pruning removes it later */
			}
			const message = started.error.message || String(started.error);
			recordFailure("restart", trigger, "helper-spawn-failed", message);
			return {
				ok: false,
				error: {
					code: "helper-spawn-failed",
					message: "could not start the relaunch helper: " + message,
					details: {}
				}
			};
		}
		// A manual restart supersedes an armed one only once the helper actually
		// started: a refusal or a failed spawn must leave the user's timer as it was.
		clearScheduledRestart();
		const helperPid = started.child !== null && typeof started.child.pid === "number" ? started.child.pid : null;
		if (started.child !== null) started.child.unref();
		try {
			recordEntry({
				id: entryId(),
				at: new Date().toISOString(),
				action: "restart",
				trigger: trigger,
				ok: true,
				forced: force,
				port: port(),
				version: harnessVersion(),
				returnTo: returnTo,
				dueAt: dueAt,
				update: updateVersion,
				fromVersion: fromVersion,
				log: logPath,
				// Kept out of the public projection, but enough for the next boot to
				// know the helper may still be writing its log.
				helperPid: helperPid
			});
		} catch {
			/* history is diagnostic only */
		}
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
			forced: force,
			returnTo: returnTo,
			log: logPath,
			message: updateVersion === null
				? "restarting; the browser will reopen on the new token URL"
				: "installing " + PACKAGE_NAME + "@" + updateVersion + ", then restarting"
		};
	}

	/** Leave the process now, through the one shutdown path that works. */
	function stopNow(trigger, forced) {
		pending = "stop";
		logger.info("stop requested; shutting the harness down");
		try {
			recordEntry({
				id: entryId(),
				at: new Date().toISOString(),
				action: "stop",
				trigger: trigger,
				ok: true,
				forced: forced,
				port: port(),
				version: harnessVersion()
			});
		} catch {
			/* history is diagnostic only */
		}
		setTimeout(function () {
			exitHost(0);
		}, 500);
		return { ok: true, action: "stop", pid: process.pid, message: "the harness is shutting down" };
	}

	/** Re-arm the stop timer, or give up when the deadline passed. */
	function fireStop() {
		const current = scheduledStop;
		if (current === null) return;
		const activity = collectActivity(ctx);
		if (activity.active && !current.force && (current.mode === "idle" || safety)) {
			if (current.mode === "idle" && Date.now() < current.deadline) {
				current.timer = setTimeout(fireStop, idlePollMs);
				return;
			}
			const summary = describeActivity(activity);
			scheduledStop = null;
			pending = null;
			lastStop = { at: new Date().toISOString(), outcome: "deferred", detail: "active-work", message: "stop cancelled: " + summary + " still running" };
			try {
				patchEntry(current.id, { outcome: "cancelled", detail: "active-work", settledAt: new Date().toISOString() });
			} catch {
				/* history is diagnostic only */
			}
			logger.warn("scheduled stop cancelled: %s", summary);
			return;
		}
		scheduledStop = null;
		pending = "stop";
		try {
			patchEntry(current.id, { firedAt: new Date().toISOString(), detail: activity.active ? "forced" : null });
		} catch {
			/* history is diagnostic only */
		}
		logger.info("scheduled stop fired");
		setTimeout(function () {
			exitHost(0);
		}, 500);
	}

	/**
	 * Stop the service: graceful exit, nothing is relaunched. `delayMs` waits
	 * before leaving; `waitForIdle` polls the activity probe and leaves as soon
	 * as the harness has nothing in flight, up to the idle timeout.
	 */
	function stop(payload) {
		const trigger = triggerOf(payload);
		const force = payload && payload.force === true;
		const waitForIdle = payload && payload.waitForIdle === true;
		// "Not supplied" and "supplied but unusable" must not both collapse into
		// zero: a negative or malformed delay would otherwise stop the service at once.
		const rawDelay = payload && payload.delayMs !== undefined && payload.delayMs !== null ? Number(payload.delayMs) : null;
		if (rawDelay !== null && (!Number.isFinite(rawDelay) || rawDelay < 0)) {
			return { ok: false, error: { code: "invalid-delay", message: "delayMs must be a non-negative number of milliseconds", details: {} } };
		}
		const delayMs = normalizeDelay(rawDelay === null ? undefined : rawDelay);
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		const activity = collectActivity(ctx);
		if (safety && activity.active && !force && !waitForIdle && delayMs === 0) {
			recordFailure("stop", trigger, "active-work", describeActivity(activity));
			logger.warn("stop refused: %s", describeActivity(activity));
			return refuse("stop", activity);
		}
		// A manual stop supersedes an armed restart only once the gate allows it:
		// a refusal must leave the user's timer exactly as it was.
		clearScheduledRestart();
		if (!waitForIdle && delayMs === 0) return stopNow(trigger, force);

		const id = entryId();
		const mode = waitForIdle ? "idle" : "delay";
		const dueAt = mode === "delay" ? new Date(Date.now() + delayMs).toISOString() : null;
		try {
			recordEntry({
				id: id,
				at: new Date().toISOString(),
				action: "stop",
				trigger: trigger,
				ok: true,
				forced: force,
				mode: mode,
				dueAt: dueAt,
				port: port(),
				version: harnessVersion()
			});
		} catch {
			/* history is diagnostic only */
		}
		pending = "stop-scheduled";
		scheduledStop = {
			id: id,
			mode: mode,
			force: force,
			trigger: trigger,
			dueAt: dueAt,
			deadline: Date.now() + idleTimeoutMs,
			timer: null
		};
		const current = scheduledStop;
		current.timer = setTimeout(fireStop, mode === "delay" ? delayMs : idlePollMs);
		logger.info("stop scheduled (%s); %s", mode, dueAt === null ? "as soon as the harness is idle" : "at " + dueAt);
		return {
			ok: true,
			action: "stop",
			scheduled: true,
			mode: mode,
			dueAt: dueAt,
			waitForIdle: waitForIdle,
			pid: process.pid,
			message: mode === "idle"
				? "the harness will stop as soon as its work is finished"
				: "the harness will stop in " + Math.round(delayMs / 1000) + "s"
		};
	}

	/** Drop a scheduled stop and leave the harness running. */
	function cancelStop() {
		if (scheduledStop === null) {
			return { ok: false, error: { code: "nothing-scheduled", message: "no stop is scheduled", details: {} } };
		}
		const current = scheduledStop;
		if (current.timer !== null) clearTimeout(current.timer);
		scheduledStop = null;
		pending = null;
		lastStop = { at: new Date().toISOString(), outcome: "cancelled", detail: null, message: "the scheduled stop was cancelled" };
		try {
			patchEntry(current.id, { outcome: "cancelled", detail: null, settledAt: new Date().toISOString() });
		} catch {
			/* history is diagnostic only */
		}
		logger.info("scheduled stop cancelled by the user");
		return { ok: true, action: "cancel-stop", pid: process.pid, message: "the scheduled stop was cancelled" };
	}

	/** Drop an armed restart without running it. */
	function clearScheduledRestart() {
		if (scheduledRestart === null) return;
		if (scheduledRestart.timer !== null) clearTimeout(scheduledRestart.timer);
		scheduledRestart = null;
	}

	/**
	 * Arm a restart for later. The timer runs the same code path a manual restart
	 * does, so history, the safety gate and the view restore all behave the same;
	 * only the trigger differs. Landing on live work cancels it, exactly like a
	 * scheduled stop: a timer must never silently override the safety gate.
	 */
	function scheduleRestart(payload) {
		// A timer the user armed is neither a manual click nor the watchdog:
		// history and the last-restart line must say 定时 / scheduled.
		const trigger = "schedule";
		const force = payload && payload.force === true;
		const hasDelay = Boolean(payload) && payload.delayMs !== undefined;
		const delayMs = hasDelay ? normalizeDelay(payload.delayMs) : 60 * 1000;
		if (hasDelay && delayMs === 0) {
			return { ok: false, error: { code: "invalid-delay", message: "delayMs must be a positive number of milliseconds", details: {} } };
		}
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		if (scheduledRestart !== null || scheduledStop !== null) {
			return {
				ok: false,
				error: { code: "already-scheduled", message: "an action is already scheduled", details: {} }
			};
		}
		const returnTo = sanitizeReturnTo(payload && payload.returnTo);
		const dueAt = new Date(Date.now() + delayMs).toISOString();
		const current = {
			id: entryId(),
			dueAt: dueAt,
			force: force,
			trigger: trigger,
			returnTo: returnTo,
			timer: null
		};
		current.timer = setTimeout(function () {
			fireRestart(current);
		}, delayMs);
		scheduledRestart = current;
		logger.info("restart scheduled for %s", dueAt);
		return {
			ok: true,
			action: "schedule-restart",
			scheduled: true,
			dueAt: dueAt,
			pid: process.pid,
			message: "the harness will restart in " + Math.round(delayMs / 1000) + "s"
		};
	}

	/** The restart timer fired: hand over to the normal restart path. */
	function fireRestart(current) {
		if (scheduledRestart === null || scheduledRestart.id !== current.id) return;
		scheduledRestart = null;
		const activity = collectActivity(ctx);
		if (safety && activity.active && !current.force) {
			const summary = describeActivity(activity);
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "cancelled",
				reason: "active-work",
				message: "scheduled restart cancelled: " + summary + " still running"
			};
			logger.warn("scheduled restart cancelled: %s", summary);
			return;
		}
		logger.info("scheduled restart fired");
		Promise.resolve(restart({ trigger: current.trigger, force: current.force, returnTo: current.returnTo, dueAt: current.dueAt })).then(function (result) {
			if (result && result.ok === true) return;
			const message = result && result.error && result.error.message ? result.error.message : "the scheduled restart did not start";
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "failed",
				reason: "error",
				message: "scheduled restart failed: " + message
			};
			logger.error("scheduled restart failed: %s", message);
		}).catch(function (error) {
			const message = error && error.message ? error.message : String(error);
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "failed",
				reason: "error",
				message: "scheduled restart failed: " + message
			};
			logger.error("scheduled restart failed: %s", message);
		});
	}

	/** Drop whatever is scheduled, stop or restart, and leave the harness running. */
	function cancelSchedule() {
		if (scheduledStop !== null) return cancelStop();
		if (scheduledRestart === null) {
			return { ok: false, error: { code: "nothing-scheduled", message: "nothing is scheduled", details: {} } };
		}
		clearScheduledRestart();
		lastScheduledRestart = {
			at: new Date().toISOString(),
			outcome: "cancelled",
			reason: "user",
			message: "the scheduled restart was cancelled"
		};
		logger.info("scheduled restart cancelled by the user");
		return { ok: true, action: "cancel-schedule", pid: process.pid, message: "the scheduled restart was cancelled" };
	}

	/**
	 * Push the armed restart ten minutes (or payload.delayMs) later. A one-shot
	 * keeps its identity and options; a recurring schedule shifts only this
	 * occurrence — the stored spec and every later occurrence stay untouched.
	 */
	function postponeRestart(payload) {
		if (pending !== null) {
			return { ok: false, error: { code: "busy", message: "a " + pending + " is already in progress", details: {} } };
		}
		const raw = payload && payload.delayMs !== undefined ? payload.delayMs : 10 * 60 * 1000;
		const delayMs = normalizeDelay(raw);
		if (delayMs === 0) {
			return { ok: false, error: { code: "invalid-delay", message: "delayMs must be a positive number of milliseconds", details: {} } };
		}
		if (scheduledRestart !== null) {
			const current = scheduledRestart;
			if (current.timer !== null) clearTimeout(current.timer);
			current.dueAt = new Date(Date.parse(current.dueAt) + delayMs).toISOString();
			current.timer = setTimeout(function () {
				fireRestart(current);
			}, Math.max(0, Date.parse(current.dueAt) - Date.now()));
			logger.info("scheduled restart postponed to %s", current.dueAt);
			return { ok: true, action: "postpone-restart", dueAt: current.dueAt, pid: process.pid, message: "the scheduled restart was postponed" };
		}
		if (recurringRestart !== null) {
			const current = recurringRestart;
			if (current.timer !== null) clearTimeout(current.timer);
			current.nextAt = new Date(Date.parse(current.nextAt) + delayMs).toISOString();
			current.timer = setTimeout(function () {
				fireRecurringRestart(current);
			}, Math.max(0, Date.parse(current.nextAt) - Date.now()));
			if (typeof current.timer.unref === "function") current.timer.unref();
			logger.info("recurring restart occurrence postponed to %s", current.nextAt);
			return { ok: true, action: "postpone-restart", nextAt: current.nextAt, pid: process.pid, message: "the next recurring restart was postponed" };
		}
		return { ok: false, error: { code: "nothing-scheduled", message: "nothing is scheduled", details: {} } };
	}

	/**
	 * Reinstall the version the last update replaced. It goes through the normal
	 * restart path, so the same safety gate, helper and view restore apply; only
	 * the target version differs.
	 */
	/** What the recurring restart looks like from the outside. */
	function scheduleView() {
		const stored = scheduleMemo.read(function () {
			return readSchedule(stateDir());
		});
		const armed = recurringRestart;
		return {
			schedule: stored,
			nextAt: armed === null ? null : armed.nextAt,
			description: stored === null ? null : describeSchedule(stored),
			armed: armed !== null
		};
	}

	/**
	 * Arm the recurring restart from its stored spec. The timer is unref'd: the
	 * web server keeps this process alive anyway, and a timer a day away must not
	 * hold a test process open.
	 */
	function armRecurringRestart(spec) {
		if (recurringRestart !== null && recurringRestart.timer !== null) clearTimeout(recurringRestart.timer);
		recurringRestart = null;
		if (spec === null) return null;
		const next = nextOccurrence(spec, new Date());
		if (next === null) return null;
		const current = { spec: spec, nextAt: next.toISOString(), timer: null };
		current.timer = setTimeout(function () {
			fireRecurringRestart(current);
		}, Math.max(0, next.getTime() - Date.now()));
		if (typeof current.timer.unref === "function") current.timer.unref();
		recurringRestart = current;
		return current;
	}

	/**
	 * Run the recurring restart, re-arming the next occurrence first: a restart
	 * that is refused (live work, another action in flight) must not silently end
	 * the schedule the user set.
	 */
	function fireRecurringRestart(current) {
		if (recurringRestart !== current) return;
		armRecurringRestart(current.spec);
		const activity = collectActivity(ctx);
		if (safety && activity.active === true) {
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "cancelled",
				reason: "active-work",
				message: "the recurring restart was skipped: " + describeActivity(activity) + " still running"
			};
			logger.warn("recurring restart skipped: %s", describeActivity(activity));
			return;
		}
		logger.info("recurring restart fired: %s", describeSchedule(current.spec));
		Promise.resolve(restart({ trigger: "schedule", force: false, returnTo: null, dueAt: current.nextAt })).then(function (result) {
			if (result && result.ok === true) return;
			const message = result && result.error && result.error.message ? result.error.message : "the recurring restart did not start";
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "failed",
				reason: "error",
				message: "recurring restart failed: " + message
			};
			logger.error("recurring restart failed: %s", message);
		}).catch(function (error) {
			const message = error && error.message ? error.message : String(error);
			lastScheduledRestart = {
				at: new Date().toISOString(),
				outcome: "failed",
				reason: "error",
				message: "recurring restart failed: " + message
			};
			logger.error("recurring restart failed: %s", message);
		});
	}

	/** The stored recurring restart, plus the next time it will run. */
	function getSchedule() {
		return { ok: true, action: "get-schedule", ...scheduleView() };
	}

	/**
	 * Store, change or clear the recurring restart. It survives a harness restart:
	 * the spec lives on disk and is re-armed at boot, which is the whole point of
	 * a 03:00 timer.
	 */
	function setSchedule(payload) {
		if (payload === null || typeof payload !== "object" || Array.isArray(payload) || !Object.prototype.hasOwnProperty.call(payload, "schedule")) {
			return {
				ok: false,
				error: { code: "invalid-schedule", message: "schedule is required; pass null to clear it", details: {} }
			};
		}
		const raw = payload.schedule;
		const directory = stateDir();
		if (raw === null) {
			if (clearSchedule(directory) !== true) {
				return {
					ok: false,
					error: { code: "schedule-write-failed", message: "could not remove the stored schedule", details: {} }
				};
			}
			scheduleMemo.clear();
			armRecurringRestart(null);
			logger.info("recurring restart cleared");
			return { ok: true, action: "set-schedule", ...scheduleView(), message: "the recurring restart was cleared" };
		}
		const normalized = normalizeSchedule(raw);
		if (normalized === null) {
			return {
				ok: false,
				error: {
					code: "invalid-schedule",
					message: "the schedule needs mode daily or weekly and a 24-hour HH:MM time",
					details: {}
				}
			};
		}
		try {
			writeSchedule(directory, normalized);
		} catch (error) {
			const code = error && typeof error.code === "string" ? error.code : "schedule-write-failed";
			return {
				ok: false,
				error: { code: code, message: error && error.message ? error.message : String(error), details: {} }
			};
		}
		scheduleMemo.clear();
		armRecurringRestart(normalized);
		logger.info("recurring restart set: %s", describeSchedule(normalized));
		return {
			ok: true,
			action: "set-schedule",
			...scheduleView(),
			message: "the harness will restart " + describeSchedule(normalized)
		};
	}

	/** Keep the newest few bundles; that folder is a debugging aid, not an archive. */
	function pruneBundles(directory) {
		let names;
		try {
			names = readdirSync(directory).filter(function (name) {
				return /^dsh-service-panel-diagnostics-[0-9]{8}-[0-9]{6}\.zip$/.test(name);
			});
		} catch {
			return;
		}
		if (names.length <= BUNDLE_MAX_KEPT) return;
		const sized = names.map(function (name) {
			let at = 0;
			try {
				at = statSync(join(directory, name)).mtimeMs;
			} catch {
				at = 0;
			}
			return { name: name, at: at };
		});
		sized.sort(function (left, right) {
			return right.at - left.at;
		});
		for (const extra of sized.slice(BUNDLE_MAX_KEPT)) {
			try {
				rmSync(join(directory, extra.name), { force: true });
			} catch {
				/* best effort */
			}
		}
	}

	/** The newest few log tails; buildBundle redacts and truncates each one. */
	function collectBundleLogs() {
		let listed;
		try {
			listed = listLogs();
		} catch {
			return [];
		}
		const picked = [];
		for (const entry of listed.slice(0, BUNDLE_MAX_LOGS)) {
			try {
				const log = readLog(entry.id);
				picked.push({ name: log.name, text: log.text });
			} catch {
				/* a log that vanished between listing and reading is skipped */
			}
		}
		return picked;
	}

	/**
	 * One zip a user can attach to a bug report: the same text report the panel
	 * copies, the self check, the history, the preferences and the newest log
	 * tails. Every credential is masked by buildBundle before it is written.
	 */
	function exportBundle() {
		try {
			const live = status();
			const report = diagnostics(live);
			const check = selfCheck();
			const bundle = buildBundle({
				exportedAt: new Date(),
				diagnosticsText: report.text,
				manifest: {
					plugin: live.pluginVersion,
					harness: live.version,
					node: live.node,
					platform: live.platform + " " + process.arch,
					pid: live.pid,
					port: live.port
				},
				selfCheck: { checkedAt: check.checkedAt, summary: check.summary, checks: check.checks },
				history: queryHistory({ limit: HISTORY_MAX_PAGE }),
				prefs: live.prefs,
				logs: collectBundleLogs()
			});
			const directory = join(stateDir(), "bundles");
			mkdirSync(directory, { recursive: true });
			const target = join(directory, bundle.filename);
			writeFileSync(target, bundle.buffer);
			pruneBundles(directory);
			logger.info("diagnostics bundle written: %s (%d bytes)", target, bundle.totalBytes);
			return {
				ok: true,
				action: "export-bundle",
				path: target,
				filename: bundle.filename,
				bytes: bundle.totalBytes,
				entries: bundle.entries,
				// The panel runs in a browser that cannot read a host path, so the
				// archive travels back as base64 and is saved through a download.
				data: bundle.buffer.toString("base64")
			};
		} catch (error) {
			const code = error && typeof error.code === "string" ? error.code : "bundle-failed";
			return {
				ok: false,
				error: { code: code, message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	async function rollback(payload) {
		const requested = payload && typeof payload.version === "string" && parseVersion(payload.version) !== null
			? payload.version
			: null;
		const info = rollbackInfo(null);
		const version = requested === null ? info.version : requested;
		if (version === null) {
			return {
				ok: false,
				error: { code: "nothing-to-roll-back", message: "no previous version is recorded", details: {} }
			};
		}
		const result = await restart({
			trigger: triggerOf(payload),
			force: payload && payload.force === true,
			returnTo: payload && payload.returnTo,
			update: version
		});
		if (result && result.ok) result.action = "rollback";
		return result;
	}

	/** The exact launch command this process was started with. */
	function launchSpec() {
		return { node: process.execPath, args: process.argv.slice(1), cwd: process.cwd() };
	}

	/**
	 * Turn autostart on or off. Enabling writes exactly one login entry that
	 * repeats this process's own command line: a Startup shortcut on Windows, a
	 * LaunchAgent on macOS, an XDG autostart entry on Linux. Disabling deletes
	 * that one file. It also records whether a login should open the harness page
	 * (--no-open when not). Nothing else on the machine is read or written.
	 */
	function setAutostart(payload) {
		const enabled = payload && payload.enabled === true;
		const previous = readAutostart();
		const requested = payload && typeof payload.openBrowser === "boolean" ? payload.openBrowser : null;
		// The relaunch helper appends --no-open to its own relaunch so the harness
		// does not open a second tab, so this process's argv cannot say what the
		// user wants at login. The stored entry is the only reliable memory of that
		// choice; with no file yet, the panel default is to open the page.
		const openBrowser = requested !== null ? requested : previous.openBrowser !== false;
		try {
			const launch = launchSpec();
			launch.openBrowser = openBrowser;
			const state = writeAutostart(enabled, launch);
			autostartMemo.clear();
			logger.info("autostart %s: %s (format: %s, open browser: %s)", enabled ? "enabled" : "disabled", state.path === null ? "-" : state.path, autostartFormat() || "-", state.openBrowser ? "yes" : "no");
			return { ok: true, action: "set-autostart", autostart: state };
		} catch (error) {
			const message = error && error.message ? error.message : String(error);
			return {
				ok: false,
				error: { code: "autostart-failed", message: "could not change autostart: " + message, details: {} }
			};
		}
	}

	/** Host 0.3 needs Node 24+; older hosts keep the 20 floor. */
	function hostNodeMinimumMajor() {
		const version = harnessVersion();
		if (typeof version !== "string") return undefined;
		const match = /^(\d+)\.(\d+)/.exec(version);
		if (match === null) return undefined;
		const major = Number(match[1]);
		const minor = Number(match[2]);
		if (major > 0 || (major === 0 && minor >= 3)) return 24;
		return undefined;
	}

	/**
	 * Probe the runtime this panel depends on. Every value is one the host
	 * already owns; the check only reports, so it is safe to run from a button.
	 */
	function selfCheck() {
		const report = runSelfCheck({
			stateDir: stateDir(),
			logsDir: logsDir(),
			nodeVersion: process.version,
			nodeBinary: process.execPath,
			helperPath: HELPER_PATH,
			port: port(),
			origin: origin(),
			minimumMajor: hostNodeMinimumMajor()
		});
		return {
			ok: true,
			action: "self-check",
			checkedAt: report.checkedAt,
			summary: report.summary,
			checks: report.checks
		};
	}

	/** One page of the restart / stop history, newest first. */
	function listHistory(payload) {
		try {
			return { ok: true, action: "list-history", ...queryHistory(payload) };
		} catch (error) {
			return {
				ok: false,
				error: { code: "history-failed", message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/** Every log the panel can show, newest first. */
	function listLogFiles() {
		try {
			return { ok: true, logs: listLogs() };
		} catch (error) {
			return {
				ok: false,
				error: { code: "list-failed", message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/**
	 * The tail of one log. The browser never names a path: it sends an id from
	 * listLogFiles, except for a restart log already recorded in history, whose
	 * path is re-checked against the state directory before it is opened.
	 */
	function readLogFile(payload) {
		try {
			const requested = payload && typeof payload.path === "string" && payload.path !== "" ? payload.path : null;
			const log = requested !== null ? readRestartLogByPath(requested) : readLog(payload && payload.id);
			return { ok: true, log: log };
		} catch (error) {
			const code = error && typeof error.code === "string" ? error.code : "log-read-failed";
			return {
				ok: false,
				error: { code: code, message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/** The stored update preferences, plus the channels the panel may offer. */
	function getPreferences() {
		return { ok: true, prefs: readPrefs(), channels: CHANNELS };
	}

	/**
	 * The whole installed-plugin inventory measured against a target DSH version:
	 * every plugin with the range it declares, not only the ones that reject it.
	 * The target defaults to the harness running right now, so "which plugins
	 * still dislike this version?" needs no argument from the panel. Reporting is
	 * read-only and must never block an update, so any failure comes back shaped
	 * like every other endpoint error instead of escaping as an exception.
	 */
	async function pluginCompatReport(payload) {
		const requested = payload && typeof payload.version === "string" ? payload.version.trim() : "";
		const hostVersion = harnessVersion();
		// harnessVersion() answers null when the launch entry is not a dsh install.
		// Passing that through would fail with "a target version is required" and
		// read like a bug in the panel instead of a missing default.
		const target = requested !== "" ? requested : (typeof hostVersion === "string" ? hostVersion : "");
		if (target === "") {
			return {
				ok: false,
				error: {
					code: "version-unknown",
					message: "the running dsh version could not be read; enter the target version explicitly",
					details: {}
				}
			};
		}
		try {
			return await pluginCompatibilityReport(ctx, target, { hostVersion: hostVersion });
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-compat-report-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * The version plan for one target: every installed plugin, whether it would
	 * still load there, and the newest release that would. The target is the
	 * future version for an upgrade rehearsal and the running version for a
	 * rollback. Apart from the registry reads this is read-only, and a registry
	 * that cannot be reached degrades per plugin instead of failing the plan.
	 */
	async function pluginVersionPlan(payload) {
		const requested = payload && typeof payload.version === "string" ? payload.version.trim() : "";
		const hostVersion = harnessVersion();
		const target = requested !== "" ? requested : (typeof hostVersion === "string" ? hostVersion : "");
		if (target === "") {
			return {
				ok: false,
				error: {
					code: "version-unknown",
					message: "the running dsh version could not be read; enter the target version explicitly",
					details: {}
				}
			};
		}
		try {
			const result = await pluginUpgradePlan(ctx, target, { hostVersion: hostVersion });
			if (!result || result.ok !== true) return result;
			return { ok: true, plan: result.plan };
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-version-plan-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * Move one plugin to one exact version. The planner's suggestion is only a
	 * suggestion: the request is re-validated against the installed profile and
	 * the registry, and the installed manifest is re-read before the result is
	 * reported, so a pnpm exit code alone never counts as success.
	 */
	async function pluginVersionApply(payload) {
		try {
			return await applyPluginVersion(ctx, payload, { hostVersion: harnessVersion() });
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-version-apply-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * Update the panel's own package to the registry's latest release. The host
	 * re-validates the profile, the manifest and the running dsh version before
	 * installing; the new build only loads after a restart.
	 */
	async function pluginSelfUpdate(payload) {
		try {
			return await updatePanelPlugin(ctx, payload, { hostVersion: harnessVersion() });
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-self-update-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * The direct rollback answer: the newest published release of one plugin that
	 * still accepts the running dsh. It asks the npm CLI, so it does not depend on
	 * the planner or on the host's own fetch and it works for a plugin the host
	 * refused to load.
	 */
	async function pluginVersionResolve(payload) {
		const name = payload && typeof payload.name === "string" ? payload.name.trim() : "";
		const asked = payload && typeof payload.version === "string" ? payload.version.trim() : "";
		const wanted = asked !== "" ? asked : harnessVersion();
		if (typeof wanted !== "string" || wanted === "") {
			return { ok: false, error: { code: "version-unknown", message: "the running dsh version could not be read", details: {} } };
		}
		try {
			const result = await resolveVersionViaNpm(name, wanted, { registry: payload && payload.registry });
			if (!result || result.ok !== true) return result;
			return { ok: true, resolution: result.resolution };
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-version-resolve-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * Stand-ins for the plugins a target version rejects. Read-only: it names
	 * candidates and the command that would install one, and leaves the install
	 * to the user. Every failure comes back shaped like the other endpoints.
	 */
	async function pluginAlternativesRpc(payload) {
		const requested = payload && typeof payload.version === "string" ? payload.version.trim() : "";
		const hostVersion = harnessVersion();
		const target = requested !== "" ? requested : (typeof hostVersion === "string" ? hostVersion : "");
		if (target === "") {
			return {
				ok: false,
				error: {
					code: "version-unknown",
					message: "the running dsh version could not be read; enter the target version explicitly",
					details: {}
				}
			};
		}
		let profile = null;
		try {
			const profileContext = optionalService(ctx, "profileContext");
			if (profileContext && typeof profileContext.name === "string" && profileContext.name !== "") profile = profileContext.name;
		} catch {
			profile = null;
		}
		try {
			const result = await pluginAlternatives(ctx, {
				version: target,
				plugins: payload && payload.plugins,
				limit: payload && payload.limit
			}, { registry: payload && payload.registry });
			if (!result || result.ok !== true) return result;
			return { ok: true, alternatives: { ...result.alternatives, profile: profile } };
		} catch (error) {
			return {
				ok: false,
				error: {
					code: "plugin-alternatives-failed",
					message: error && error.message ? error.message : String(error),
					details: {}
				}
			};
		}
	}

	/**
	 * What changed in each published dsh version: the GitHub release notes,
	 * parsed, newest first, cached for ten minutes.
	 */
	async function harnessNotes(payload) {
		const input = Object.assign({}, payload);
		if (typeof input.version !== "string" || input.version.trim() === "") {
			const host = harnessVersion();
			if (typeof host === "string" && host !== "") input.version = host;
		}
		try {
			return await harnessReleaseNotes(input, {});
		} catch (error) {
			return {
				ok: false,
				error: { code: "notes-unavailable", message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/** Change the channel and/or the pin; any change drops the cached comparison. */
	function setPreferences(payload) {
		const patch = {};
		if (payload && payload.channel !== undefined) patch.channel = payload.channel;
		if (payload && payload.pin !== undefined) patch.pin = payload.pin;
		try {
			const prefs = writePrefs(patch);
			updateCache.clear();
			prefsMemo.clear();
			logger.info("update preferences: channel %s, pin %s", prefs.channel, prefs.pin === null ? "-" : prefs.pin);
			return { ok: true, prefs: prefs, channels: CHANNELS };
		} catch (error) {
			const code = error && typeof error.code === "string" ? error.code : "prefs-write-failed";
			return {
				ok: false,
				error: { code: code, message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	async function handleRpc(method, payload) {
		try {
			switch (method) {
				case "status":
					return { ok: true, status: status() };
				case "diagnostics":
					return { ok: true, ...diagnostics() };
				case "open-logs":
					return await openLogs();
				case "check-update":
					return await checkUpdate();
				case "check-plugin-update":
					return await checkPluginUpdate();
				case "plugin-self-update":
					return await pluginSelfUpdate(payload);
				case "check-plugin-compat":
					return await checkPluginCompatibility(ctx, payload && payload.version);
				case "plugin-compat-report":
					return await pluginCompatReport(payload);
				case "plugin-version-plan":
					return await pluginVersionPlan(payload);
				case "plugin-version-apply":
					return await pluginVersionApply(payload);
				case "plugin-version-resolve":
					return await pluginVersionResolve(payload);
				case "plugin-alternatives":
					return await pluginAlternativesRpc(payload);
				case "harness-notes":
					return await harnessNotes(payload);
				case "restart":
					return await restart(payload);
				case "stop":
					return stop(payload);
				case "cancel-stop":
					return cancelStop();
				case "set-autostart":
					return setAutostart(payload);
				case "self-check":
					return selfCheck();
				case "list-history":
					return listHistory(payload);
				case "list-logs":
					return listLogFiles();
				case "read-log":
					return readLogFile(payload);
				case "get-prefs":
					return getPreferences();
				case "set-prefs":
					return setPreferences(payload);
				case "schedule-restart":
					return scheduleRestart(payload);
				case "cancel-schedule":
					return cancelSchedule();
				case "postpone-restart":
					return postponeRestart(payload);
				case "get-schedule":
					return getSchedule();
				case "set-schedule":
					return setSchedule(payload);
				case "export-bundle":
					return exportBundle();
				case "rollback":
					return await rollback(payload);
				default:
					return {
						ok: false,
						error: { code: "unknown-endpoint", message: "unknown service-control endpoint: " + method, details: {} }
					};
			}
		} catch (error) {
			return {
				ok: false,
				error: { code: "internal", message: error && error.message ? error.message : String(error), details: {} }
			};
		}
	}

	/**
	 * The fence used when the connection service is missing or broken. The only
	 * facts left are the headers: the request must name a loopback host and must
	 * not come from a foreign origin. A DNS-rebinding page resolves its own name
	 * to 127.0.0.1, so a foreign Host is exactly what this rejects.
	 */
	function loopbackOnlyRejection(req) {
		const headers = (req && req.headers) || {};
		const host = typeof headers.host === "string" ? headers.host.toLowerCase() : "";
		const hostname = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
		if (hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1") return 403;
		const origin = typeof headers.origin === "string" ? headers.origin : "";
		if (origin !== "") {
			try {
				if (new URL(origin).host.toLowerCase() !== host) return 403;
			} catch {
				return 403;
			}
		}
		return undefined;
	}

	/** Host/Origin + browser-session fence, using the connection service policy. */
	function rejectUntrusted(req, peer) {
		try {
			const connection = ctx.connection;
			if (connection && typeof connection.requestRejection === "function") return connection.requestRejection(req);
		} catch (error) {
			logger.warn("connection requestRejection failed, falling back to loopback checks: %s", error && error.message ? error.message : String(error));
		}
		// Host 0.3 authenticates the route before the handler and passes the
		// admitted peer. A present peer means the host already enforced Host /
		// Origin and authentication; only older hosts without that guarantee
		// need the loopback fence below.
		if (peer !== undefined && peer !== null) return undefined;
		return loopbackOnlyRejection(req);
	}

	async function handleHttp(req, res, peer) {
		const send = function (code, body) {
			res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
			res.end(JSON.stringify(body));
		};
		const rejection = rejectUntrusted(req, peer);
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
			const tooLarge = Boolean(error) && error.code === "body-too-large";
			const timedOut = Boolean(error) && error.code === "body-timeout";
			send(tooLarge ? 413 : timedOut ? 408 : 200, {
				type: "server-response",
				rpcId: null,
				result: {
					ok: false,
					error: {
						code: "bad-request",
						message: tooLarge
							? "request body is larger than " + MAX_BODY_BYTES + " bytes"
							: timedOut
								? error.message
								: "request body is not valid JSON: " + (error && error.message ? error.message : String(error)),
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

	/**
	 * Mount the RPC channel.
	 *
	 * Host 0.3 publishes the generic Connection RPC seam: it registers the route
	 * with authentication required, applies the deployment's Host / Origin /
	 * trusted-host policy, and hands the handler an already admitted peer.
	 * Preferring it keeps this panel off the raw HTTP surface. A host without the
	 * seam (0.2) gets the panel's own prefix route, which performs the same checks
	 * against the connection service or a loopback fence.
	 */
	let mounted = false;
	try {
		const connection = ctx.connection;
		const seam = connection && connection.rpc;
		if (seam && typeof seam.handle === "function") {
			seam.handle(RPC_CHANNEL_PATH, function (endpoint, payload) {
				return handleRpc(endpoint, payload);
			});
			mounted = true;
		}
	} catch (error) {
		logger.warn("connection RPC seam unavailable, using a panel route instead: %s", error && error.message ? error.message : String(error));
	}
	if (!mounted) {
		try {
			const webServer = ctx.webServer;
			ctx.effect(
				function () {
					return webServer.register({
						kind: "prefix",
						path: RPC_CHANNEL_PATH,
						handler: function (req, res, peer) {
							const answered = handleHttp(req, res, peer);
							// A socket can vanish mid-answer; an unhandled rejection here would
							// take the whole harness down with it.
							if (answered && typeof answered.catch === "function") {
								answered.catch(function (error) {
									logger.error("panel request failed: %s", error && error.message ? error.message : String(error));
								});
							}
							return answered;
						}
					});
				},
				"service-control: panel channel"
			);
		} catch (error) {
			logger.error("failed to register %s route: %s", RPC_CHANNEL_PATH, error && error.message ? error.message : String(error));
		}
	}
	logger.info("panel channel mounted at %s (pid %d)", RPC_CHANNEL_PATH, process.pid);

	// A stop or restart timer must not keep the process alive on its own, and it
	// must be dropped when the plugin is disposed.
	ctx.effect(function () {
		return function () {
			if (scheduledStop !== null && scheduledStop.timer !== null) clearTimeout(scheduledStop.timer);
			scheduledStop = null;
			if (scheduledRestart !== null && scheduledRestart.timer !== null) clearTimeout(scheduledRestart.timer);
			scheduledRestart = null;
			if (recurringRestart !== null && recurringRestart.timer !== null) clearTimeout(recurringRestart.timer);
			recurringRestart = null;
		};
	}, "service-control: stop timer");
}
