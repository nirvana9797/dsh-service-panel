/** Unit tests for the replacement-plugin suggestions. */
import { pluginAlternatives, resetAlternativesSearchCache } from "../lib/plugin-alternatives.js";
import { evaluateManifestCompatibility } from "../lib/plugin-compat.js";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const evaluator = (manifest, target) => evaluateManifestCompatibility(manifest, target);

function harness(entries, extra = {}) {
	// The search cache is module level, so every case starts from a clean one.
	resetAlternativesSearchCache();
	const ctx = {
		pluginManager: {
			listBundles: async () => entries.map((entry) => ({
				name: entry.name,
				installed: entry.installed !== false,
				availability: entry.availability || "present",
				enabled: entry.enabled !== false
			}))
		},
		profileContext: { name: "web", dir: "" }
	};
	const options = {
		evaluator,
		readManifest: (bundle) => {
			const entry = entries.find((item) => item.name === bundle.name);
			return entry && entry.manifest ? { manifest: entry.manifest, version: entry.manifest.version } : null;
		},
		registry: "https://registry.example.test",
		...extra
	};
	return { ctx, options };
}

// --- argument and host validation -------------------------------------------
{
	const { ctx, options } = harness([]);
	const partial = await pluginAlternatives(ctx, { version: "0.3" }, options);
	check("partial target version is rejected", partial.ok === false && partial.error.code === "invalid-version", partial);
	const missing = await pluginAlternatives({}, { version: "0.3.0" }, options);
	check("missing plugin manager is reported", missing.ok === false && missing.error.code === "plugin-manager-unavailable", missing);
	const broken = await pluginAlternatives({ pluginManager: { listBundles: async () => { throw new Error("boom"); } } }, { version: "0.3.0" }, options);
	check("listBundles failure is reported", broken.ok === false && broken.error.code === "list-failed", broken);
}

// --- nothing to suggest -----------------------------------------------------
{
	const entries = [{ name: "dsh-good", manifest: { name: "dsh-good", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.2.0" } } }];
	let searches = 0;
	const { ctx, options } = harness(entries, {
		search: async () => {
			searches += 1;
			return { ok: true, total: 0, packages: [] };
		}
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("a compatible profile needs no search", r.ok === true && r.alternatives.plugins.length === 0 && searches === 0, r);
}

// --- local candidates, hyphenated names, search fallback ---------------------
{
	const entries = [
		{ name: "dsh-log-console", manifest: { name: "dsh-log-console", version: "1.0.0", engines: { dsh: ">=0.3.0" } } },
		{ name: "dsh-log-console-lite", manifest: { name: "dsh-log-console-lite", version: "2.0.0", engines: { dsh: ">=0.2.0" } } },
		{ name: "dsh-log-console-off", manifest: { name: "dsh-log-console-off", version: "3.0.0", engines: { dsh: ">=0.2.0" } }, enabled: false }
	];
	const queries = [];
	const { ctx, options } = harness(entries, {
		search: async (query) => {
			queries.push(query);
			return { ok: true, total: 0, packages: [] };
		}
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	check("hyphenated names are split into tokens", plugin && plugin.query === "log console", plugin);
	check("disabled plugins are not offered", plugin && plugin.suggestions.length === 1 && plugin.suggestions[0].name === "dsh-log-console-lite", plugin);
	const suggestion = plugin && plugin.suggestions[0];
	check(
		"name similarity alone qualifies a local candidate",
		suggestion && suggestion.installed === true && suggestion.compatible === true && suggestion.href === null
			&& suggestion.reasons.some((reason) => reason.kind === "name" && reason.values.includes("log")),
		suggestion
	);
	check("an empty first search falls back to the broad term", queries.length === 2 && queries[0] === "log console" && queries[1] === "log", queries);
}

// --- registry candidates, deprecated releases, link sanitising --------------
{
	const entries = [{
		name: "dsh-old-logs",
		manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], description: "Log viewer", engines: { dsh: ">=0.3.0" } }
	}];
	const packages = [
		{ name: "dsh-logs-next", version: "2.0.0", description: "Log viewer replacement", keywords: ["logs", "viewer"], date: "2026-01-01T00:00:00.000Z", href: "javascript:alert(1)" },
		{ name: "dsh-logs-docs", version: "1.0.0", description: "Log viewer", keywords: ["logs"], date: "2026-01-01T00:00:00.000Z", href: "https://www.npmjs.com/package/dsh-logs-docs" }
	];
	const packuments = {
		"dsh-logs-next": {
			"dist-tags": { latest: "2.0.0" },
			versions: {
				"2.0.0": { name: "dsh-logs-next", version: "2.0.0", engines: { dsh: ">=0.2.0" }, deprecated: "use 1.x" },
				"1.5.0": { name: "dsh-logs-next", version: "1.5.0", engines: { dsh: ">=0.2.0" }, deprecated: "old" },
				"1.4.0": { name: "dsh-logs-next", version: "1.4.0", engines: { dsh: ">=0.2.0" } }
			}
		},
		"dsh-logs-docs": {
			"dist-tags": { latest: "1.0.0" },
			versions: { "1.0.0": { name: "dsh-logs-docs", version: "1.0.0", engines: { dsh: ">=0.2.0" } } }
		}
	};
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: packages.length, packages }),
		packument: async (name) => ({ ok: true, packument: packuments[name] })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	const next = plugin && plugin.suggestions.find((item) => item.name === "dsh-logs-next");
	const docs = plugin && plugin.suggestions.find((item) => item.name === "dsh-logs-docs");
	check("deprecated releases are skipped", next && next.version === "1.4.0" && next.pinned === true && next.undeclared === false, next);
	check("non-http links are dropped", next && next.href === null, next);
	check("https links are kept", docs && docs.href === "https://www.npmjs.com/package/dsh-logs-docs", docs);
	check("search result count is reported", plugin && plugin.searched === 2, plugin);
}

// --- prereleases follow the target ------------------------------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=9.0.0" } } }];
	const packages = [{ name: "dsh-logs-pre", version: "2.0.0-rc.1", description: "logs", keywords: ["logs"], href: null }];
	const packument = {
		"dist-tags": { latest: "2.0.0-rc.1" },
		versions: {
			"2.0.0-rc.1": { name: "dsh-logs-pre", version: "2.0.0-rc.1", engines: { dsh: ">=0.2.0" } },
			"1.0.0": { name: "dsh-logs-pre", version: "1.0.0", engines: { dsh: ">=0.2.0" } }
		}
	};
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: 1, packages }),
		packument: async () => ({ ok: true, packument })
	});
	const stable = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const stableItem = stable.ok && stable.alternatives.plugins[0].suggestions[0];
	check("prereleases are skipped for a stable target", stableItem && stableItem.version === "1.0.0" && stableItem.pinned === true, stableItem);
	const pre = await pluginAlternatives(ctx, { version: "0.3.0-rc.1" }, options);
	const preItem = pre.ok && pre.alternatives.plugins[0].suggestions[0];
	check("prereleases are allowed for a prerelease target", preItem && preItem.version === "2.0.0-rc.1" && preItem.pinned === false, preItem);
}

// --- undeclared candidates --------------------------------------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const packages = [{ name: "dsh-logs-free", version: "1.0.0", description: "logs", keywords: ["logs"], href: null }];
	const packument = { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name: "dsh-logs-free", version: "1.0.0" } } };
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: 1, packages }),
		packument: async () => ({ ok: true, packument })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const item = r.ok && r.alternatives.plugins[0].suggestions[0];
	check("undeclared candidates are flagged", item && item.undeclared === true && item.version === "1.0.0", item);
}

// --- degradation paths ------------------------------------------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const { ctx, options } = harness(entries, { search: async () => { throw new Error("offline"); } });
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	check("a throwing search degrades instead of failing", r.ok === true && plugin && plugin.degraded === "registry-unreachable" && plugin.suggestions.length === 0, r);
}
{
	const entries = [{ name: "dsh", manifest: { name: "dsh", version: "1.0.0", engines: { dsh: ">=0.3.0" } } }];
	let searches = 0;
	const { ctx, options } = harness(entries, {
		search: async () => {
			searches += 1;
			return { ok: true, total: 0, packages: [] };
		}
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	check("a plugin with no usable terms degrades to no-query", plugin && plugin.degraded === "no-query" && plugin.query === "" && searches === 0, plugin);
}
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const urls = [];
	const { ctx, options } = harness(entries, {
		fetch: async (url) => {
			urls.push(url);
			return {
				ok: true,
				json: async () => ({
					total: 1,
					objects: [{ package: { name: "dsh-logs-http", version: "1.0.0", description: "logs", keywords: ["logs"], links: { npm: "https://www.npmjs.com/package/dsh-logs-http" } } }]
				})
			};
		},
		packument: async () => ({
			ok: true,
			packument: { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name: "dsh-logs-http", version: "1.0.0", engines: { dsh: ">=0.2.0" } } } }
		})
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("registry search hits the npm search endpoint", urls.length === 1 && urls[0] === "https://registry.example.test/-/v1/search?text=logs%20old&size=60", urls);
	check("http search results become suggestions", r.ok === true && r.alternatives.plugins[0].suggestions[0].name === "dsh-logs-http", r);
}
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const { ctx, options } = harness(entries, { fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	check("an HTTP failure degrades to installed candidates", plugin && plugin.degraded === "registry-error", plugin);
}
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const packages = [
		{ name: "dsh-logs-broken", version: "1.0.0", description: "logs", keywords: ["logs"], href: null },
		{ name: "dsh-logs-ok", version: "1.0.0", description: "logs", keywords: ["logs"], href: null }
	];
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: 2, packages }),
		packument: async (name) => {
			if (name === "dsh-logs-broken") throw new Error("boom");
			return {
				ok: true,
				packument: { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name, version: "1.0.0", engines: { dsh: ">=0.2.0" } } } }
			};
		}
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("one failing packument does not sink the rest", r.ok === true && r.alternatives.plugins[0].suggestions.length === 1 && r.alternatives.plugins[0].suggestions[0].name === "dsh-logs-ok", r);
}

// --- filtering and limit ----------------------------------------------------
{
	const entries = [
		{ name: "dsh-a", manifest: { name: "dsh-a", version: "1.0.0", keywords: ["alpha"], engines: { dsh: ">=0.3.0" } } },
		{ name: "dsh-b", manifest: { name: "dsh-b", version: "1.0.0", keywords: ["beta"], engines: { dsh: ">=0.3.0" } } }
	];
	const queries = [];
	const { ctx, options } = harness(entries, {
		search: async (query) => {
			queries.push(query);
			return { ok: true, total: 0, packages: [] };
		}
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3", plugins: ["dsh-b"] }, options);
	check(
		"requested plugins filter the work",
		r.ok === true && r.alternatives.plugins.length === 1 && r.alternatives.plugins[0].name === "dsh-b" && queries.every((query) => query === "beta"),
		{ r, queries }
	);
	const none = await pluginAlternatives(ctx, { version: "0.2.3", plugins: ["nope"] }, options);
	check("unknown requested plugin yields an empty list", none.ok === true && none.alternatives.plugins.length === 0, none);
}
{
	const entries = [
		{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } },
		{ name: "dsh-logs-one", manifest: { name: "dsh-logs-one", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.2.0" } } },
		{ name: "dsh-logs-two", manifest: { name: "dsh-logs-two", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.2.0" } } }
	];
	const { ctx, options } = harness(entries, { search: async () => ({ ok: true, total: 0, packages: [] }) });
	const r = await pluginAlternatives(ctx, { version: "0.2.3", limit: 1 }, options);
	check("limit caps the suggestions", r.ok === true && r.alternatives.plugins[0].suggestions.length === 1, r);
}

// --- regression: an undefined evaluator verdict means compatible ------------
{
	const entries = [{
		name: "dsh-old-logs",
		manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } }
	}];
	const packages = [{ name: "dsh-logs-boot", version: "1.0.0", description: "logs", keywords: ["logs"], href: null }];
	const packument = { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name: "dsh-logs-boot", version: "1.0.0", engines: { dsh: ">=0.2.0" } } } };
	const { ctx, options } = harness(entries, {
		// dsh-app-boot answers undefined when a manifest is compatible.
		evaluator: (manifest, target) => evaluateManifestCompatibility(manifest, target) || undefined,
		search: async () => ({ ok: true, total: 1, packages }),
		packument: async () => ({ ok: true, packument })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const item = r.ok && r.alternatives.plugins[0].suggestions[0];
	check("an undefined evaluator verdict counts as compatible", item && item.name === "dsh-logs-boot" && item.version === "1.0.0", r);
}

// --- regression: version budget filters before counting ---------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const packages = [{ name: "dsh-logs-deep", version: "1.0.0", description: "logs", keywords: ["logs"], href: null }];
	const versions = { "1.0.0": { name: "dsh-logs-deep", version: "1.0.0", engines: { dsh: ">=0.2.0" } } };
	for (let index = 0; index < 30; index += 1) {
		versions["2.0.0-rc." + index] = { name: "dsh-logs-deep", version: "2.0.0-rc." + index, engines: { dsh: ">=0.2.0" } };
		versions["1.9." + index] = { name: "dsh-logs-deep", version: "1.9." + index, engines: { dsh: ">=0.2.0" }, deprecated: "old" };
	}
	versions["2.0.0"] = { name: "dsh-logs-deep", version: "2.0.0", engines: { dsh: ">=9.0.0" } };
	const packument = { "dist-tags": { latest: "2.0.0" }, versions };
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: 1, packages }),
		packument: async () => ({ ok: true, packument })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const item = r.ok && r.alternatives.plugins[0].suggestions[0];
	check("prerelease and deprecated flood does not hide an older stable release", item && item.name === "dsh-logs-deep" && item.version === "1.0.0" && item.pinned === true, r);
}

// --- regression: malformed search answers degrade cleanly ------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	for (const [label, search] of [
		["undefined", async () => undefined],
		["null", async () => null],
		["non-array packages", async () => ({ ok: true, packages: "nope" })]
	]) {
		const { ctx, options } = harness(entries, { search });
		const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
		const plugin = r.ok && r.alternatives.plugins[0];
		check("malformed search (" + label + ") degrades without crashing", r.ok === true && plugin && plugin.degraded === "registry-error" && plugin.suggestions.length === 0, r);
	}
	const { ctx, options } = harness(entries, {
		search: async () => ({
			ok: true,
			total: 9,
			packages: [
				{ name: "dsh-logs-dup", version: "1.0.0", keywords: ["logs"], href: "https://www.npmjs.com/package/dsh-logs-dup" },
				{ name: "dsh-logs-dup", version: "1.0.0", keywords: ["logs"], href: "https://www.npmjs.com/package/dsh-logs-dup" },
				{ name: "dsh-logs-bad", version: 2, keywords: "logs", description: 42, href: "javascript:alert(1)" }
			]
		}),
		packument: async (name) => ({ ok: true, packument: { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name, version: "1.0.0", engines: { dsh: ">=0.2.0" } } } } })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const plugin = r.ok && r.alternatives.plugins[0];
	check("search results are deduplicated", plugin && plugin.searched === 2, plugin);
	check("malformed package fields are sanitized", plugin && plugin.suggestions.length === 1
		&& plugin.suggestions[0].name === "dsh-logs-dup"
		&& plugin.suggestions[0].href === "https://www.npmjs.com/package/dsh-logs-dup", plugin);
}

// --- regression: pinned and undeclared are both reported --------------------
{
	const entries = [{ name: "dsh-old-logs", manifest: { name: "dsh-old-logs", version: "1.0.0", keywords: ["logs"], engines: { dsh: ">=0.3.0" } } }];
	const packages = [{ name: "dsh-logs-free", version: "1.0.0", description: "logs", keywords: ["logs"], href: null }];
	const packument = {
		"dist-tags": { latest: "2.0.0" },
		versions: {
			"2.0.0": { name: "dsh-logs-free", version: "2.0.0", engines: { dsh: ">=9.0.0" } },
			"1.0.0": { name: "dsh-logs-free", version: "1.0.0" }
		}
	};
	const { ctx, options } = harness(entries, {
		search: async () => ({ ok: true, total: 1, packages }),
		packument: async () => ({ ok: true, packument })
	});
	const r = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	const item = r.ok && r.alternatives.plugins[0].suggestions[0];
	check("a pinned undeclared release keeps both flags", item && item.version === "1.0.0" && item.pinned === true && item.undeclared === true, item);
}

// --- registry searches are cached -------------------------------------------
// A second click for the same plugin must not spend another anonymous search
// against the registry; an expired entry asks again.
{
	const entries = [{ name: "dsh-zeta", manifest: { name: "dsh-zeta", version: "1.0.0", keywords: ["zeta"], engines: { dsh: ">=0.3.0" } } }];
	let calls = 0;
	let clock = 0;
	const { ctx, options } = harness(entries, {
		fetch: async () => {
			calls += 1;
			return { ok: true, json: async () => ({ total: 0, objects: [] }) };
		},
		now: () => clock
	});
	const first = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("the first search asks the registry", first.ok === true && calls === 1, calls);
	clock += 60 * 1000;
	const second = await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("a repeated search inside the window is cached", second.ok === true && calls === 1, calls);
	clock += 5 * 60 * 1000;
	await pluginAlternatives(ctx, { version: "0.2.3" }, options);
	check("an expired search asks the registry again", calls === 2, calls);
}

if (failures.length > 0) {
	console.error("FAILED " + failures.length + " check(s):");
	for (const failure of failures) console.error(" - " + failure);
	process.exit(1);
}
console.log("plugin-alternatives-unit: all checks passed");
