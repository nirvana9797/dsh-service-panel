/** Unit tests for the plugin version planner and the one-click version switch. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateManifestCompatibility } from "../lib/plugin-compat.js";
import {
	applyPluginVersion,
	collectVersions,
	fetchPackument,
	planPluginVersions,
	pluginUpgradePlan,
	registryBase,
	resolveVersionViaNpm,
	updatePanelPlugin
} from "../lib/plugin-upgrade.js";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const evaluate = evaluateManifestCompatibility;

/** A packument with the given [version, engines.dsh, extra] rows. */
function packument(name, rows, latest) {
	const versions = {};
	for (const [version, range, extra] of rows) {
		versions[version] = Object.assign({ name, version }, range ? { engines: { dsh: range } } : {}, extra || {});
	}
	return { name, "dist-tags": { latest: latest || rows[0][0] }, versions };
}

const MODERN = ">=0.3.0-rc.1 <0.4.0";
const LEGACY = ">=0.2.2-rc.3 <0.3.0";
// `<0.3.0` still admits 0.3.0-rc.1; real manifests use `-0` to cut prereleases.
const LEGACY_STRICT = ">=0.2.2-rc.3 <0.3.0-0";

// --- registry base -----------------------------------------------------------
// `npm test` exports npm_config_registry from the caller's npmrc; clear it so
// the fallback assertions exercise the built-in default.
const savedRegistryEnv = process.env.npm_config_registry;
delete process.env.npm_config_registry;
try {
	check("registry defaults to npmjs", registryBase() === "https://registry.npmjs.org");
	check("a trailing slash is stripped", registryBase({ registry: "https://r.test/" }) === "https://r.test");
	check("a non-http registry is ignored", registryBase({ registry: "javascript:alert(1)" }) === "https://registry.npmjs.org");
	check("a registry with shell syntax is ignored", registryBase({ registry: "https://r.test;calc" }) === "https://registry.npmjs.org");
} finally {
	if (savedRegistryEnv !== undefined) process.env.npm_config_registry = savedRegistryEnv;
}

// --- version collection ------------------------------------------------------
const collected = collectVersions({
	versions: {
		"1.0.0": { name: "a", version: "1.0.0" },
		"2.0.0": { name: "a", version: "2.0.0" },
		"1.5.0": { name: "a", version: "1.5.0" },
		broken: { name: "a", version: "garbage" },
		nullish: null
	}
});
check("versions sort newest first", collected.map((entry) => entry.version).join(",") === "2.0.0,1.5.0,1.0.0", collected.map((entry) => entry.version));
check("unusable version keys are skipped", collected.length === 3, collected.length);
check("a missing packument yields no versions", collectVersions(null).length === 0 && collectVersions({}).length === 0);

// --- status decisions --------------------------------------------------------
const okRow = planPluginVersions(
	{ name: "a", version: "1.0.0", compatible: true, declared: { "engines.dsh": ">=0.2.0" } },
	null,
	"0.2.2-rc.5",
	{ evaluator: evaluate }
);
check("a compatible plugin needs no registry data", okRow.status === "ok" && okRow.best === null, okRow);

const undeclaredRow = planPluginVersions({ name: "b", version: "1.0.0", compatible: true, declared: {} }, null, "0.2.2-rc.5", { evaluator: evaluate });
check("a plugin that declares nothing is called undeclared", undeclaredRow.status === "undeclared", undeclaredRow);

const unreadableRow = planPluginVersions({ name: "c", version: null, unreadable: true }, null, "0.2.2-rc.5", { evaluator: evaluate });
check("an unreadable manifest is reported without a crash", unreadableRow.status === "unreadable" && unreadableRow.best === null, unreadableRow);

const sidebar = packument("dsh-better-sidebar", [["0.35.1", MODERN], ["0.34.1", MODERN], ["0.33.0", LEGACY], ["0.32.1", null]]);
const rollback = planPluginVersions(
	{ name: "dsh-better-sidebar", version: "0.35.1", compatible: false, declared: { "engines.dsh": MODERN } },
	sidebar,
	"0.2.2-rc.5",
	{ evaluator: evaluate }
);
check("rollback picks the newest release that accepts the host", rollback.status === "rollback" && rollback.best === "0.33.0", rollback);
check("every candidate carries its own verdict", rollback.versions.find((entry) => entry.version === "0.34.1").compatible === false && rollback.versions.find((entry) => entry.version === "0.33.0").compatible === true, rollback.versions);
check("the installed version is echoed", rollback.installed === "0.35.1", rollback.installed);
check("a rollback plan has nothing extra to install now", rollback.hostBest === rollback.best, rollback.hostBest);

const upgrade = planPluginVersions(
	{ name: "p", version: "0.33.0", compatible: false, declared: { "engines.dsh": LEGACY } },
	sidebar,
	"0.3.0",
	{ evaluator: evaluate }
);
check("a newer compatible release is an upgrade", upgrade.status === "upgrade" && upgrade.best === "0.35.1", upgrade);


const blocked = planPluginVersions(
	{ name: "p", version: "0.33.0", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["0.35.1", MODERN], ["0.34.0", MODERN]]),
	"0.2.2-rc.5",
	{ evaluator: evaluate }
);
check("no compatible release blocks the plugin", blocked.status === "blocked" && blocked.best === null, blocked);

const deprecated = planPluginVersions(
	{ name: "p", version: "0.32.0", compatible: false, declared: {} },
	packument("p", [["0.34.0", LEGACY, { deprecated: "broken release" }], ["0.33.0", LEGACY]]),
	"0.2.2-rc.5",
	{ evaluator: evaluate }
);
check("a deprecated release is skipped when a clean one exists", deprecated.best === "0.33.0" && deprecated.bestDeprecated === false, deprecated);

const unpublished = planPluginVersions({ name: "p", version: "1.0.0", compatible: false, declared: {} }, { error: { code: "unpublished" } }, "0.2.2-rc.5", { evaluator: evaluate });
check("an unpublished package is named as such", unpublished.status === "unpublished" && unpublished.error === "unpublished", unpublished);

const unreachable = planPluginVersions({ name: "p", version: "1.0.0", compatible: false, declared: {} }, { error: { code: "registry-unreachable" } }, "0.2.2-rc.5", { evaluator: evaluate });
check("an unreachable registry degrades to unknown", unreachable.status === "unknown" && unreachable.error === "registry-unreachable", unreachable);

// A prerelease host may use a prerelease plugin; a stable host may not.
const prereleaseHost = planPluginVersions(
	{ name: "p", version: "0.33.0", compatible: false, declared: {} },
	packument("p", [["0.34.0-rc.1", MODERN]]),
	"0.3.0-rc.1",
	{ evaluator: evaluate }
);
check("a prerelease host accepts a prerelease plugin", prereleaseHost.best === "0.34.0-rc.1" && prereleaseHost.status === "upgrade", prereleaseHost);
const stableHost = planPluginVersions(
	{ name: "p", version: "0.33.0", compatible: false, declared: {} },
	packument("p", [["0.34.0-rc.1", MODERN]]),
	"0.3.0",
	{ evaluator: evaluate }
);
check("a stable host never suggests a prerelease plugin", stableHost.best === null && stableHost.status === "blocked", stableHost);

// Rehearsing a future host: the target suggestion and the installable release differ.
const rehearsal = planPluginVersions(
	{ name: "p", version: "0.9.0", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["2.0.0", MODERN], ["1.0.0", ">=0.2.2-rc.3 <0.4.0"], ["0.9.0", LEGACY]]),
	"0.3.0",
	{ evaluator: evaluate, hostTarget: "0.2.2-rc.5" }
);
check("a rehearsal keeps the target suggestion", rehearsal.best === "2.0.0", rehearsal.best);
check("a target-only release is marked as not installable now", rehearsal.versions.find((entry) => entry.version === "2.0.0").hostCompatible === false, rehearsal.versions);
check("the newest release that installs now is offered", rehearsal.hostBest === "1.0.0", rehearsal.hostBest);
const nothingNow = planPluginVersions(
	{ name: "p", version: "0.9.0", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["2.0.0", MODERN]]),
	"0.3.0",
	{ evaluator: evaluate, hostTarget: "0.2.2-rc.5" }
);
check("a target-only plan offers nothing to install now", nothingNow.best === "2.0.0" && nothingNow.hostBest === null, nothingNow.hostBest);

// A long history must not hide the suggested release from the picker.
const longRows = [];
for (let index = 0; index < 150; index += 1) longRows.push(["2." + index + ".0", MODERN]);
longRows.push(["1.0.0", LEGACY]);
const longPlan = planPluginVersions(
	{ name: "p", version: "2.149.0", compatible: false, declared: { "engines.dsh": MODERN } },
	packument("p", longRows, "2.149.0"),
	"0.2.2-rc.5",
	{ evaluator: evaluate }
);
check("the suggested release survives a long history", longPlan.best === "1.0.0" && longPlan.versions.some((entry) => entry.version === "1.0.0"), longPlan.best);

// A 0.0.0 placeholder publish must never be offered as a switch target.
const junk = planPluginVersions(
	{ name: "p", version: "0.5.7", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["0.5.7", LEGACY_STRICT], ["0.0.0-stage", null], ["0.4.4", MODERN]]),
	"0.3.0-rc.1",
	{ evaluator: evaluate }
);
check("a placeholder publish is never suggested", junk.best === "0.4.4" && junk.status === "rollback", junk);
check("the placeholder is dropped from the version list", junk.versions.every((entry) => entry.version !== "0.0.0-stage"), junk.versions);
const junkOnly = planPluginVersions(
	{ name: "p", version: "0.5.7", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["0.5.7", LEGACY_STRICT], ["0.0.0-stage", null]]),
	"0.3.0-rc.1",
	{ evaluator: evaluate }
);
check("a placeholder-only history blocks the plan", junkOnly.best === null && junkOnly.status === "blocked", junkOnly);

// A registry manifest that disagrees with the installed one must not suggest the
// installed version as its own fix.
const sameVersion = planPluginVersions(
	{ name: "p", version: "0.5.7", compatible: false, declared: { "engines.dsh": LEGACY } },
	packument("p", [["0.5.7", MODERN]]),
	"0.3.0-rc.1",
	{ evaluator: evaluate }
);
check("the installed version is never its own fix", sameVersion.best === null && sameVersion.status === "blocked", sameVersion);

// --- registry access ---------------------------------------------------------
let calls = 0;
let lastUrl = "";
const fakeFetch = async (url) => {
	calls += 1;
	lastUrl = url;
	if (url.indexOf("missing") !== -1) return { status: 404, ok: false };
	return { status: 200, ok: true, json: async () => packument("demo", [["1.0.0", LEGACY]]) };
};
const fetched = await fetchPackument("demo", { fetch: fakeFetch, registry: "https://r.test" });
check("the registry url is used", lastUrl === "https://r.test/demo", lastUrl);
check("a packument is returned", fetched.ok === true && typeof fetched.packument === "object", fetched);
await fetchPackument("demo", { fetch: fakeFetch, registry: "https://r.test" });
check("a successful packument is cached", calls === 1, calls);
const missing = await fetchPackument("missing", { fetch: fakeFetch, registry: "https://r.test" });
check("a 404 means unpublished", missing.ok === false && missing.error.code === "unpublished", missing);

// --- whole plan --------------------------------------------------------------
const bundles = [
	{ name: "good", installed: true, version: "1.0.0", enabled: true },
	{ name: "bad", installed: true, version: "0.35.1", enabled: true },
	{ name: "ghost", installed: true, version: "9.9.9", enabled: true },
	{ name: "absent", installed: false, version: "1.0.0", enabled: true }
];
const manifests = {
	good: { name: "good", version: "1.0.0", engines: { dsh: ">=0.2.0" } },
	bad: { name: "bad", version: "0.35.1", engines: { dsh: MODERN } }
};
const fetchedNames = [];
const planResult = await pluginUpgradePlan(
	{ pluginManager: { listBundles: async () => bundles } },
	"0.2.2-rc.5",
	{
		evaluator: evaluate,
		readManifest: (bundle) => (manifests[bundle.name] ? { manifest: manifests[bundle.name], version: manifests[bundle.name].version } : null),
		fetch: async (url) => {
			fetchedNames.push(url.slice(url.lastIndexOf("/") + 1));
			return { status: 200, ok: true, json: async () => packument("bad", [["0.35.1", MODERN], ["0.33.0", LEGACY]]) };
		},
		hostVersion: "0.2.2-rc.5",
		registry: "https://r.test"
	}
);
check("the plan succeeds", planResult.ok === true, planResult);
check("only the failing plugin reaches the registry", fetchedNames.join(",") === "bad", fetchedNames);
check("installed bundles only", planResult.plan.total === 3, planResult.plan.total);
check("the verdict is actionable", planResult.plan.verdict === "actionable", planResult.plan.verdict);
check("the summary counts each status", planResult.plan.summary.rollback === 1 && planResult.plan.summary.ok === 1 && planResult.plan.summary.unreadable === 1, planResult.plan.summary);
check("the host version is echoed", planResult.plan.hostVersion === "0.2.2-rc.5", planResult.plan.hostVersion);

// A distinct package name: the packument cache is keyed by name and registry.
const blockedPlan = await pluginUpgradePlan(
	{ pluginManager: { listBundles: async () => [{ name: "stuck", installed: true, version: "0.35.1" }] } },
	"0.2.2-rc.5",
	{
		evaluator: evaluate,
		readManifest: () => ({ manifest: { name: "stuck", version: "0.35.1", engines: { dsh: MODERN } } }),
		fetch: async () => ({ status: 200, ok: true, json: async () => packument("stuck", [["0.35.1", MODERN]]) }),
		registry: "https://r.test"
	}
);
check("a plugin with no compatible release blocks the plan", blockedPlan.plan.verdict === "blocked" && blockedPlan.plan.summary.blocked === 1, blockedPlan.plan.verdict);

// A plugin the profile does not load cannot break an update.
const disabledPlan = await pluginUpgradePlan(
	{ pluginManager: { listBundles: async () => [{ name: "off", installed: true, version: "0.35.1", enabled: false }] } },
	"0.2.2-rc.5",
	{
		evaluator: evaluate,
		readManifest: () => ({ manifest: { name: "off", version: "0.35.1", engines: { dsh: MODERN } } }),
		fetch: async () => ({ status: 200, ok: true, json: async () => packument("off", [["0.35.1", MODERN]]) }),
		registry: "https://r.test"
	}
);
check("a disabled plugin cannot block the update", disabledPlan.plan.verdict === "safe" && disabledPlan.plan.summary.blocked === 1, disabledPlan.plan.verdict);

const noManager = await pluginUpgradePlan({}, "0.3.0", { evaluator: evaluate });
check("a host without the plugin manager degrades", noManager.ok === false && noManager.error.code === "plugin-manager-unavailable", noManager);

for (const badTarget of ["", "   ", null, "0.3", "latest", "0.3.0.1"]) {
	const rejected = await pluginUpgradePlan({ pluginManager: { listBundles: async () => [] } }, badTarget, { evaluator: evaluate });
	check("target " + JSON.stringify(badTarget) + " is rejected", rejected.ok === false && rejected.error.code === "invalid-version", rejected);
}

// --- the switch itself -------------------------------------------------------
const root = mkdtempSync(join(tmpdir(), "dsc-plugin-upgrade-"));
const profileDir = root;
mkdirSync(join(profileDir, "node_modules", "bad"), { recursive: true });
function writeInstalled(version) {
	writeFileSync(join(profileDir, "node_modules", "bad", "package.json"), JSON.stringify({ name: "bad", version, engines: { dsh: LEGACY } }));
}
writeInstalled("0.35.1");
const applyCtx = {
	pluginManager: { listBundles: async () => [{ name: "bad", installed: true, version: "0.35.1", enabled: true }] },
	profileContext: { dir: profileDir, packageManager: { command: "C:/runtime/node.exe", args: ["C:/runtime/pnpm.cjs"], env: { PM_TEST: "1" } } }
};
const applyOptions = {
	evaluator: evaluate,
	hostVersion: "0.2.2-rc.5",
	readManifest: () => ({ manifest: { name: "bad", version: "0.35.1", engines: { dsh: MODERN } } }),
	registry: "https://r.test",
	fetch: async () => ({ status: 200, ok: true, json: async () => packument("bad", [["0.35.1", MODERN], ["0.33.0", LEGACY]]) })
};
try {
	writeFileSync(join(profileDir, "package.json"), JSON.stringify({ name: "web-profile", dependencies: { bad: "github:someone/bad" } }));
	const fromGit = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, applyOptions);
	check("a git dependency is never rewritten", fromGit.ok === false && fromGit.error.code === "not-from-registry", fromGit);
	writeFileSync(join(profileDir, "package.json"), JSON.stringify({ name: "web-profile", dependencies: { bad: "0.35.1" } }));

	const badName = await applyPluginVersion(applyCtx, { name: "bad;calc", version: "0.33.0", confirm: true }, applyOptions);
	check("a name with shell syntax is refused", badName.ok === false && badName.error.code === "invalid-name", badName);
	const badFetchName = await fetchPackument("bad$(id)", { fetch: fakeFetch, registry: "https://r.test" });
	check("the packument reader refuses an unsafe name", badFetchName.ok === false && badFetchName.error.code === "invalid-name", badFetchName);

	const noConfirm = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0" }, applyOptions);
	check("a switch without confirmation is refused", noConfirm.ok === false && noConfirm.error.code === "confirmation-required", noConfirm);

	const selfSwitch = await applyPluginVersion(applyCtx, { name: "dsh-service-panel", version: "0.21.0", confirm: true }, applyOptions);
	check("the panel refuses to replace itself", selfSwitch.ok === false && selfSwitch.error.code === "self-managed", selfSwitch);

	const unknownPlugin = await applyPluginVersion(applyCtx, { name: "nope", version: "1.0.0", confirm: true }, applyOptions);
	check("an uninstalled plugin is refused", unknownPlugin.ok === false && unknownPlugin.error.code === "unknown-plugin", unknownPlugin);

	const unknownVersion = await applyPluginVersion(applyCtx, { name: "bad", version: "0.99.0", confirm: true }, applyOptions);
	check("an unpublished version is refused", unknownVersion.ok === false && unknownVersion.error.code === "unknown-version", unknownVersion);

	const incompatible = await applyPluginVersion(applyCtx, { name: "bad", version: "0.35.1", confirm: true }, applyOptions);
	check("a version that rejects the host is refused", incompatible.ok === false && incompatible.error.code === "incompatible", incompatible);

	const failed = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, Object.assign({}, applyOptions, {
		runInstall: async () => ({ ok: false, exitCode: 1, output: "ERR_PNPM_FETCH_404" })
	}));
	check("a failed install is reported with its output", failed.ok === false && failed.error.code === "install-failed" && failed.error.message.indexOf("ERR_PNPM") !== -1, failed);

	const unverified = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, Object.assign({}, applyOptions, {
		runInstall: async () => ({ ok: true, exitCode: 0, output: "+ bad 0.33.0" })
	}));
	check("a pnpm exit code alone is not success", unverified.ok === false && unverified.error.code === "verify-failed", unverified);

	const applied = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, Object.assign({}, applyOptions, {
		runInstall: async (request) => {
			check("the install targets the profile", request.cwd === profileDir && request.package === "bad" && request.version === "0.33.0", request);
			check("the host package manager is forwarded", request.packageManager && request.packageManager.command === "C:/runtime/node.exe" && request.packageManager.args.join("|") === "C:/runtime/pnpm.cjs" && request.packageManager.env.PM_TEST === "1", request.packageManager);
			writeInstalled("0.33.0");
			return { ok: true, exitCode: 0, output: "+ bad 0.33.0" };
		}
	}));
	check("a verified switch reports what landed", applied.ok === true && applied.action.installed === "0.33.0" && applied.action.previous === "0.35.1", applied);
	check("a switch asks for a restart", applied.ok === true && applied.action.restartRequired === true, applied.action);
	check("the result is re-evaluated against the host", applied.ok === true && applied.action.status === "ok", applied.action);

	const redacted = await applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, Object.assign({}, applyOptions, {
		runInstall: async () => {
			writeInstalled("0.33.0");
			return { ok: true, exitCode: 0, output: "+ bad 0.33.0 from https://user:s3cret@r.test/bad?token=abc123def" };
		}
	}));
	check("an install log never carries credentials", redacted.ok === true && redacted.action.log.indexOf("s3cret") === -1 && redacted.action.log.indexOf("abc123def") === -1, redacted.action && redacted.action.log);

	// Two clicks arriving together must not start two installers in one profile.
	writeInstalled("0.35.1");
	let running = 0;
	let peak = 0;
	const slowOptions = Object.assign({}, applyOptions, {
		runInstall: async () => {
			running += 1;
			peak = Math.max(peak, running);
			await new Promise((resolve) => setTimeout(resolve, 40));
			writeInstalled("0.33.0");
			running -= 1;
			return { ok: true, exitCode: 0, output: "+ bad 0.33.0" };
		}
	});
	const together = await Promise.all([
		applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, slowOptions),
		applyPluginVersion(applyCtx, { name: "bad", version: "0.33.0", confirm: true }, slowOptions)
	]);
	check("a second click cannot start a second installer", peak === 1 && together.filter((item) => item.ok === true).length === 1 && together.some((item) => item.ok === false && item.error.code === "busy"), together);
} finally {
	rmSync(root, { recursive: true, force: true });
}


// --- updating the panel itself ----------------------------------------------
const selfRoot = mkdtempSync(join(tmpdir(), "dsc-self-update-"));
const selfProfile = selfRoot;
function writeSelf(version) {
	mkdirSync(join(selfProfile, "node_modules", "dsh-service-panel"), { recursive: true });
	writeFileSync(join(selfProfile, "node_modules", "dsh-service-panel", "package.json"), JSON.stringify({ name: "dsh-service-panel", version, engines: { dsh: ">=0.2.0-rc.1" } }));
}
function writeSelfProfile(spec) {
	writeFileSync(join(selfProfile, "package.json"), JSON.stringify({ name: "web-profile", dependencies: { "dsh-service-panel": spec } }));
}
writeSelf("0.23.0");
writeSelfProfile("0.23.0");
const selfCtx = {
	pluginManager: { listBundles: async () => [{ name: "dsh-service-panel", installed: true, version: "0.23.0", enabled: true }] },
	profileContext: { dir: selfProfile }
};
function selfPackument(latest, range) {
	const versions = {};
	for (const version of ["0.23.0", "0.24.0", "0.25.0"]) versions[version] = { name: "dsh-service-panel", version, engines: { dsh: range || ">=0.2.0-rc.1" } };
	return { name: "dsh-service-panel", "dist-tags": { latest }, versions };
}
const selfOptions = {
	evaluator: evaluate,
	hostVersion: "0.2.2-rc.5",
	readManifest: (bundle) => ({ manifest: { name: "dsh-service-panel", version: bundle.version, engines: { dsh: ">=0.2.0-rc.1" } }, version: bundle.version }),
	registry: "https://self.r.test",
	fetch: async () => ({ status: 200, ok: true, json: async () => selfPackument("0.24.0") })
};
try {
	const selfNoConfirm = await updatePanelPlugin(selfCtx, {}, selfOptions);
	check("a self-update without confirmation is refused", selfNoConfirm.ok === false && selfNoConfirm.error.code === "confirmation-required", selfNoConfirm);

	writeSelf("0.24.0");
	const selfCurrent = await updatePanelPlugin(selfCtx, { confirm: true }, selfOptions);
	check("an already current panel is not reinstalled", selfCurrent.ok === false && selfCurrent.error.code === "up-to-date", selfCurrent);
	writeSelf("0.23.0");

	const selfIncompatible = await updatePanelPlugin(selfCtx, { confirm: true }, Object.assign({}, selfOptions, {
		fetch: async () => ({ status: 200, ok: true, json: async () => selfPackument("0.25.0", ">=0.3.0-0 <0.4.0") })
	}));
	check("a panel release that rejects the host is refused", selfIncompatible.ok === false && selfIncompatible.error.code === "incompatible", selfIncompatible);

	const selfFailed = await updatePanelPlugin(selfCtx, { confirm: true }, Object.assign({}, selfOptions, {
		runInstall: async () => ({ ok: false, exitCode: 1, output: "ERR_PNPM_FETCH_404" })
	}));
	check("a failed self-update reports the installer output", selfFailed.ok === false && selfFailed.error.code === "install-failed" && selfFailed.error.message.indexOf("ERR_PNPM") !== -1, selfFailed);

	const selfUnverified = await updatePanelPlugin(selfCtx, { confirm: true }, Object.assign({}, selfOptions, {
		runInstall: async () => ({ ok: true, exitCode: 0, output: "+ dsh-service-panel 0.24.0" })
	}));
	check("a self-update must verify the installed manifest", selfUnverified.ok === false && selfUnverified.error.code === "verify-failed", selfUnverified);

	writeSelfProfile("github:someone/dsh-service-panel");
	const selfFromGit = await updatePanelPlugin(selfCtx, { confirm: true }, selfOptions);
	check("a git-installed panel is not rewritten", selfFromGit.ok === false && selfFromGit.error.code === "not-from-registry", selfFromGit);
	writeSelfProfile("0.23.0");

	let selfRequest = null;
	const selfApplied = await updatePanelPlugin(selfCtx, { confirm: true }, Object.assign({}, selfOptions, {
		runInstall: async (request) => {
			selfRequest = request;
			writeSelf("0.24.0");
			return { ok: true, exitCode: 0, output: "+ dsh-service-panel 0.24.0" };
		}
	}));
	check("the self-update installs the latest dist-tag into the profile", selfRequest !== null && selfRequest.cwd === selfProfile && selfRequest.package === "dsh-service-panel" && selfRequest.version === "0.24.0", selfRequest);
	check("a verified self-update reports what landed", selfApplied.ok === true && selfApplied.action.previous === "0.23.0" && selfApplied.action.installed === "0.24.0" && selfApplied.action.restartRequired === true, selfApplied);
	check("the self-update result is re-evaluated against the host", selfApplied.ok === true && selfApplied.action.status === "ok", selfApplied.action);

	// Two clicks arriving together must not start two installers.
	writeSelf("0.23.0");
	let selfRunning = 0;
	let selfPeak = 0;
	const selfSlow = Object.assign({}, selfOptions, {
		runInstall: async () => {
			selfRunning += 1;
			selfPeak = Math.max(selfPeak, selfRunning);
			await new Promise((resolve) => setTimeout(resolve, 40));
			writeSelf("0.24.0");
			selfRunning -= 1;
			return { ok: true, exitCode: 0, output: "+ dsh-service-panel 0.24.0" };
		}
	});
	const selfTogether = await Promise.all([
		updatePanelPlugin(selfCtx, { confirm: true }, selfSlow),
		updatePanelPlugin(selfCtx, { confirm: true }, selfSlow)
	]);
	check("a second self-update click cannot start a second installer", selfPeak === 1 && selfTogether.filter((item) => item.ok === true).length === 1 && selfTogether.some((item) => item.ok === false && item.error.code === "busy"), selfTogether);
} finally {
	rmSync(selfRoot, { recursive: true, force: true });
}

// The npm CLI is the fallback registry reader: a host whose own fetch cannot
// reach the registry still learns which release accepts the running dsh.
function npmRunner(versions, manifests) {
	return function (args) {
		const spec = String(args[1] || "");
		const at = spec.indexOf("@", 1);
		if (at === -1) return { ok: true, exitCode: 0, text: JSON.stringify({ versions: versions }) };
		const version = spec.slice(at + 1);
		if (!manifests[version]) return { ok: false, exitCode: 1, text: "" };
		return { ok: true, exitCode: 0, text: JSON.stringify(manifests[version]) };
	};
}

// Offline by construction: both network legs are stubbed out, so only the
// injected npm runner can answer.
const blockedFetch = async () => { throw new Error("blocked by the host"); };
const blockedChild = async () => ({ ok: false, error: { code: "registry-error", message: "blocked by the host" } });
function offline(extra) {
	return Object.assign({ fetch: blockedFetch, childFetch: blockedChild }, extra);
}

const fastPackument = {
	versions: {
		"0.35.1": { version: "0.35.1", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } },
		"0.33.0": { version: "0.33.0", engines: { dsh: ">=0.2.2-rc.3 <0.3.0" } }
	}
};
const fast = await resolveVersionViaNpm("dsh-fast", "0.2.2-rc.5", {
	fetch: async () => ({ ok: true, status: 200, json: async () => fastPackument }),
	childFetch: blockedChild,
	npm: () => { throw new Error("the CLI must not run when the packument arrives"); }
});
check("a reachable registry answers from one packument", fast.ok === true && fast.resolution.version === "0.33.0" && fast.resolution.source === "packument" && fast.resolution.probes === 0, fast);

// dsh-app-boot answers "compatible" with undefined while the local matcher
// answers null. A host that resolves app-boot must not read every published
// release as incompatible - that is exactly how the live panel lost its
// suggestion while a plain node process found one.
const appBootRow = planPluginVersions(
	{ name: "q", version: "1.0.0", compatible: false, declared: { "engines.dsh": LEGACY } },
	sidebar,
	"0.2.2-rc.5",
	{ evaluator: () => undefined }
);
check("an app-boot style evaluator still yields a suggestion", appBootRow.best === "0.35.1" && appBootRow.versions.some((item) => item.compatible === true), appBootRow);

const appBootResolve = await resolveVersionViaNpm("dsh-boot", "0.2.2-rc.5", {
	evaluator: () => undefined,
	fetch: async () => ({ ok: true, status: 200, json: async () => fastPackument }),
	childFetch: blockedChild,
	npm: () => { throw new Error("the CLI must not run when the packument arrives"); }
});
check("the resolver accepts an app-boot style evaluator too", appBootResolve.ok === true && appBootResolve.resolution.version === "0.35.1", appBootResolve);

const legacyManifests = {
	"0.35.1": { version: "0.35.1", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } },
	"0.34.1": { version: "0.34.1", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } },
	"0.34.0": { version: "0.34.0", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } },
	"0.33.0": { version: "0.33.0", engines: { dsh: ">=0.2.2-rc.3 <0.3.0" } }
};
const resolved = await resolveVersionViaNpm("dsh-better-sidebar", "0.2.2-rc.5", offline({
	npm: npmRunner(["0.35.1", "0.34.1", "0.34.0", "0.33.0"], legacyManifests)
}));
check("the npm fallback names the newest release the host accepts", resolved.ok === true && resolved.resolution.version === "0.33.0" && resolved.resolution.probes === 4, resolved);

const deprecatedLast = await resolveVersionViaNpm("dsh-better-sidebar", "0.2.2-rc.5", offline({
	npm: npmRunner(["0.33.0", "0.32.0"], {
		"0.33.0": { version: "0.33.0", engines: { dsh: ">=0.2.2-rc.3 <0.3.0" }, deprecated: "broken" },
		"0.32.0": { version: "0.32.0", engines: { dsh: ">=0.2.0 <0.3.0" } }
	})
}));
check("a deprecated release is only used when nothing else fits", deprecatedLast.ok === true && deprecatedLast.resolution.version === "0.32.0" && deprecatedLast.resolution.deprecated === false, deprecatedLast);

const nothingFits = await resolveVersionViaNpm("dsh-better-sidebar", "0.2.2-rc.5", offline({
	npm: npmRunner(["0.35.1"], legacyManifests)
}));
check("a plugin with no release for the host reports not-found", nothingFits.ok === false && nothingFits.error.code === "not-found", nothingFits);

const listDown = await resolveVersionViaNpm("dsh-better-sidebar", "0.2.2-rc.5", offline({
	npm: () => ({ ok: false, exitCode: 1, text: "" })
}));
check("an npm that cannot answer reports a registry error", listDown.ok === false && listDown.error.code === "registry-error", listDown);

// A slow registry must not keep the panel waiting for every candidate: the walk
// stops at its total budget and says so instead of running all twelve probes.
let walkCalls = 0;
let walkClock = 0;
const walkBudget = await resolveVersionViaNpm("dsh-better-sidebar", "0.2.2-rc.5", offline({
	now: () => { walkClock += 30000; return walkClock; },
	npm: (args) => {
		walkCalls += 1;
		return npmRunner(["0.35.1", "0.34.1", "0.34.0", "0.33.0"], legacyManifests)(args);
	}
}));
check("the npm walk stops at its total budget", walkBudget.ok === false && walkBudget.error.code === "registry-timeout", walkBudget);
check("the budget stops the walk after one probe", walkCalls === 2, walkCalls);

const shellName = await resolveVersionViaNpm("bad;calc", "0.2.2-rc.5", offline({ npm: npmRunner([], {}) }));
check("the fallback refuses a shell-shaped name", shellName.ok === false && shellName.error.code === "invalid-name", shellName);

const partialTarget = await resolveVersionViaNpm("dsh-better-sidebar", "0.2", offline({ npm: npmRunner([], {}) }));
check("the fallback refuses a partial target version", partialTarget.ok === false && partialTarget.error.code === "invalid-version", partialTarget);

// A plan must not turn every row into "blocked" when the host cannot fetch:
// the CLI fallback still names the release that works.
const fallbackRoot = mkdtempSync(join(tmpdir(), "dsh-upgrade-fallback-"));
const fallbackProfile = join(fallbackRoot, "profile");
mkdirSync(join(fallbackProfile, "node_modules", "dsh-better-sidebar"), { recursive: true });
writeFileSync(join(fallbackProfile, "package.json"), JSON.stringify({ name: "profile", dependencies: { "dsh-better-sidebar": "0.35.1" } }));
writeFileSync(join(fallbackProfile, "node_modules", "dsh-better-sidebar", "package.json"), JSON.stringify({ name: "dsh-better-sidebar", version: "0.35.1", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } }));
try {
	const fallbackCtx = {
		pluginManager: { listBundles: async () => [{ name: "dsh-better-sidebar", version: "0.35.1", enabled: true, installed: true }] },
		readManifest: (bundle) => ({
			manifest: { name: bundle.name, version: "0.35.1", engines: { dsh: ">=0.3.0-rc.1 <0.4.0" } },
			dir: join(fallbackProfile, "node_modules", "dsh-better-sidebar")
		}),
		profileContext: { dir: fallbackProfile }
	};
	const fallbackPlan = await pluginUpgradePlan(fallbackCtx, "0.2.2-rc.5", {
		hostVersion: "0.2.2-rc.5",
		fetch: blockedFetch,
		childFetch: blockedChild,
		npm: npmRunner(["0.35.1", "0.33.0"], legacyManifests)
	});
	const fallbackRow = fallbackPlan.ok === true
		? (fallbackPlan.plan.plugins.filter((row) => row.name === "dsh-better-sidebar")[0] || null)
		: null;
	check("a plan falls back to the CLI when the host cannot fetch", fallbackRow !== null && fallbackRow.status === "rollback" && fallbackRow.best === "0.33.0", fallbackPlan.ok === true ? fallbackRow : fallbackPlan);
} finally {
	rmSync(fallbackRoot, { recursive: true, force: true });
}

// --- host pluginManager transaction path -------------------------------------
const mgrRoot = mkdtempSync(join(tmpdir(), "dsc-plugin-manager-"));
try {
	mkdirSync(join(mgrRoot, "node_modules", "mgr"), { recursive: true });
	writeFileSync(join(mgrRoot, "package.json"), JSON.stringify({ name: "web-profile", dependencies: { mgr: "0.30.0" } }));
	writeFileSync(join(mgrRoot, "node_modules", "mgr", "package.json"), JSON.stringify({ name: "mgr", version: "0.30.0", engines: { dsh: MODERN } }));
	let updates = [];
	const mgrCtx = {
		pluginManager: {
			listBundles: async () => [{ name: "mgr", installed: true, version: "0.30.0", enabled: true }],
			updateBundle: async (name, version, opts) => {
				updates.push({ name, version, opts });
				writeFileSync(join(mgrRoot, "node_modules", "mgr", "package.json"), JSON.stringify({ name: "mgr", version: version, engines: { dsh: MODERN } }));
				return { from: "0.30.0", to: version, step: "install", result: { changed: true, application: "restart-required", stage: "install", target: name } };
			}
		},
		profileContext: { dir: mgrRoot }
	};
	let directRan = 0;
	const mgrRes = await applyPluginVersion(mgrCtx, { name: "mgr", version: "0.31.0", confirm: true }, {
		evaluator: evaluate,
		hostVersion: "0.3.0-rc.2",
		readManifest: () => ({ manifest: { name: "mgr", version: "0.30.0", engines: { dsh: MODERN } } }),
		registry: "https://r.test",
		fetch: async () => ({ status: 200, ok: true, json: async () => packument("mgr", [["0.30.0", MODERN], ["0.31.0", MODERN]]) }),
		runInstall: async () => { directRan += 1; return { ok: true }; }
	});
	check("an upgrade goes through the host plugin manager", mgrRes.ok === true && updates.length === 1 && updates[0].name === "mgr" && updates[0].version === "0.31.0", mgrRes);
	check("a host-manager install does not spawn the direct installer", directRan === 0, directRan);
	check("a host-manager install is reported as installed", mgrRes.ok === true && mgrRes.action.installed === "0.31.0" && mgrRes.action.restartRequired === true, mgrRes.action);
} finally {
	rmSync(mgrRoot, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("plugin upgrade unit: OK (" + (failures.length === 0 ? "60+" : "0") + " assertions)");
