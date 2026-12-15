/**
 * Replacement suggestions for plugins that reject a target DSH version.
 *
 * The compatibility report answers "which plugins would break on 0.3.0?".
 * This module answers the next question: "what could stand in for the broken
 * ones?" Candidates come from three places, in this order of trust:
 *
 *   1. plugins already installed and compatible with the target (they are in
 *      the profile, so switching is a menu toggle rather than an install),
 *   2. npm packages that declare a DSH requirement admitting the target,
 *   3. the same, when only an older release of that package admits it.
 *
 * Similarity is keyword first, name second, description third — the same
 * signal a person uses when reading the plugin market, and every suggestion
 * carries the reasons it was suggested so the list can be audited instead of
 * trusted. Nothing here installs, removes or mutates anything: the panel only
 * offers the command.
 */

import { compareVersions } from "./version.js";
import { optionalService, readManifestFor, resolveEvaluator, isCompleteVersion } from "./plugin-compat.js";
import { fetchPackument, registryBase } from "./plugin-upgrade.js";

/**
 * Words that appear on nearly every plugin and therefore say nothing about what
 * it does. Filtering them is what keeps "dsh" from matching everything.
 */
const GENERIC_TOKENS = new Set([
	"dsh", "dsh-plugin", "dsh-plugins", "dsh-service", "plugin", "plugins", "deepseek",
	"ai", "app", "apps", "tool", "tools", "toolkit", "extension", "extensions",
	"harness", "cli", "ui", "web", "node", "npm", "typescript", "panel", "widget",
	"插件", "面板", "工具", "扩展"
]);

/** A token counts as a DSH marker when it carries the platform name. */
const PLATFORM_HINTS = ["dsh", "deepseek-ai/dsh", "dsh-plugin", "dsh-service"];

const SEARCH_SIZE = 60;
/** Candidate manifests fetched per plugin; each one is a registry request. */
const CANDIDATE_FETCH_LIMIT = 12;
const CANDIDATE_CONCURRENCY = 4;
const DEFAULT_LIMIT = 3;
/** A candidate below this score is a coincidence, not a replacement. */
const MIN_SCORE = 4;
const MAX_VERSIONS_TRIED = 24;
/** npm placeholder publishes such as 0.0.0-stage are never a real release. */
const JUNK_VERSION = /^0\.0\.0(?:-|$)/;
/**
 * Registry searches are cached: clicking "find replacements" twice for the same
 * plugin, or searching two plugins with the same terms, must not spend another
 * request against the registry's anonymous rate limit.
 */
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 100;
const searchCache = new Map();

/** Drop the cached searches so the next read hits the registry again. */
export function resetAlternativesSearchCache() {
	searchCache.clear();
}

function rememberSearch(key, value, at) {
	if (searchCache.size >= SEARCH_CACHE_MAX) {
		for (const entry of searchCache) {
			if (at - entry[1].at >= SEARCH_CACHE_TTL_MS) searchCache.delete(entry[0]);
		}
		while (searchCache.size >= SEARCH_CACHE_MAX) {
			const oldest = searchCache.keys().next();
			if (oldest.done) break;
			searchCache.delete(oldest.value);
		}
	}
	searchCache.set(key, { at: at, value: value });
}

function tokenize(text) {
	const tokens = new Set();
	if (typeof text !== "string" || text === "") return tokens;
	for (const raw of text.toLowerCase().split(/[\s,;/|·、，。()（）\[\]【】:："'!?？！_-]+/)) {
		const token = raw.trim();
		if (token.length < 2) continue;
		if (GENERIC_TOKENS.has(token)) continue;
		tokens.add(token);
	}
	return tokens;
}

/** ASCII words and CJK bigrams: a description is prose, not a keyword list. */
function descriptionTokens(text) {
	const tokens = new Set();
	if (typeof text !== "string" || text === "") return tokens;
	for (const word of text.toLowerCase().match(/[a-z][a-z0-9]*/g) || []) {
		if (word.length >= 3 && !GENERIC_TOKENS.has(word)) tokens.add(word);
	}
	for (const run of text.match(/[\u4000-\u9fff]{2,}/g) || []) {
		if (run.length <= 4) {
			if (!GENERIC_TOKENS.has(run)) tokens.add(run);
			continue;
		}
		for (let index = 0; index + 1 < run.length; index += 1) {
			const bigram = run.slice(index, index + 2);
			if (!GENERIC_TOKENS.has(bigram)) tokens.add(bigram);
		}
	}
	return tokens;
}

function intersect(left, right) {
	const hits = [];
	for (const value of left) if (right.has(value)) hits.push(value);
	return hits;
}

/** The searchable identity of one installed plugin. */
function describePlugin(manifest, fallbackName) {
	const name = typeof manifest.name === "string" && manifest.name !== "" ? manifest.name : fallbackName;
	const keywords = Array.isArray(manifest.keywords) ? manifest.keywords.filter((item) => typeof item === "string") : [];
	const keywordTokens = tokenize(keywords.join(" "));
	const nameTokens = tokenize(name.replace(/^@[^/]+\//, ""));
	const description = typeof manifest.description === "string" ? manifest.description : "";
	// Keywords first, then the bare name without its platform prefix (e.g.
	// "log", "console" for "dsh-log-console"): the most specific words
	// available for a search, in order and without duplicates.
	const searchTerms = [];
	for (const token of Array.from(keywordTokens).slice(0, 3).concat(Array.from(nameTokens).slice(0, 2))) {
		if (!searchTerms.includes(token)) searchTerms.push(token);
	}
	return {
		name,
		keywords,
		description,
		keywordTokens,
		nameTokens,
		descriptionTokens: descriptionTokens(description),
		searchTerms
	};
}

function hasPlatformHint(name, keywords) {
	const haystack = [name, ...(Array.isArray(keywords) ? keywords : [])].join(" ").toLowerCase();
	return PLATFORM_HINTS.some((hint) => haystack.includes(hint));
}

function declaresDsh(manifest) {
	const engines = manifest && manifest.engines;
	if (engines && typeof engines === "object" && engines.dsh !== undefined && engines.dsh !== null) return true;
	const peers = manifest && manifest.peerDependencies;
	if (peers && typeof peers === "object") {
		return Object.keys(peers).some((name) => name === "@deepseek-ai/dsh" || name.startsWith("@deepseek-ai/dsh-"));
	}
	return false;
}

function scoreCandidate(subject, candidate) {
	let score = 0;
	const reasons = [];
	const keywordHits = intersect(subject.keywordTokens, candidate.keywordTokens);
	if (keywordHits.length > 0) {
		score += Math.min(keywordHits.length, 3) * 4;
		reasons.push({ kind: "keyword", values: keywordHits.slice(0, 3) });
	}
	const nameHits = intersect(subject.nameTokens, candidate.nameTokens);
	if (nameHits.length > 0) {
		score += Math.min(nameHits.length, 2) * 3;
		reasons.push({ kind: "name", values: nameHits.slice(0, 2) });
	}
	if (candidate.descriptionTokens !== undefined) {
		const descriptionHits = intersect(subject.descriptionTokens, candidate.descriptionTokens);
		if (descriptionHits.length > 0) {
			score += Math.min(descriptionHits.length, 3);
			reasons.push({ kind: "description", values: descriptionHits.slice(0, 2) });
		}
	}
	return { score, reasons };
}

function errorResult(code, message) {
	return { ok: false, error: { code, message, details: {} } };
}

function isPrerelease(version) {
	if (typeof version !== "string") return false;
	return version.split("+")[0].includes("-");
}

/**
 * Newest published version of a candidate that admits the target. Deprecated
 * releases are skipped, and prereleases only count when the target itself is a
 * prerelease — the same policy the version plan uses, so a suggestion never
 * points at a release the plan would refuse to install.
 */
function pickVersion(packument, target, evaluate) {
	const tags = packument && packument["dist-tags"];
	const latest = tags && typeof tags.latest === "string" ? tags.latest : null;
	const versions = packument && packument.versions && typeof packument.versions === "object" ? packument.versions : {};
	const allowPrerelease = isPrerelease(target);
	const tryVersion = (version) => {
		if (!isCompleteVersion(version) || JUNK_VERSION.test(version)) return { state: "skip" };
		const manifest = versions[version];
		if (!manifest || typeof manifest !== "object") return { state: "unknown" };
		if (manifest.deprecated) return { state: "skip" };
		if (!allowPrerelease && isPrerelease(version)) return { state: "skip" };
		try {
			// Undeclared plugins accept every runtime, which is exactly how the
			// compatibility report treats them.
			if (!declaresDsh(manifest)) return { state: "compatible", manifest, undeclared: true };
			// dsh-app-boot answers undefined for compatible and an issue object
			// otherwise; the local matcher answers null. Both mean compatible.
			const issue = evaluate(manifest, target);
			return issue === null || issue === undefined
				? { state: "compatible", manifest }
				: { state: "incompatible" };
		} catch {
			return { state: "unknown" };
		}
	};
	if (latest !== null) {
		const tried = tryVersion(latest);
		if (tried.state === "compatible") {
			return { version: latest, manifest: tried.manifest, latest: true, undeclared: tried.undeclared === true };
		}
	}
	// Filter out releases that can never be picked before applying the budget:
	// a package with a long prerelease or deprecation history must not push an
	// older compatible stable release out of reach.
	const ordered = Object.keys(versions)
		.filter((version) => version !== latest)
		.filter((version) => isCompleteVersion(version) && !JUNK_VERSION.test(version))
		.filter((version) => allowPrerelease || !isPrerelease(version))
		.filter((version) => !(versions[version] && typeof versions[version] === "object" && versions[version].deprecated))
		.sort((a, b) => {
			const diff = compareVersions(b, a);
			return Number.isFinite(diff) ? diff : 0;
		});
	let seen = 0;
	for (const version of ordered) {
		seen += 1;
		if (seen > MAX_VERSIONS_TRIED) break;
		const tried = tryVersion(version);
		if (tried.state === "compatible") {
			return { version, manifest: tried.manifest, latest: false, undeclared: tried.undeclared === true };
		}
	}
	return null;
}

async function mapLimit(items, limit, worker) {
	const results = new Array(items.length);
	let cursor = 0;
	const runners = new Array(Math.min(limit, items.length)).fill(null).map(async () => {
		for (;;) {
			const index = cursor;
			cursor += 1;
			if (index >= items.length) return;
			results[index] = await worker(items[index], index);
		}
	});
	await Promise.all(runners);
	return results;
}

/** Only http(s) links are safe to render as an anchor. */
function safeHref(value) {
	if (typeof value !== "string" || value === "") return null;
	try {
		const parsed = new URL(value);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
	} catch {
		return null;
	}
}

/** One canonical package shape: deduplicated by name, with only http(s) links. */
function normalizePackages(packages) {
	const seen = new Set();
	const list = [];
	for (const pkg of Array.isArray(packages) ? packages : []) {
		if (!pkg || typeof pkg.name !== "string" || pkg.name === "" || seen.has(pkg.name)) continue;
		seen.add(pkg.name);
		list.push({
			name: pkg.name,
			version: typeof pkg.version === "string" ? pkg.version : null,
			description: typeof pkg.description === "string" ? pkg.description : "",
			keywords: Array.isArray(pkg.keywords) ? pkg.keywords.filter((item) => typeof item === "string") : [],
			date: typeof pkg.date === "string" ? pkg.date : null,
			href: safeHref(pkg.href)
		});
	}
	return list;
}

/** Custom search hooks and the HTTP path answer the same shape; enforce it. */
function normalizeSearchResult(result) {
	if (!result || typeof result !== "object") {
		return errorResult("registry-error", "the registry search returned no usable answer");
	}
	if (result.ok !== true) {
		const error = result.error && typeof result.error === "object" ? result.error : {};
		return errorResult(
			typeof error.code === "string" && error.code !== "" ? error.code : "registry-error",
			typeof error.message === "string" && error.message !== "" ? error.message : "registry search failed"
		);
	}
	if (!Array.isArray(result.packages)) {
		return errorResult("registry-error", "the registry search returned no package list");
	}
	const packages = normalizePackages(result.packages);
	return {
		ok: true,
		total: typeof result.total === "number" ? result.total : packages.length,
		packages
	};
}

/** Registry search: one request, tolerant of every failure shape. */
async function searchRegistry(registry, query, options) {
	if (typeof options.search === "function") {
		try {
			return normalizeSearchResult(await options.search(query));
		} catch (error) {
			return errorResult("registry-unreachable", error && error.message ? error.message : String(error));
		}
	}
	const clock = typeof options.now === "function" ? options.now : Date.now;
	const ttl = typeof options.searchTtlMs === "number" && options.searchTtlMs >= 0 ? options.searchTtlMs : SEARCH_CACHE_TTL_MS;
	const key = registry + "|" + query;
	if (ttl > 0) {
		const cached = searchCache.get(key);
		if (cached !== undefined && clock() - cached.at < ttl) return cached.value;
	}
	const fetcher = typeof options.fetch === "function" ? options.fetch : globalThis.fetch;
	if (typeof fetcher !== "function") return errorResult("fetch-unavailable", "this host cannot reach the npm registry");
	const url = registry + "/-/v1/search?text=" + encodeURIComponent(query) + "&size=" + SEARCH_SIZE;
	const controller = typeof AbortController === "function" ? new AbortController() : null;
	const timer = controller === null ? null : setTimeout(() => {
		try {
			controller.abort();
		} catch {
			/* surfaced through the catch below */
		}
	}, 8000);
	try {
		const response = await fetcher(url, {
			headers: { accept: "application/json", "user-agent": "dsh-service-panel" },
			signal: controller === null ? undefined : controller.signal
		});
		if (!response || !response.ok) return errorResult("registry-error", "the registry answered HTTP " + (response ? response.status : "?"));
		const body = await response.json();
		const objects = body && Array.isArray(body.objects) ? body.objects : [];
		const packages = normalizePackages(objects.map((entry) => {
			const pkg = entry && entry.package;
			if (!pkg || typeof pkg.name !== "string") return null;
			return {
				name: pkg.name,
				version: pkg.version,
				description: pkg.description,
				keywords: pkg.keywords,
				date: pkg.date,
				href: pkg.links && pkg.links.npm
			};
		}).filter(Boolean));
		const value = {
			ok: true,
			total: typeof body?.total === "number" ? body.total : packages.length,
			packages
		};
		// Only a real registry answer is remembered: an injected hook stays live and
		// a failure stays retryable.
		if (ttl > 0) rememberSearch(key, value, clock());
		return value;
	} catch (error) {
		return errorResult("registry-unreachable", error && error.message ? error.message : String(error));
	} finally {
		if (timer !== null) clearTimeout(timer);
	}
}

function readPackument(name, options) {
	if (typeof options.packument === "function") return options.packument(name);
	return fetchPackument(name, { fetch: options.fetch, registry: options.registry });
}

/**
 * Suggestions for every incompatible plugin, or for the ones named in
 * `payload.plugins`. A registry that cannot be reached degrades to "installed
 * candidates only" instead of failing the whole answer.
 */
export async function pluginAlternatives(ctx, payload = {}, options = {}) {
	const target = typeof payload.version === "string" ? payload.version.trim() : "";
	if (target === "" || !isCompleteVersion(target)) {
		return errorResult("invalid-version", "a complete target version is required, for example 0.3.0");
	}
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
	let evaluate;
	try {
		evaluate = await resolveEvaluator(options.evaluator);
	} catch {
		return errorResult("evaluator-unavailable", "the compatibility evaluator is not available");
	}
	const pluginPackages = optionalService(ctx, "pluginPackages");
	const profileContext = optionalService(ctx, "profileContext");
	const profileDir = profileContext && typeof profileContext.dir === "string" ? profileContext.dir : null;
	const parentUrl = ctx.baseUrl || ctx.loader?.config?.baseUrl || import.meta.url;

	const inventory = [];
	for (const bundle of Array.isArray(bundles) ? bundles : []) {
		if (!bundle || bundle.installed !== true || bundle.availability === "missing") continue;
		let found = null;
		try {
			found = typeof options.readManifest === "function"
				? options.readManifest(bundle)
				: readManifestFor(bundle, pluginPackages, parentUrl, profileDir);
		} catch {
			found = null;
		}
		const manifest = found && found.manifest && typeof found.manifest === "object" ? found.manifest : null;
		if (manifest === null) continue;
		const name = typeof manifest.name === "string" && manifest.name !== "" ? manifest.name : String(bundle.name || "");
		if (name === "") continue;
		let incompatible = false;
		let requirements = {};
		try {
			const issue = declaresDsh(manifest) ? evaluate(manifest, target) : null;
			if (issue) {
				incompatible = true;
				requirements = issue.requirements && typeof issue.requirements === "object" ? issue.requirements : {};
			}
		} catch {
			// An unreadable manifest is not a compatibility verdict; it simply has
			// nothing to suggest a replacement for.
		}
		inventory.push({
			name,
			version: typeof manifest.version === "string" ? manifest.version : null,
			manifest,
			enabled: bundle.enabled !== false,
			incompatible,
			requirements,
			profile: describePlugin(manifest, name)
		});
	}

	const requested = Array.isArray(payload.plugins)
		? payload.plugins.filter((name) => typeof name === "string" && name !== "")
		: [];
	const broken = inventory.filter((entry) => entry.incompatible && (requested.length === 0 || requested.includes(entry.name)));
	if (broken.length === 0) {
		return { ok: true, alternatives: { target, searched: 0, registry: registryBase(options), plugins: [] } };
	}
	const healthy = inventory.filter((entry) => !entry.incompatible && entry.enabled);
	const limit = Number.isFinite(payload.limit) && payload.limit > 0 ? Math.min(Math.floor(payload.limit), 5) : DEFAULT_LIMIT;
	const registry = registryBase(options);
	const taken = new Set(inventory.map((entry) => entry.name));

	const plugins = [];
	for (const subject of broken) {
		// Installed-and-compatible plugins first: switching to one costs a toggle,
		// not a download, and it cannot break the profile it already runs on.
		const local = healthy
			.filter((entry) => entry.name !== subject.name)
			.map((entry) => {
				const { score, reasons } = scoreCandidate(subject.profile, {
					keywordTokens: entry.profile.keywordTokens,
					nameTokens: entry.profile.nameTokens,
					descriptionTokens: entry.profile.descriptionTokens
				});
				return {
					name: entry.name,
					version: entry.version,
					score,
					reasons,
					installed: true,
					compatible: true,
					target,
					description: typeof entry.manifest.description === "string" ? entry.manifest.description : "",
					href: null
				};
			})
			.filter((entry) => entry.score >= MIN_SCORE)
			.sort((a, b) => b.score - a.score);

		const query = subject.profile.searchTerms.join(" ").trim();
		let degraded = null;
		let searched = 0;
		let suggestions = [];
		if (query === "") {
			degraded = "no-query";
		} else {
			let searchedResult = await searchRegistry(registry, query, options);
			// A multi-word query can be too narrow for the registry search; a
			// single broad term is the fallback before giving up on npm.
			if (searchedResult.ok && searchedResult.packages.length === 0 && subject.profile.searchTerms.length > 1) {
				const broad = await searchRegistry(registry, subject.profile.searchTerms[0], options);
				if (broad.ok && broad.packages.length > 0) searchedResult = broad;
			}
			if (!searchedResult.ok) {
				degraded = searchedResult.error.code || "registry-error";
			} else {
				searched = Array.isArray(searchedResult.packages) ? searchedResult.packages.length : 0;
				const pool = searchedResult.packages
					.filter((pkg) => !taken.has(pkg.name) && pkg.name !== subject.name)
					.map((pkg) => {
						const candidate = describePlugin({ name: pkg.name, keywords: pkg.keywords, description: pkg.description }, pkg.name);
						const { score, reasons } = scoreCandidate(subject.profile, candidate);
						return { pkg, score, reasons };
					})
					// Keep only packages that look like DSH plugins before spending a
					// registry request on each of them.
					.filter((entry) => hasPlatformHint(entry.pkg.name, entry.pkg.keywords) || entry.score >= MIN_SCORE * 2)
					.sort((a, b) => b.score - a.score)
					.slice(0, CANDIDATE_FETCH_LIMIT);
				const checked = await mapLimit(pool, CANDIDATE_CONCURRENCY, async (entry) => {
					try {
						const packument = await readPackument(entry.pkg.name, options);
						if (!packument || packument.ok !== true) return null;
						const picked = pickVersion(packument.packument, target, evaluate);
						if (picked === null) return null;
						const manifest = picked.manifest || {};
						if (!declaresDsh(manifest) && !hasPlatformHint(entry.pkg.name, entry.pkg.keywords)) return null;
						return {
							name: entry.pkg.name,
							version: picked.version,
							score: entry.score,
							reasons: entry.reasons,
							installed: false,
							compatible: true,
							target,
							pinned: picked.latest !== true,
							undeclared: picked.undeclared === true,
							description: typeof manifest.description === "string" && manifest.description !== ""
								? manifest.description
								: entry.pkg.description,
							href: safeHref(entry.pkg.href)
						};
					} catch {
						return null;
					}
				});
				suggestions = checked.filter((entry) => entry !== null && entry.score >= MIN_SCORE);
			}
		}
		suggestions.sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name)));
		// An installed candidate is worth more than a downloadable one, but only
		// after the better textual match: a perfect keyword hit that is already
		// installed should not be beaten by a weak local one.
		const merged = local.concat(suggestions)
			.sort((a, b) => b.score - a.score
				|| Number(b.installed === true) - Number(a.installed === true)
				|| String(a.name).localeCompare(String(b.name)))
			.slice(0, limit);
		plugins.push({
			name: subject.name,
			version: subject.version,
			requirements: subject.requirements,
			searched,
			degraded,
			query,
			suggestions: merged
		});
	}

	return { ok: true, alternatives: { target, registry, plugins } };
}