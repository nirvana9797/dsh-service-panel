/**
 * Pre-update plugin compatibility probe.
 *
 * The panel asks the plugin manager which packages the active profile installs,
 * reads each package manifest, and checks its declared DSH requirement against
 * the version the user is about to install. DSH's own app-boot evaluator is
 * reused when it is reachable; otherwise a small semver-range matcher keeps the
 * check useful in tests and in minimal hosts.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { compareVersions } from "./version.js";

/** Read an optional service without making it a hard inject dependency. */
function optionalService(ctx, name) {
	if (!ctx) return null;
	try {
		const reflect = ctx.reflect;
		if (reflect && typeof reflect.get === "function") {
			const value = reflect.get(name, false);
			if (value !== undefined && value !== null) return value;
		}
	} catch {
		/* an inactive context must not break the probe */
	}
	try {
		const value = ctx[name];
		return value === undefined ? null : value;
	} catch {
		return null;
	}
}

const WILDCARDS = new Set(["*", "x", "X"]);
const PARTIAL_VERSION = /^(\d+|x|X|\*)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function parsePartial(value) {
	if (typeof value !== "string") return null;
	const text = value.trim().replace(/^v/, "");
	if (text === "") return { major: null, minor: null, patch: null, pre: [] };
	const matched = PARTIAL_VERSION.exec(text);
	if (!matched) return null;
	const part = (raw) => raw === undefined || WILDCARDS.has(raw) ? null : Number(raw);
	return {
		major: part(matched[1]),
		minor: part(matched[2]),
		patch: part(matched[3]),
		pre: matched[4] === undefined ? [] : matched[4].split(".")
	};
}

function versionText(parts) {
	if (!parts || parts.major === null || parts.major === undefined) return null;
	const core = parts.major + "." + (parts.minor ?? 0) + "." + (parts.patch ?? 0);
	return parts.pre && parts.pre.length > 0 ? core + "-" + parts.pre.join(".") : core;
}

function testComparator(target, comparator) {
	const diff = compareVersions(target, comparator.version);
	if (!Number.isFinite(diff)) return false;
	switch (comparator.op) {
		case ">": return diff > 0;
		case ">=": return diff >= 0;
		case "<": return diff < 0;
		case "<=": return diff <= 0;
		case "=": return diff === 0;
		default: return false;
	}
}

function nextMajor(parts) {
	return versionText({ major: parts.major + 1, minor: 0, patch: 0, pre: ["0"] });
}

function nextMinor(parts) {
	return versionText({ major: parts.major, minor: (parts.minor ?? 0) + 1, patch: 0, pre: ["0"] });
}

function nextPatch(parts) {
	return versionText({ major: parts.major, minor: parts.minor ?? 0, patch: (parts.patch ?? 0) + 1, pre: ["0"] });
}

function upperForCaret(parts) {
	if (parts.major > 0) return nextMajor(parts);
	if (parts.minor === null) return nextMajor(parts);
	if (parts.minor > 0) return nextMinor(parts);
	if (parts.patch === null) return nextMinor(parts);
	return nextPatch(parts);
}

function expandToken(token) {
	const text = token.trim();
	if (text === "" || text === "*" || text === "x" || text === "X") return [];
	let operator = "=";
	let body = text;
	const matched = /^(>=|<=|>|<|=|\^|~)\s*(.+)$/.exec(text);
	if (matched) {
		operator = matched[1];
		body = matched[2];
	}
	if (operator === "^" || operator === "~") {
		const parts = parsePartial(body);
		if (!parts || parts.major === null) return null;
		const lower = parts.patch === null
			? versionText({ major: parts.major, minor: parts.minor ?? 0, patch: 0, pre: ["0"] })
			: versionText(parts);
		const upper = operator === "^" ? upperForCaret(parts) : (parts.minor === null ? nextMajor(parts) : nextMinor(parts));
		return [{ op: ">=", version: lower }, { op: "<", version: upper }];
	}
	const parts = parsePartial(body);
	if (!parts || parts.major === null) return null;
	if (parts.minor === null) {
		const floor = versionText({ major: parts.major, minor: 0, patch: 0, pre: ["0"] });
		if (operator === ">=") return [{ op: ">=", version: floor }];
		if (operator === ">") return [{ op: ">=", version: nextMajor(parts) }];
		if (operator === "<") return [{ op: "<", version: floor }];
		if (operator === "<=") return [{ op: "<", version: nextMajor(parts) }];
		return [{ op: ">=", version: floor }, { op: "<", version: nextMajor(parts) }];
	}
	const full = versionText(parts);
	if (parts.patch === null) {
		const floor = versionText({ major: parts.major, minor: parts.minor, patch: 0, pre: ["0"] });
		if (operator === ">=") return [{ op: ">=", version: floor }];
		if (operator === ">") return [{ op: ">=", version: nextMinor(parts) }];
		if (operator === "<") return [{ op: "<", version: floor }];
		if (operator === "<=") return [{ op: "<", version: nextMinor(parts) }];
		return [{ op: ">=", version: floor }, { op: "<", version: nextMinor(parts) }];
	}
	return [{ op: operator, version: full }];
}

function expandHyphen(text) {
	const matched = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(text);
	if (!matched) return null;
	const lowerParts = parsePartial(matched[1]);
	const upperParts = parsePartial(matched[2]);
	if (!lowerParts || lowerParts.major === null || !upperParts || upperParts.major === null) return null;
	const lower = versionText(lowerParts);
	let upperComparators;
	if (upperParts.minor === null) upperComparators = [{ op: "<", version: nextMajor(upperParts) }];
	else if (upperParts.patch === null) upperComparators = [{ op: "<", version: nextMinor(upperParts) }];
	else upperComparators = [{ op: "<=", version: versionText(upperParts) }];
	return [{ op: ">=", version: lower }, ...upperComparators];
}

function expandSet(text) {
	const source = text.trim();
	if (source === "" || source === "*") return [];
	const hyphen = expandHyphen(source);
	if (hyphen) return hyphen;
	const comparators = [];
	for (const token of source.split(/\s+/)) {
		const expanded = expandToken(token);
		if (expanded === null) return null;
		comparators.push(...expanded);
	}
	return comparators;
}

/** Minimal semver range matcher used only when DSH's own semver is unavailable. */
export function satisfiesRange(version, range) {
	const target = String(version).trim().replace(/^v/, "");
	const sets = String(range).split("||");
	for (const set of sets) {
		const comparators = expandSet(set);
		if (comparators === null) continue;
		if (comparators.every((comparator) => testComparator(target, comparator))) return true;
	}
	return false;
}

/**
 * The same contract as dsh-app-boot's evaluatePluginCompatibility: engines.dsh
 * wins when present; otherwise only DSH peer dependencies are considered.
 */
export function evaluateManifestCompatibility(manifest, targetVersion, satisfies = satisfiesRange) {
	if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
		throw new TypeError("plugin manifest must be an object");
	}
	const requirements = {};
	let checked = false;
	if (manifest.engines !== undefined && manifest.engines !== null) {
		if (typeof manifest.engines !== "object" || Array.isArray(manifest.engines)) {
			throw new TypeError("plugin manifest engines must be an object");
		}
		if (manifest.engines.dsh !== undefined && manifest.engines.dsh !== null) {
			checked = true;
			const range = String(manifest.engines.dsh);
			if (!satisfies(targetVersion, range)) requirements["engines.dsh"] = range;
		}
	}
	if (!checked && manifest.peerDependencies !== undefined && manifest.peerDependencies !== null) {
		if (typeof manifest.peerDependencies !== "object" || Array.isArray(manifest.peerDependencies)) {
			throw new TypeError("plugin manifest peerDependencies must be an object");
		}
		for (const [name, raw] of Object.entries(manifest.peerDependencies)) {
			if (name !== "@deepseek-ai/dsh" && !name.startsWith("@deepseek-ai/dsh-")) continue;
			checked = true;
			let range = String(raw);
			if (range.startsWith("workspace:")) range = targetVersion;
			if (!satisfies(targetVersion, range)) requirements["peerDependencies." + name] = range;
		}
	}
	if (!checked || Object.keys(requirements).length === 0) return null;
	return {
		name: typeof manifest.name === "string" ? manifest.name : "",
		version: typeof manifest.version === "string" ? manifest.version : "",
		requirements
	};
}

let evaluatorPromise = null;

function runtimeBases() {
	const bases = [];
	if (typeof process !== "undefined" && typeof process.argv?.[1] === "string" && process.argv[1] !== "") bases.push(process.argv[1]);
	bases.push(import.meta.url);
	return bases;
}

function loadSemverSatisfies() {
	for (const base of runtimeBases()) {
		try {
			const require = createRequire(base);
			const semver = require("semver");
			if (semver && typeof semver.satisfies === "function") {
				return (version, range) => semver.satisfies(version, range, { includePrerelease: true });
			}
		} catch {
			/* try the next resolution base */
		}
	}
	return null;
}

async function loadRuntimeEvaluator() {
	for (const base of runtimeBases()) {
		try {
			const require = createRequire(base);
			const entry = require.resolve("@deepseek-ai/dsh-app-boot");
			const loaded = await import(pathToFileURL(entry).href);
			const evaluate = loaded.evaluatePluginCompatibility ?? loaded.default?.evaluatePluginCompatibility;
			if (typeof evaluate === "function") {
				return (manifest, targetVersion) => evaluate(manifest, {}, targetVersion);
			}
		} catch {
			/* app-boot is not reachable from this host; use the local matcher */
		}
	}
	const satisfies = loadSemverSatisfies() ?? satisfiesRange;
	return (manifest, targetVersion) => evaluateManifestCompatibility(manifest, targetVersion, satisfies);
}

function runtimeEvaluator() {
	if (evaluatorPromise === null) evaluatorPromise = loadRuntimeEvaluator();
	return evaluatorPromise;
}

function readManifestFor(bundle, pluginPackages, parentUrl, profileDir) {
	if (bundle === null || bundle === undefined || typeof bundle.name !== "string") return null;
	if (pluginPackages && typeof pluginPackages.packageOf === "function") {
		try {
			const found = pluginPackages.packageOf(bundle.name, parentUrl);
			if (found && found.manifest) return { manifest: found.manifest, version: found.version };
			if (found && typeof found.manifestPath === "string") {
				return { manifest: JSON.parse(readFileSync(found.manifestPath, "utf8")), version: found.version };
			}
		} catch {
			/* fall back to the profile node_modules path */
		}
	}
	if (typeof profileDir === "string" && profileDir !== "") {
		try {
			const manifestPath = join(profileDir, "node_modules", bundle.name, "package.json");
			return { manifest: JSON.parse(readFileSync(manifestPath, "utf8")), version: null };
		} catch {
			/* the package may be supplied by the installation instead */
		}
	}
	return null;
}

function errorResult(code, message) {
	return { ok: false, error: { code, message, details: {} } };
}

/**
 * Inspect every installed profile bundle and report those whose DSH requirement
 * does not include "targetVersion". The probe never blocks the update: a host
 * without the plugin manager simply reports that it could not check.
 */
export async function checkPluginCompatibility(ctx, targetVersion, options = {}) {
	if (typeof targetVersion !== "string" || targetVersion.trim() === "") {
		return errorResult("invalid-version", "a target version is required");
	}
	const target = targetVersion.trim();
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
	const installed = (Array.isArray(bundles) ? bundles : [])
		.filter((bundle) => bundle && bundle.installed === true && bundle.availability !== "missing")
		.sort((a, b) => String(a.name).localeCompare(String(b.name)));
	const pluginPackages = optionalService(ctx, "pluginPackages");
	const profileContext = optionalService(ctx, "profileContext");
	const parentUrl = ctx.baseUrl || ctx.loader?.config?.baseUrl || (profileContext && profileContext.dir ? pathToFileURL(join(profileContext.dir, "package.json")).href : import.meta.url);
	const evaluate = options.evaluator ?? (await runtimeEvaluator());
	const plugins = [];
	let checked = 0;
	let skipped = 0;
	for (const bundle of installed) {
		const found = options.readManifest
			? options.readManifest(bundle)
			: readManifestFor(bundle, pluginPackages, parentUrl, profileContext && profileContext.dir);
		if (!found || !found.manifest) {
			skipped += 1;
			continue;
		}
		try {
			const issue = evaluate(found.manifest, target);
			checked += 1;
			if (issue) {
				plugins.push({
					name: issue.name || bundle.name,
					version: issue.version || found.version || bundle.version || null,
					requirements: issue.requirements,
					enabled: bundle.enabled !== false
				});
			}
		} catch {
			skipped += 1;
		}
	}
	return {
		ok: true,
		compatibility: {
			target,
			total: installed.length,
			checked,
			skipped,
			plugins
		}
	};
}
