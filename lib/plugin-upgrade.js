/**
 * Plugin version planning: which published version of each installed plugin
 * still works with a given DSH version, and how to move to it.
 *
 * Two questions share one plan:
 *   - upgrade rehearsal: target = a future DSH version, so the panel can tell
 *     which plugins would block the update and which already publish a version
 *     that supports it;
 *   - rollback: target = the running DSH version, so an incompatible plugin can
 *     go back to the newest release that still accepts this host.
 *
 * The registry is read with one abbreviated packument request per plugin, which
 * carries every version together with its engines and peerDependencies. Nothing
 * here writes unless applyPluginVersion is called with an explicit confirmation.
 */

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { redactText } from "./bundle.js";
import { compareVersions, isNewerVersion } from "./version.js";
import {
	declaredDshRequirements,
	isCompleteVersion,
	optionalService,
	readManifestFor,
	resolveEvaluator
} from "./plugin-compat.js";

const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const PACKUMENT_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const TOTAL_BUDGET_MS = 20000;
const MAX_VERSIONS = 120;
const INSTALL_TIMEOUT_MS = 180000;

/** npm's own name rule: no shell metacharacter can ever reach the installer. */
const PACKAGE_NAME = /^(?:@[A-Za-z0-9][A-Za-z0-9._~-]*\/)?[A-Za-z0-9][A-Za-z0-9._~-]*$/;
const MAX_CACHE_ENTRIES = 200;

/** The panel cannot replace itself: the running view would vanish mid-install. */
const SELF_PACKAGE = "dsh-service-panel";

const packumentCache = new Map();

function errorResult(code, message, details) {
	return { ok: false, error: { code: code, message: message, details: details && typeof details === "object" ? details : {} } };
}

function isPrerelease(version) {
	if (typeof version !== "string") return false;
	return version.split("+")[0].includes("-");
}

/** Only a plain http(s) URL may reach the installer's argv. */
function safeRegistry(value) {
	if (typeof value !== "string") return null;
	const trimmed = value.trim().replace(/\/+$/, "");
	if (trimmed === "" || !/^https?:\/\/[A-Za-z0-9._~:/?#@!%+=,-]+$/.test(trimmed)) return null;
	return trimmed;
}

/** Registry base: explicit option, then npm_config_registry, then npmjs. */
export function registryBase(options = {}) {
	const explicit = safeRegistry(options.registry);
	if (explicit !== null) return explicit;
	let fromEnv = null;
	try {
		fromEnv = typeof process !== "undefined" && process.env ? process.env.npm_config_registry : null;
	} catch {
		fromEnv = null;
	}
	const inherited = safeRegistry(fromEnv);
	if (inherited !== null) return inherited;
	return DEFAULT_REGISTRY;
}

function packumentUrl(registry, name) {
	return registry + "/" + name.replace("/", "%2F");
}

/**
 * One request per plugin. The abbreviated ("corgi") format still carries
 * engines and peerDependencies for every version, so the whole version history
 * arrives at once instead of one request per candidate.
 */
export async function fetchPackument(name, options = {}) {
	if (typeof name !== "string" || name.trim() === "") return errorResult("invalid-name", "a package name is required");
	if (!PACKAGE_NAME.test(name) || name.length > 214) return errorResult("invalid-name", "\"" + name + "\" is not a valid package name");
	const registry = registryBase(options);
	const key = registry + "|" + name;
	const ttl = typeof options.ttlMs === "number" && options.ttlMs >= 0 ? options.ttlMs : PACKUMENT_TTL_MS;
	const cached = packumentCache.get(key);
	if (options.refresh !== true && cached !== undefined && Date.now() - cached.at < ttl) return cached.value;
	const fetcher = typeof options.fetch === "function" ? options.fetch : globalThis.fetch;
	if (typeof fetcher !== "function") return errorResult("fetch-unavailable", "this host cannot reach the npm registry");
	const timeoutMs = typeof options.timeoutMs === "number" && options.timeoutMs > 0 ? options.timeoutMs : FETCH_TIMEOUT_MS;
	const controller = typeof AbortController === "function" ? new AbortController() : null;
	const timer = controller === null ? null : setTimeout(function () {
		try {
			controller.abort();
		} catch {
			/* an aborted request surfaces through the catch below */
		}
	}, timeoutMs);
	let value;
	try {
		const response = await fetcher(packumentUrl(registry, name), {
			headers: {
				accept: "application/vnd.npm.install-v1+json",
				"user-agent": "dsh-service-panel"
			},
			signal: controller === null ? undefined : controller.signal
		});
		if (response && response.status === 404) {
			value = errorResult("unpublished", name + " is not published on " + registry);
		} else if (!response || !response.ok) {
			value = errorResult("registry-error", "the registry answered HTTP " + (response ? response.status : "?") + " for " + name);
		} else {
			const body = await response.json();
			if (!body || typeof body !== "object") value = errorResult("registry-error", "the registry answered with an unusable document for " + name);
			else value = { ok: true, packument: body };
		}
	} catch (error) {
		value = errorResult("registry-unreachable", error && error.message ? error.message : String(error));
	} finally {
		if (timer !== null) clearTimeout(timer);
	}
	// Only successes are cached: a transient failure stays retryable.
	if (value.ok) {
		if (packumentCache.size >= MAX_CACHE_ENTRIES) {
			const now = Date.now();
			for (const entry of packumentCache) {
				if (now - entry[1].at >= PACKUMENT_TTL_MS) packumentCache.delete(entry[0]);
			}
			while (packumentCache.size >= MAX_CACHE_ENTRIES) {
				const oldest = packumentCache.keys().next();
				if (oldest.done) break;
				packumentCache.delete(oldest.value);
			}
		}
		packumentCache.set(key, { at: Date.now(), value: value });
	}
	return value;
}

/** Every published version of a packument, newest first. */
/** npm placeholder publishes such as 0.0.0-stage are never a real release. */
const JUNK_VERSION = /^0\.0\.0(?:-|$)/;

export function collectVersions(packument) {
	const versions = packument && typeof packument === "object" ? packument.versions : null;
	if (!versions || typeof versions !== "object") return [];
	const list = [];
	for (const key of Object.keys(versions)) {
		const manifest = versions[key];
		if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) continue;
		const version = typeof manifest.version === "string" && manifest.version !== "" ? manifest.version : key;
		if (!isCompleteVersion(version)) continue;
		if (JUNK_VERSION.test(version)) continue;
		list.push({
			version: version,
			manifest: manifest,
			deprecated: typeof manifest.deprecated === "string" && manifest.deprecated !== ""
		});
	}
	list.sort(function (a, b) {
		const diff = compareVersions(b.version, a.version);
		return Number.isFinite(diff) ? diff : 0;
	});
	return list;
}

function distTagLatest(packument) {
	const tags = packument && typeof packument === "object" ? packument["dist-tags"] : null;
	const latest = tags && typeof tags === "object" ? tags.latest : null;
	return typeof latest === "string" && latest !== "" ? latest : null;
}

/**
 * "Compatible" has two spellings upstream: the local matcher answers null and
 * dsh-app-boot answers undefined. Both mean the manifest accepts the runtime,
 * so this check has to take either one; a host that resolves app-boot would
 * otherwise read every published release as incompatible.
 */
function accepts(evaluate, manifest, targetVersion) {
	try {
		const issue = evaluate(manifest, targetVersion);
		return issue === null || issue === undefined;
	} catch {
		return false;
	}
}

/**
 * Decide what to do with one plugin. Pure apart from the injected evaluator:
 * tests drive it with fixed packuments and never touch the network.
 */
export function planPluginVersions(entry, packument, target, options = {}) {
	const evaluate = options.evaluator;
	const installed = entry && typeof entry.version === "string" ? entry.version : null;
	const declared = entry && entry.declared && typeof entry.declared === "object" ? entry.declared : {};
	const row = {
		name: entry && entry.name ? entry.name : "",
		installed: installed,
		enabled: !(entry && entry.enabled === false),
		status: "unknown",
		declared: declared,
		best: null,
		hostBest: null,
		bestDeprecated: false,
		latest: null,
		latestCompatible: null,
		versions: [],
		error: null
	};
	if (entry && entry.unreadable === true) {
		row.status = "unreadable";
		return row;
	}
	if (entry && entry.compatible === true) {
		row.status = Object.keys(declared).length === 0 ? "undeclared" : "ok";
		return row;
	}
	const failure = packument && packument.error ? packument.error : null;
	if (failure) {
		row.error = typeof failure.code === "string" ? failure.code : "registry-error";
		row.status = row.error === "unpublished" ? "unpublished" : "unknown";
		return row;
	}
	const candidates = collectVersions(packument);
	// A prerelease target may be served by prerelease plugins; a stable target
	// only accepts stable plugin releases.
	const allowPrerelease = options.allowPrerelease === true || isPrerelease(target);
	// Rehearsing a future DSH version must not offer a plugin version that the
	// RUNNING host would refuse: that install could only fail. When a host
	// version is known and differs from the target, each candidate carries both
	// verdicts.
	const hostTarget = typeof options.hostTarget === "string" && options.hostTarget !== "" && options.hostTarget !== target ? options.hostTarget : null;
	const scored = candidates.map(function (candidate) {
		let compatible = false;
		let hostCompatible = null;
		if (typeof evaluate === "function") {
			compatible = accepts(evaluate, candidate.manifest, target);
			if (hostTarget !== null) hostCompatible = accepts(evaluate, candidate.manifest, hostTarget);
		}
		return {
			version: candidate.version,
			compatible: compatible,
			hostCompatible: hostCompatible,
			deprecated: candidate.deprecated,
			manifest: candidate.manifest
		};
	});
	const usable = scored.filter(function (candidate) {
		if (!candidate.compatible) return false;
		return allowPrerelease || !isPrerelease(candidate.version);
	});
	const stable = usable.filter(function (candidate) { return !candidate.deprecated; });
	const best = stable.length > 0 ? stable[0] : usable.length > 0 ? usable[0] : null;
	// A rehearsal answers two questions: what works on the target, and what can
	// be installed on the RUNNING host right now. Only the second one may be
	// offered as a switch, because the install happens against the running host.
	const installable = usable.filter(function (candidate) { return candidate.hostCompatible !== false; });
	const installableStable = installable.filter(function (candidate) { return !candidate.deprecated; });
	const hostBest = installableStable.length > 0 ? installableStable[0] : installable.length > 0 ? installable[0] : null;
	row.hostBest = hostBest === null ? null : hostBest.version;
	const latest = distTagLatest(packument);
	const latestEntry = latest === null ? null : scored.find(function (candidate) { return candidate.version === latest; });
	row.latest = latest;
	row.latestCompatible = latestEntry === null ? null : latestEntry.compatible === true;
	row.versions = scored.slice(0, MAX_VERSIONS).map(function (candidate) {
		return { version: candidate.version, compatible: candidate.compatible, hostCompatible: candidate.hostCompatible, deprecated: candidate.deprecated };
	});
	// A long version history can push the suggested release out of the display
	// window; the picker must still contain the value it is set to.
	if (best !== null && !row.versions.some(function (item) { return item.version === best.version; })) {
		row.versions.push({ version: best.version, compatible: true, hostCompatible: best.hostCompatible, deprecated: best.deprecated === true });
	}
	if (best === null) {
		row.status = "blocked";
		return row;
	}
	const diff = installed === null ? Number.NaN : compareVersions(best.version, installed);
	// When the only accepted release is the installed one there is nothing to
	// switch to, so the row must not advertise a suggestion.
	if (!Number.isFinite(diff) || diff === 0) {
		row.status = "blocked";
		return row;
	}
	row.best = best.version;
	row.bestDeprecated = best.deprecated === true;
	row.status = diff < 0 ? "rollback" : "upgrade";
	return row;
}

function parentUrlFor(ctx) {
	try {
		const profileContext = optionalService(ctx, "profileContext");
		if (ctx && typeof ctx.baseUrl === "string" && ctx.baseUrl !== "") return ctx.baseUrl;
		if (ctx && ctx.loader && ctx.loader.config && typeof ctx.loader.config.baseUrl === "string") return ctx.loader.config.baseUrl;
		if (profileContext && typeof profileContext.dir === "string" && profileContext.dir !== "") {
			return pathToFileURL(join(profileContext.dir, "package.json")).href;
		}
	} catch {
		/* fall through to the module base */
	}
	return import.meta.url;
}

/** The installed profile bundles with their manifest, in name order. */
async function collectEntries(ctx, options) {
	const manager = optionalService(ctx, "pluginManager");
	if (!manager || typeof manager.listBundles !== "function") {
		return errorResult("plugin-manager-unavailable", "the plugin manager is not available in this host");
	}
	let bundles;
	try {
		bundles = await manager.listBundles();
	} catch (error) {
		return errorResult("list-failed", error && error.message ? error.message : String(error));
	}
	const pluginPackages = optionalService(ctx, "pluginPackages");
	const profileContext = optionalService(ctx, "profileContext");
	const profileDir = profileContext && typeof profileContext.dir === "string" && profileContext.dir !== "" ? profileContext.dir : null;
	const parentUrl = parentUrlFor(ctx);
	const entries = [];
	for (const bundle of Array.isArray(bundles) ? bundles : []) {
		if (!bundle) continue;
		let installed = false;
		try {
			installed = bundle.installed === true && bundle.availability !== "missing";
		} catch {
			installed = false;
		}
		if (!installed) continue;
		let name = "";
		try {
			name = typeof bundle.name === "string" ? bundle.name : String(bundle.name);
		} catch {
			name = "";
		}
		if (name === "") continue;
		let enabled = true;
		try {
			enabled = bundle.enabled !== false;
		} catch {
			enabled = true;
		}
		let found = null;
		try {
			found = options.readManifest ? options.readManifest(bundle) : readManifestFor(bundle, pluginPackages, parentUrl, profileDir);
		} catch {
			found = null;
		}
		const manifest = found && found.manifest && typeof found.manifest === "object" ? found.manifest : null;
		let version = null;
		if (manifest && typeof manifest.version === "string" && manifest.version !== "") version = manifest.version;
		else if (found && typeof found.version === "string" && found.version !== "") version = found.version;
		else if (typeof bundle.version === "string" && bundle.version !== "") version = bundle.version;
		entries.push({ name: name, version: version, enabled: enabled, manifest: manifest });
	}
	entries.sort(function (a, b) { return a.name.localeCompare(b.name); });
	return { ok: true, entries: entries, profileDir: profileDir };
}

/** Bounded concurrency so a large profile does not open thirty sockets at once. */
async function pool(items, limit, worker) {
	const queue = items.slice();
	const size = Math.max(1, Math.min(limit, queue.length));
	const runners = [];
	for (let index = 0; index < size; index += 1) {
		runners.push((async function () {
			for (;;) {
				const item = queue.shift();
				if (item === undefined) return;
				await worker(item);
			}
		})());
	}
	await Promise.all(runners);
}

/**
 * Build the plan for one target version. Only plugins that fail on the target
 * reach the registry: everything already compatible needs no candidate list, so
 * a healthy profile costs no network at all.
 */
export async function pluginUpgradePlan(ctx, targetVersion, options = {}) {
	if (typeof targetVersion !== "string" || targetVersion.trim() === "") {
		return errorResult("invalid-version", "a target version is required");
	}
	const target = targetVersion.trim();
	if (!isCompleteVersion(target)) {
		return errorResult("invalid-version", "\"" + target + "\" is not a complete version; expected something like 0.3.0");
	}
	const collected = await collectEntries(ctx, options);
	if (!collected.ok) return collected;
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		evaluate = null;
	}
	const prepared = collected.entries.map(function (entry) {
		let compatible = false;
		let declared = {};
		let unreadable = entry.manifest === null;
		if (!unreadable) {
			try {
				declared = declaredDshRequirements(entry.manifest);
				compatible = evaluate === null ? false : accepts(evaluate, entry.manifest, target);
			} catch {
				unreadable = true;
			}
		}
		return { name: entry.name, version: entry.version, enabled: entry.enabled, declared: declared, compatible: compatible, unreadable: unreadable };
	});
	const needsRegistry = prepared.filter(function (entry) { return !entry.unreadable && !entry.compatible; });
	const packuments = new Map();
	if (needsRegistry.length > 0) {
		const started = Date.now();
		await pool(needsRegistry, options.concurrency || 4, async function (entry) {
			if (Date.now() - started > (options.budgetMs || TOTAL_BUDGET_MS)) {
				packuments.set(entry.name, { error: { code: "budget-exceeded" } });
				return;
			}
			const result = await packumentResilient(entry.name, options);
			if (result.ok) {
				packuments.set(entry.name, result.packument);
				return;
			}
			// A host whose own fetch cannot reach the registry still gets an answer:
			// the CLI walks the candidates itself and names the release that works,
			// which is exactly what a rollback needs to know.
			const resolved = await resolveVersionViaNpm(entry.name, target, Object.assign({}, options, { skipPackument: true }));
			if (!resolved.ok) {
				packuments.set(entry.name, { error: result.error });
				return;
			}
			const manifest = resolved.manifest && typeof resolved.manifest === "object"
				? resolved.manifest
				: { version: resolved.resolution.version };
			const versions = {};
			versions[resolved.resolution.version] = manifest;
			packuments.set(entry.name, { "dist-tags": { latest: resolved.resolution.version }, versions: versions });
		});
	}
	const plugins = prepared.map(function (entry) {
		const packument = packuments.get(entry.name) || null;
		return planPluginVersions(entry, packument, target, {
			evaluator: evaluate,
			hostTarget: typeof options.hostVersion === "string" && options.hostVersion !== "" ? options.hostVersion : null,
			allowPrerelease: options.allowPrerelease === true || isPrerelease(target)
		});
	});
	const summary = { ok: 0, undeclared: 0, rollback: 0, upgrade: 0, blocked: 0, unpublished: 0, unknown: 0, unreadable: 0 };
	for (const plugin of plugins) {
		if (summary[plugin.status] === undefined) summary[plugin.status] = 0;
		summary[plugin.status] += 1;
	}
	// A plugin the profile does not load cannot break the update, so the verdict
	// only counts the plugins that will actually load.
	const liveSummary = { blocked: 0, rollback: 0, upgrade: 0, unknown: 0, unpublished: 0, unreadable: 0 };
	for (const plugin of plugins) {
		if (plugin.enabled === false) continue;
		if (liveSummary[plugin.status] !== undefined) liveSummary[plugin.status] += 1;
	}
	const actionable = liveSummary.rollback + liveSummary.upgrade;
	let verdict = "safe";
	if (liveSummary.blocked > 0) verdict = "blocked";
	else if (actionable > 0) verdict = "actionable";
	else if (liveSummary.unknown + liveSummary.unpublished + liveSummary.unreadable > 0) verdict = "partial";
	return {
		ok: true,
		plan: {
			target: target,
			hostVersion: typeof options.hostVersion === "string" && options.hostVersion !== "" ? options.hostVersion : null,
			registry: redactText(registryBase(options)),
			generatedAt: new Date().toISOString(),
			verdict: verdict,
			total: plugins.length,
			summary: summary,
			plugins: plugins
		}
	};
}

/** The spec the profile records for one dependency, if any. */
function profileDependency(profileDir, name) {
	try {
		const manifest = JSON.parse(readFileSync(join(profileDir, "package.json"), "utf8"));
		for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
			const block = manifest && manifest[field];
			if (block && typeof block === "object" && typeof block[name] === "string") return block[name];
		}
	} catch {
		/* an unreadable profile manifest is reported by collectEntries */
	}
	return null;
}

/** True when the recorded spec is a plain registry range, not a source. */
function isRegistrySpec(spec) {
	if (typeof spec !== "string" || spec.trim() === "") return true;
	const value = spec.trim();
	if (/^(?:github|git\+https?|git\+ssh|git|file|link|workspace|portal|patch|npm|https?):/i.test(value)) return false;
	return !/^[^@/\s]+\/[^@/\s]+(?:#.*)?$/.test(value);
}

function readInstalledVersion(profileDir, name) {
	try {
		const manifest = JSON.parse(readFileSync(join(profileDir, "node_modules", name, "package.json"), "utf8"));
		return typeof manifest.version === "string" ? manifest.version : null;
	} catch {
		return null;
	}
}

/** pnpm can echo a registry URL that carries credentials; mask that shape too. */
function redactInstallText(text) {
	return redactText(String(text)).replace(/(https?:\/\/)[^\s/@]+@/g, "$1***@");
}

/** Kill the whole installer tree: on Windows the direct child is only cmd.exe. */
function killTree(child) {
	if (!child || typeof child.pid !== "number") return;
	if (process.platform === "win32") {
		try {
			spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
		} catch {
			/* the process may already be gone */
		}
		return;
	}
	try {
		child.kill("SIGTERM");
	} catch {
		/* the process may already be gone */
	}
}

/** Host-provided package manager invocation (packaged runtimes ship their own pnpm). */
function packageManagerOf(ctx) {
	try {
		const profile = optionalService(ctx, "profileContext");
		const pm = profile && profile.packageManager;
		if (pm && typeof pm.command === "string" && pm.command !== "" && Array.isArray(pm.args)) {
			return {
				command: pm.command,
				args: pm.args.map(function (arg) { return String(arg); }),
				env: pm.env && typeof pm.env === "object" ? Object.assign({}, pm.env) : {}
			};
		}
	} catch (error) {
		/* fall back to pnpm on PATH */
	}
	return null;
}

/** Run pnpm inside the profile; the output tail is what the panel shows. */
function runInstall(request) {
	return new Promise(function (resolve) {
		const pm = request.packageManager && typeof request.packageManager.command === "string" && request.packageManager.command !== "" ? request.packageManager : null;
		const pnpmArgs = ["add", request.package + "@" + request.version, "--save-exact", "--registry=" + request.registry];
		const args = pm && Array.isArray(pm.args) ? pm.args.concat(pnpmArgs) : pnpmArgs;
		const command = pm ? pm.command : "pnpm";
		const env = pm && pm.env && typeof pm.env === "object" ? Object.assign({}, process.env, pm.env) : process.env;
		let output = "";
		let settled = false;
		function finish(value) {
			if (settled) return;
			settled = true;
			resolve(value);
		}
		let child;
		try {
			child = spawn(command, args, {
				cwd: request.cwd,
				shell: pm ? false : process.platform === "win32",
				windowsHide: true,
				env: env
			});
		} catch (error) {
			finish({ ok: false, exitCode: null, output: error && error.message ? error.message : String(error) });
			return;
		}
		const timer = setTimeout(function () {
			killTree(child);
			finish({ ok: false, exitCode: null, output: output + "\ntimed out after " + request.timeoutMs + "ms" });
		}, request.timeoutMs);
		child.stdout.on("data", function (chunk) {
			output = (output + chunk.toString()).slice(-4000);
		});
		child.stderr.on("data", function (chunk) {
			output = (output + chunk.toString()).slice(-4000);
		});
		child.on("error", function (error) {
			clearTimeout(timer);
			finish({ ok: false, exitCode: null, output: error && error.message ? error.message : String(error) });
		});
		child.on("close", function (code) {
			clearTimeout(timer);
			finish({ ok: code === 0, exitCode: code, output: output });
		});
	});
}

const NPM_TIMEOUT_MS = 60000;
/** A rollback walks at most this many candidates before giving up. */
const MAX_NPM_PROBES = 12;
/**
 * Total time the candidate walk may spend. Each probe already has its own npm
 * timeout, so without this bound one dead registry could hold the panel for
 * twelve of them; the panel would have aborted long before the answer arrived.
 */
const NPM_WALK_BUDGET_MS = 45000;

/**
 * Run one npm CLI query and keep its stdout. The CLI is the only registry
 * client that inherits the machine's proxy, mirror and auth settings, so it
 * still answers when the host's own fetch cannot reach the registry.
 */
function runNpm(args, options = {}) {
	const runner = typeof options.npm === "function" ? options.npm : null;
	if (runner !== null) return Promise.resolve(runner(args));
	return new Promise(function (resolve) {
		let output = "";
		let settled = false;
		function finish(value) {
			if (settled) return;
			settled = true;
			resolve(value);
		}
		let child;
		try {
			// Every argument is a validated package name or a checked registry URL,
			// so joining them into one shell command cannot smuggle anything in.
			child = spawn("npm " + args.join(" "), {
				shell: true,
				windowsHide: true,
				env: process.env
			});
		} catch (error) {
			finish({ ok: false, error: error && error.message ? error.message : String(error) });
			return;
		}
		const timeoutMs = typeof options.npmTimeoutMs === "number" && options.npmTimeoutMs > 0 ? options.npmTimeoutMs : NPM_TIMEOUT_MS;
		const timer = setTimeout(function () {
			killTree(child);
			finish({ ok: false, error: "npm did not answer within " + timeoutMs + "ms" });
		}, timeoutMs);
		child.stdout.on("data", function (chunk) {
			output = (output + chunk.toString()).slice(-400000);
		});
		// npm warnings land on stderr; the JSON answer must stay intact.
		child.stderr.on("data", function () {
			/* ignore */
		});
		child.on("error", function (error) {
			clearTimeout(timer);
			finish({ ok: false, error: error && error.message ? error.message : String(error) });
		});
		child.on("close", function (code) {
			clearTimeout(timer);
			finish({ ok: code === 0, exitCode: code, text: output });
		});
	});
}

/** One npm query, parsed. */
async function npmJson(args, options) {
	const run = await runNpm(args, options);
	if (!run.ok) return { ok: false, error: typeof run.error === "string" ? run.error : "npm exited with " + String(run.exitCode) };
	let parsed;
	try {
		parsed = JSON.parse(run.text);
	} catch {
		return { ok: false, error: "npm printed something that is not JSON" };
	}
	if (!parsed || typeof parsed !== "object") return { ok: false, error: "npm printed an unusable document" };
	return { ok: true, value: parsed };
}

/**
 * The newest published release of one plugin that still accepts the target
 * version, asked one candidate at a time through the npm CLI. This is the
 * fallback for a host whose own fetch cannot reach the registry, and the
 * direct answer the panel's rollback button needs.
 */
async function resolveViaNpmWalk(name, target, options = {}) {
	if (typeof name !== "string" || name.trim() === "") return errorResult("invalid-name", "a package name is required");
	if (!PACKAGE_NAME.test(name) || name.length > 214) return errorResult("invalid-name", "\"" + name + "\" is not a valid package name");
	if (typeof target !== "string" || target.trim() === "") return errorResult("invalid-version", "a target version is required");
	const wanted = target.trim();
	if (!isCompleteVersion(wanted)) return errorResult("invalid-version", "\"" + wanted + "\" is not a complete version");
	const registry = registryBase(options);
	const common = ["--registry=" + registry];
	const doc = await npmJson(["view", name, "--json"].concat(common), options);
	if (!doc.ok) return errorResult("registry-error", doc.error);
	const published = Array.isArray(doc.value.versions) ? doc.value.versions : [];
	const candidates = published
		.filter(function (item) { return typeof item === "string" && isCompleteVersion(item) && !JUNK_VERSION.test(item); })
		.sort(function (a, b) { const diff = compareVersions(b, a); return Number.isFinite(diff) ? diff : 0; });
	if (candidates.length === 0) return errorResult("unpublished", name + " has no published release on " + registry);
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		evaluate = null;
	}
	if (typeof evaluate !== "function") return errorResult("registry-error", "no compatibility evaluator is available");
	const clock = typeof options.now === "function" ? options.now : Date.now;
	const budgetMs = typeof options.npmWalkBudgetMs === "number" && options.npmWalkBudgetMs > 0 ? options.npmWalkBudgetMs : NPM_WALK_BUDGET_MS;
	const startedAt = clock();
	let probes = 0;
	let fallback = null;
	let cutShort = false;
	for (const candidate of candidates.slice(0, MAX_NPM_PROBES)) {
		// Each probe is one npm process; a slow registry must not turn a button
		// click into a multi-minute wait.
		if (clock() - startedAt > budgetMs) {
			cutShort = true;
			break;
		}
		probes += 1;
		const detail = await npmJson(["view", name + "@" + candidate, "engines", "peerDependencies", "deprecated", "version", "--json"].concat(common), options);
		if (!detail.ok) continue;
		const manifest = detail.value && typeof detail.value === "object" ? detail.value : null;
		if (manifest === null) continue;
		if (!accepts(evaluate, manifest, wanted)) continue;
		const deprecated = typeof manifest.deprecated === "string" && manifest.deprecated !== "";
		const resolution = { name: name, target: wanted, version: candidate, deprecated: deprecated, probes: probes, source: "npm", registry: redactText(registry) };
		if (!deprecated) return { ok: true, resolution: resolution, manifest: manifest };
		if (fallback === null) fallback = { resolution: resolution, manifest: manifest };
	}
	if (fallback !== null) return { ok: true, resolution: fallback.resolution, manifest: fallback.manifest };
	if (cutShort) {
		return errorResult("registry-timeout", "the npm lookup stopped after " + Math.round(budgetMs / 1000) + "s without finding a release of " + name + " that accepts " + wanted);
	}
	return errorResult("not-found", "no published release of " + name + " accepts " + wanted);
}

/**
 * A host that cannot fetch still has a node binary. A short-lived child is the
 * fastest way around a blocked in-process fetch, and it returns the whole
 * version history instead of one candidate per query.
 */
const CHILD_FETCH_SCRIPT = [
	"const url = process.argv[1];",
	"const response = await fetch(url, { headers: { accept: \"application/vnd.npm.install-v1+json\", \"user-agent\": \"dsh-service-panel\" } });",
	"if (!response.ok) process.exit(3);",
	"process.stdout.write(await response.text());"
].join("\n");

function fetchPackumentViaChild(name, options = {}) {
	if (typeof options.childFetch === "function") return Promise.resolve(options.childFetch(name, options));
	return new Promise(function (resolve) {
		let output = "";
		let settled = false;
		function finish(value) {
			if (settled) return;
			settled = true;
			resolve(value);
		}
		let child;
		try {
			child = spawn(process.execPath, ["--input-type=module", "-e", CHILD_FETCH_SCRIPT, packumentUrl(registryBase(options), name)], {
				windowsHide: true,
				env: process.env
			});
		} catch (error) {
			finish(errorResult("fetch-unavailable", error && error.message ? error.message : String(error)));
			return;
		}
		const timeoutMs = typeof options.childTimeoutMs === "number" && options.childTimeoutMs > 0 ? options.childTimeoutMs : FETCH_TIMEOUT_MS * 2;
		const timer = setTimeout(function () {
			killTree(child);
			finish(errorResult("registry-error", "the registry did not answer within " + timeoutMs + "ms"));
		}, timeoutMs);
		child.stdout.on("data", function (chunk) {
			output = (output + chunk.toString()).slice(-4000000);
		});
		child.stderr.on("data", function () {
			/* node warnings are not part of the answer */
		});
		child.on("error", function (error) {
			clearTimeout(timer);
			finish(errorResult("fetch-unavailable", error && error.message ? error.message : String(error)));
		});
		child.on("close", function (code) {
			clearTimeout(timer);
			if (code !== 0) {
				finish(errorResult("registry-error", "the registry request failed (exit " + String(code) + ")"));
				return;
			}
			let packument;
			try {
				packument = JSON.parse(output);
			} catch {
				finish(errorResult("registry-error", "the registry answered with something that is not JSON"));
				return;
			}
			finish({ ok: true, packument: packument });
		});
	});
}

/** The in-process fetch first, then a child process that can still reach out. */
async function packumentResilient(name, options = {}) {
	const direct = await fetchPackument(name, options);
	if (direct.ok) return direct;
	const child = await fetchPackumentViaChild(name, options);
	if (child.ok) return child;
	return direct;
}

/** The newest release that accepts the target, preferring a live one. */
function pickCompatible(list, evaluate, wanted) {
	let fallback = null;
	for (const item of list) {
		if (!accepts(evaluate, item.manifest, wanted)) continue;
		if (!item.deprecated) return item;
		if (fallback === null) fallback = item;
	}
	return fallback;
}

/**
 * The newest published release of one plugin that still accepts the target
 * version. Three legs, cheapest first: the host's own fetch, a short-lived
 * child that can still reach the registry, and only then the npm CLI, which
 * walks the candidates one query at a time.
 */
export async function resolveVersionViaNpm(name, target, options = {}) {
	if (typeof name !== "string" || name.trim() === "") return errorResult("invalid-name", "a package name is required");
	if (!PACKAGE_NAME.test(name) || name.length > 214) return errorResult("invalid-name", "\"" + name + "\" is not a valid package name");
	if (typeof target !== "string" || target.trim() === "") return errorResult("invalid-version", "a target version is required");
	const wanted = target.trim();
	if (!isCompleteVersion(wanted)) return errorResult("invalid-version", "\"" + wanted + "\" is not a complete version");
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		evaluate = null;
	}
	if (typeof evaluate !== "function") return errorResult("registry-error", "no compatibility evaluator is available");
	if (options.skipPackument !== true) {
		const doc = await packumentResilient(name, options);
		if (doc.ok) {
			const picked = pickCompatible(collectVersions(doc.packument), evaluate, wanted);
			if (picked === null) return errorResult("not-found", "no published release of " + name + " accepts " + wanted);
			return {
				ok: true,
				resolution: {
					name: name,
					target: wanted,
					version: picked.version,
					deprecated: picked.deprecated,
					probes: 0,
					source: "packument",
					registry: redactText(registryBase(options))
				},
				manifest: picked.manifest
			};
		}
	}
	return resolveViaNpmWalk(name, wanted, options);
}

let installBusy = false;

/**
 * Move one plugin to one exact version. Everything is re-validated here: the
 * package must already be installed in the profile, the version must exist on
 * the registry and it must accept the running DSH version. The client's opinion
 * is never trusted.
 */
export async function applyPluginVersion(ctx, payload, options = {}) {
	const name = payload && typeof payload.name === "string" ? payload.name.trim() : "";
	const version = payload && typeof payload.version === "string" ? payload.version.trim() : "";
	if (name === "" || version === "") return errorResult("invalid-request", "a plugin name and a version are required");
	if (!PACKAGE_NAME.test(name) || name.length > 214) return errorResult("invalid-name", "\"" + name + "\" is not a valid package name");
	if (!payload || payload.confirm !== true) return errorResult("confirmation-required", "the version change must be confirmed explicitly");
	if (!isCompleteVersion(version)) return errorResult("invalid-version", "\"" + version + "\" is not a complete version");
	if (name === SELF_PACKAGE) {
		return errorResult("self-managed", "the panel cannot replace itself; run the command manually");
	}
	const hostVersion = typeof options.hostVersion === "string" && options.hostVersion !== "" ? options.hostVersion : null;
	if (hostVersion === null) return errorResult("version-unknown", "the running dsh version could not be read");
	if (installBusy) return errorResult("busy", "another plugin install is already running");
	const collected = await collectEntries(ctx, options);
	if (!collected.ok) return collected;
	const entry = collected.entries.find(function (candidate) { return candidate.name === name; });
	if (entry === undefined) return errorResult("unknown-plugin", name + " is not installed in this profile");
	if (collected.profileDir === null) return errorResult("profile-unavailable", "the active profile directory could not be resolved");
	// A git, file or aliased dependency would silently lose its source: `pnpm add
	// name@version` rewrites the spec, so those are never switched from here.
	const spec = profileDependency(collected.profileDir, name);
	if (!isRegistrySpec(spec)) {
		return errorResult("not-from-registry", name + " is installed from \"" + String(spec) + "\"; switching it here would drop that source", { spec: String(spec) });
	}
	const fetched = await fetchPackument(name, options);
	if (!fetched.ok) {
		const code = fetched.error && fetched.error.code === "unpublished" ? "unpublished" : "registry-unavailable";
		return errorResult(code, fetched.error && fetched.error.message ? fetched.error.message : "the registry could not be read");
	}
	const manifest = fetched.packument && fetched.packument.versions ? fetched.packument.versions[version] : null;
	if (!manifest || typeof manifest !== "object") return errorResult("unknown-version", name + "@" + version + " is not published");
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		return errorResult("evaluator-unavailable", "the compatibility evaluator could not be loaded");
	}
	let issue = null;
	try {
		issue = evaluate(manifest, hostVersion);
	} catch (error) {
		return errorResult("invalid-manifest", error && error.message ? error.message : String(error));
	}
	if (issue) {
		return errorResult("incompatible", name + "@" + version + " does not accept dsh " + hostVersion, { requirements: issue.requirements });
	}
	const registry = registryBase(options);
	// Re-check and take the lock in one tick: the awaits above (plugin manager,
	// registry) let a second click pass the early guard, and two installers in
	// one profile would fight over the same lockfile.
	if (installBusy) return errorResult("busy", "another plugin install is already running");
	installBusy = true;
	const hostManager = optionalService(ctx, "pluginManager");
	// An upgrade can go through the host's transactional update: it owns the
	// profile write lock and restores the old version when the install fails.
	// updateBundle requires semver.gt, so a downgrade keeps the direct path.
	if (hostManager && typeof hostManager.updateBundle === "function" && isNewerVersion(version, entry.version)) {
		try {
			let outcome = null;
			try {
				outcome = await hostManager.updateBundle(name, version, { registry: registry });
			} catch (error) {
				return errorResult("install-failed", error && error.message ? error.message : String(error));
			}
			const change = outcome && outcome.result ? outcome.result : null;
			if (!change || change.application === "failed" || change.application === "cancelled") {
				const detail = change && change.error ? (change.error.diagnostic || change.error.code) : "";
				return errorResult("install-failed", detail || "the host plugin manager could not update " + name);
			}
			const actual = readInstalledVersion(collected.profileDir, name);
			if (actual !== version) {
				return errorResult(
					"verify-failed",
					actual === null
						? "the installed manifest could not be read after the install; expected " + version
						: "the profile still reports " + String(actual) + " instead of " + version,
					{ actual: actual }
				);
			}
			let status = "ok";
			try {
				const installedManifest = JSON.parse(readFileSync(join(collected.profileDir, "node_modules", name, "package.json"), "utf8"));
				const remaining = evaluate(installedManifest, hostVersion);
				status = remaining ? "incompatible" : Object.keys(declaredDshRequirements(installedManifest)).length === 0 ? "undeclared" : "ok";
			} catch {
				status = "unknown";
			}
			return { ok: true, action: { name: name, previous: entry.version, installed: actual, status: status, restartRequired: true, log: "" } };
		} finally {
			installBusy = false;
		}
	}
	const runner = typeof options.runInstall === "function" ? options.runInstall : runInstall;
	try {
		const result = await runner({
			cwd: collected.profileDir,
			package: name,
			version: version,
			registry: registry,
			packageManager: packageManagerOf(ctx),
			timeoutMs: typeof options.installTimeoutMs === "number" ? options.installTimeoutMs : INSTALL_TIMEOUT_MS
		});
		const output = typeof result.output === "string" ? result.output : "";
		if (!result.ok) {
			return errorResult("install-failed", redactInstallText(output.slice(-1500)) || "pnpm exited with code " + String(result.exitCode), { exitCode: result.exitCode === undefined ? null : result.exitCode });
		}
		const actual = readInstalledVersion(collected.profileDir, name);
		if (actual !== version) {
			return errorResult(
				"verify-failed",
				actual === null
					? "the installed manifest could not be read after the install; expected " + version
					: "the profile still reports " + String(actual) + " instead of " + version,
				{ actual: actual }
			);
		}
		let status = "ok";
		try {
			const installedManifest = JSON.parse(readFileSync(join(collected.profileDir, "node_modules", name, "package.json"), "utf8"));
			const remaining = evaluate(installedManifest, hostVersion);
			status = remaining ? "incompatible" : Object.keys(declaredDshRequirements(installedManifest)).length === 0 ? "undeclared" : "ok";
		} catch {
			status = "unknown";
		}
		return {
			ok: true,
			action: {
				name: name,
				previous: entry.version,
				installed: actual,
				status: status,
				restartRequired: true,
				log: redactInstallText(output.slice(-1200))
			}
		};
	} finally {
		installBusy = false;
	}
}

/**
 * Update the panel itself to the newest published release. applyPluginVersion
 * refuses this package on purpose (it is the view the user is looking at), so
 * the self-update has its own flow: the target is always the registry's latest
 * dist-tag, the request must be confirmed, and the same install lock, manifest
 * verification and host compatibility check guard the install. A restart is
 * still required before the new build can load.
 */
export async function updatePanelPlugin(ctx, payload, options = {}) {
	if (!payload || payload.confirm !== true) return errorResult("confirmation-required", "the plugin update must be confirmed explicitly");
	const hostVersion = typeof options.hostVersion === "string" && options.hostVersion !== "" ? options.hostVersion : null;
	if (hostVersion === null) return errorResult("version-unknown", "the running dsh version could not be read");
	if (installBusy) return errorResult("busy", "another plugin install is already running");
	const collected = await collectEntries(ctx, options);
	if (!collected.ok) return collected;
	const entry = collected.entries.find(function (candidate) { return candidate.name === SELF_PACKAGE; });
	if (entry === undefined) return errorResult("unknown-plugin", SELF_PACKAGE + " is not installed in this profile");
	if (collected.profileDir === null) return errorResult("profile-unavailable", "the active profile directory could not be resolved");
	const spec = profileDependency(collected.profileDir, SELF_PACKAGE);
	if (!isRegistrySpec(spec)) {
		return errorResult("not-from-registry", SELF_PACKAGE + " is installed from \"" + String(spec) + "\"; updating it here would drop that source", { spec: String(spec) });
	}
	const fetched = await fetchPackument(SELF_PACKAGE, Object.assign({}, options, { refresh: true }));
	if (!fetched.ok) {
		const code = fetched.error && fetched.error.code === "unpublished" ? "unpublished" : "registry-unavailable";
		return errorResult(code, fetched.error && fetched.error.message ? fetched.error.message : "the registry could not be read");
	}
	const latest = distTagLatest(fetched.packument);
	if (latest === null || !isCompleteVersion(latest)) {
		return errorResult("unpublished", SELF_PACKAGE + " has no usable latest dist-tag");
	}
	const manifest = fetched.packument && fetched.packument.versions ? fetched.packument.versions[latest] : null;
	if (!manifest || typeof manifest !== "object") return errorResult("unknown-version", SELF_PACKAGE + "@" + latest + " is not published");
	const previous = readInstalledVersion(collected.profileDir, SELF_PACKAGE) || entry.version || null;
	if (previous !== null && isCompleteVersion(previous) && !isNewerVersion(latest, previous)) {
		return errorResult("up-to-date", SELF_PACKAGE + " " + previous + " is already the newest release");
	}
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		return errorResult("evaluator-unavailable", "the compatibility evaluator could not be loaded");
	}
	let issue = null;
	try {
		issue = evaluate(manifest, hostVersion);
	} catch (error) {
		return errorResult("invalid-manifest", error && error.message ? error.message : String(error));
	}
	if (issue) {
		return errorResult("incompatible", SELF_PACKAGE + "@" + latest + " does not accept dsh " + hostVersion, { requirements: issue.requirements });
	}
	const registry = registryBase(options);
	// Re-check and take the lock in one tick: the awaits above (plugin manager,
	// registry) let a second click pass the early guard, and two installers in
	// one profile would fight over the same lockfile.
	if (installBusy) return errorResult("busy", "another plugin install is already running");
	installBusy = true;
	const runner = typeof options.runInstall === "function" ? options.runInstall : runInstall;
	try {
		const result = await runner({
			cwd: collected.profileDir,
			package: SELF_PACKAGE,
			version: latest,
			registry: registry,
			packageManager: packageManagerOf(ctx),
			timeoutMs: typeof options.installTimeoutMs === "number" ? options.installTimeoutMs : INSTALL_TIMEOUT_MS
		});
		const output = typeof result.output === "string" ? result.output : "";
		if (!result.ok) {
			return errorResult("install-failed", redactInstallText(output.slice(-1500)) || "pnpm exited with code " + String(result.exitCode), { exitCode: result.exitCode === undefined ? null : result.exitCode });
		}
		const actual = readInstalledVersion(collected.profileDir, SELF_PACKAGE);
		if (actual !== latest) {
			return errorResult(
				"verify-failed",
				actual === null
					? "the installed manifest could not be read after the install; expected " + latest
					: "the profile still reports " + String(actual) + " instead of " + latest,
				{ actual: actual }
			);
		}
		let status = "ok";
		try {
			const installedManifest = JSON.parse(readFileSync(join(collected.profileDir, "node_modules", SELF_PACKAGE, "package.json"), "utf8"));
			const remaining = evaluate(installedManifest, hostVersion);
			status = remaining ? "incompatible" : Object.keys(declaredDshRequirements(installedManifest)).length === 0 ? "undeclared" : "ok";
		} catch {
			status = "unknown";
		}
		return {
			ok: true,
			action: {
				name: SELF_PACKAGE,
				previous: previous,
				installed: actual,
				status: status,
				restartRequired: true,
				log: redactInstallText(output.slice(-1200))
			}
		};
	} finally {
		installBusy = false;
	}
}
