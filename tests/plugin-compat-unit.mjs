/** Unit tests for the pre-update plugin compatibility probe. */
import { evaluateManifestCompatibility, satisfiesRange, checkPluginCompatibility, pluginCompatibilityReport } from "../lib/plugin-compat.js";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

// --- semver ranges -----------------------------------------------------------
const ranges = [
	["0.2.3", "0.2.3", true],
	["0.2.3", "=0.2.3", true],
	["0.2.3", "v0.2.3", true],
	["0.2.3", ">=0.2.2-rc.3 <0.3.0", true],
	["0.3.0", ">=0.2.2-rc.3 <0.3.0", false],
	["0.2.3", "^0.2.1-rc.5", true],
	["0.3.0", "^0.2.1-rc.5", false],
	["0.2.3", "~0.2.1", true],
	["0.3.0", "~0.2.1", false],
	["0.2.3", ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1 || >=0.2.3-alpha.4", true],
	["0.2.2-rc.5", ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1 || >=0.2.3-alpha.4", true],
	["0.2.1-rc.4", ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1 || >=0.2.3-alpha.4", true],
	["0.2.0-rc.1", ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1 || >=0.2.3-alpha.4", false],
	["0.2.3-alpha.2", ">=0.2.2-rc.1 <0.2.3-0 || 0.2.3-alpha.2", true],
	["0.2.3", ">=0.2.2-rc.1 <0.2.3-0 || 0.2.3-alpha.2", false],
	["0.2.3", "*", true],
	["1.2.3", ">=0.1.5-rc.1", true],
	["1.2.3", ">=0.1.5-rc.1 <2.0.0", true],
	["2.0.0", ">=0.1.5-rc.1 <2.0.0", false],
	["0.2.3", "0.2.3-alpha.2", false],
	["0.2.3-alpha.2", "0.2.3-alpha.2", true],
	["0.2.4", "0.2.x", true],
	["0.3.0", "0.2.x", false],
	["1.5.0", "1.2.3 - 1.5.0", true],
	["1.6.0", "1.2.3 - 1.5.0", false],
	["1.2.0", "1.2 - 1.5", true],
	["1.6.0", "1.2 - 1.5", false]
];
for (const [version, range, expected] of ranges) {
	check(version + " in " + JSON.stringify(range), satisfiesRange(version, range) === expected, satisfiesRange(version, range));
}
check("malformed range never matches", satisfiesRange("1.0.0", "not-a-range") === false);
check("empty range behaves like *", satisfiesRange("1.0.0", "") === true);

// --- manifest evaluation -----------------------------------------------------
const enginesOnly = evaluateManifestCompatibility({ name: "a", version: "1.0.0", engines: { dsh: ">=0.3.0" } }, "0.2.3");
check("engines.dsh mismatch is reported", enginesOnly && enginesOnly.name === "a" && enginesOnly.requirements["engines.dsh"] === ">=0.3.0", enginesOnly);
check("engines.dsh match returns null", evaluateManifestCompatibility({ name: "a", version: "1.0.0", engines: { dsh: ">=0.2.0" } }, "0.2.3") === null);
check(
	"engines.dsh wins over incompatible peers",
	evaluateManifestCompatibility({ name: "a", version: "1.0.0", engines: { dsh: ">=0.2.0" }, peerDependencies: { "@deepseek-ai/dsh": ">=9.0.0" } }, "0.2.3") === null
);
const peers = evaluateManifestCompatibility(
	{ name: "b", version: "2.0.0", peerDependencies: { "@deepseek-ai/dsh": ">=0.3.0", "@deepseek-ai/dsh-client-runtime": "^0.4.0", lodash: ">=99.0.0" } },
	"0.2.3"
);
check("only DSH peer dependencies are checked", peers && peers.requirements["peerDependencies.@deepseek-ai/dsh"] === ">=0.3.0" && peers.requirements["peerDependencies.@deepseek-ai/dsh-client-runtime"] === "^0.4.0", peers);
check("unrelated peers are ignored", peers && !("peerDependencies.lodash" in peers.requirements), peers);
check(
	"workspace peer ranges mean the target version",
	evaluateManifestCompatibility({ name: "c", version: "1.0.0", peerDependencies: { "@deepseek-ai/dsh": "workspace:^" } }, "0.2.3") === null
);
check("no DSH requirement returns null", evaluateManifestCompatibility({ name: "d", version: "1.0.0", peerDependencies: { lodash: ">=9" } }, "0.2.3") === null);
let threw = false;
try {
	evaluateManifestCompatibility([], "0.2.3");
} catch (error) {
	threw = error instanceof TypeError;
}
check("non-object manifests throw TypeError", threw);

// --- installed plugin scan ---------------------------------------------------
const bundles = [
	{ name: "dsh-good", version: "1.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-old", version: "2.0.0", installed: true, enabled: false, availability: "profile" },
	{ name: "dsh-missing", version: "3.0.0", installed: true, enabled: true, availability: "missing" },
	{ name: "dsh-not-installed", version: "4.0.0", installed: false, enabled: false, availability: "profile" },
	{ name: "dsh-skipped", version: "5.0.0", installed: true, enabled: true, availability: "profile" }
];
const manifests = {
	"dsh-good": { name: "dsh-good", version: "1.0.0", engines: { dsh: ">=0.2.0" } },
	"dsh-old": { name: "dsh-old", version: "2.0.0", peerDependencies: { "@deepseek-ai/dsh": ">=0.3.0" } }
};
const ctx = {
	pluginManager: { listBundles: async () => bundles },
	pluginPackages: {
		packageOf(name) {
			const manifest = manifests[name];
			return manifest ? { name, version: manifest.version, dir: "C:/plugins/" + name, manifestPath: "C:/plugins/" + name + "/package.json", manifest } : undefined;
		}
	},
	baseUrl: "file:///C:/profile/"
};
const scan = await checkPluginCompatibility(ctx, "0.2.3", { evaluator: (manifest, target) => evaluateManifestCompatibility(manifest, target) });
check("scan succeeds", scan.ok === true, scan);
check("scan reports the target", scan.compatibility.target === "0.2.3", scan.compatibility);
check("scan filters missing and uninstalled bundles", scan.compatibility.total === 3, scan.compatibility);
check("scan counts readable manifests", scan.compatibility.checked === 2, scan.compatibility);
check("scan counts unreadable manifests", scan.compatibility.skipped === 1, scan.compatibility);
check("scan finds the incompatible disabled plugin", scan.compatibility.plugins.length === 1 && scan.compatibility.plugins[0].name === "dsh-old" && scan.compatibility.plugins[0].enabled === false, scan.compatibility.plugins);

const compatible = await checkPluginCompatibility(ctx, "0.3.0", { evaluator: (manifest, target) => evaluateManifestCompatibility(manifest, target) });
check("a newer target clears the mismatch", compatible.ok === true && compatible.compatibility.plugins.length === 0, compatible);

const noManager = await checkPluginCompatibility({}, "0.3.0");
check("missing plugin manager is reported", noManager.ok === false && noManager.error.code === "plugin-manager-unavailable", noManager);
const listFailure = await checkPluginCompatibility({ pluginManager: { listBundles: async () => { throw new Error("boom"); } } }, "0.3.0");
check("list failure is reported", listFailure.ok === false && listFailure.error.code === "list-failed" && listFailure.error.message === "boom", listFailure);
const invalid = await checkPluginCompatibility(ctx, "");
check("empty target version is rejected", invalid.ok === false && invalid.error.code === "invalid-version", invalid);

// --- full compatibility report -----------------------------------------------
const reportBundles = [
	{ name: "dsh-compatible", version: "1.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-incompatible", version: "2.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-peer-only", version: "3.0.0", installed: true, enabled: false, availability: "profile" },
	{ name: "dsh-silent", version: "4.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-broken", version: "5.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-exploding", version: "6.0.0", installed: true, enabled: true, availability: "profile" },
	{ name: "dsh-missing", version: "7.0.0", installed: true, enabled: true, availability: "missing" }
];
const reportManifests = {
	"dsh-compatible": { name: "dsh-compatible", version: "1.0.0", engines: { dsh: "^0.2.2-rc.5" } },
	"dsh-incompatible": { name: "dsh-incompatible", version: "2.0.0", engines: { dsh: ">=0.3.0" }, peerDependencies: { "@deepseek-ai/dsh": ">=0.2.0" } },
	"dsh-peer-only": { name: "dsh-peer-only", version: "3.0.0", peerDependencies: { "@deepseek-ai/dsh": ">=0.3.0", "@deepseek-ai/dsh-runtime": "^0.4.0", lodash: ">=9" } },
	"dsh-silent": { name: "dsh-silent", version: "4.0.0", peerDependencies: { lodash: ">=9" } },
	"dsh-exploding": { name: "dsh-exploding", version: "6.0.0", engines: { dsh: ">=0.2.0" } }
};
const reportCtx = { pluginManager: { listBundles: async () => reportBundles } };
const report = await pluginCompatibilityReport(reportCtx, "0.2.2-rc.5", {
	hostVersion: "0.2.2-rc.5",
	now: "2026-12-14T00:00:00.000Z",
	readManifest(bundle) {
		if (bundle.name === "dsh-broken") throw new Error("manifest unreadable");
		const manifest = reportManifests[bundle.name];
		return manifest ? { manifest, version: manifest.version } : null;
	},
	evaluator(manifest, target) {
		if (manifest.name === "dsh-exploding") throw new Error("evaluator exploded");
		return evaluateManifestCompatibility(manifest, target);
	}
});
check("report succeeds", report.ok === true && report.action === "plugin-compat-report", report);
check("report lists every installed non-missing bundle", report.report && report.report.total === 6 && report.report.plugins.length === 6, report.report);
check("report echoes the target and host", report.report.target === "0.2.2-rc.5" && report.report.hostVersion === "0.2.2-rc.5", report.report);
check("report uses the injected clock", report.report.generatedAt === "2026-12-14T00:00:00.000Z", report.report.generatedAt);
const byName = Object.fromEntries(report.report.plugins.map((plugin) => [plugin.name, plugin]));
check("report is sorted by plugin name", report.report.plugins.map((plugin) => plugin.name).join(",") === "dsh-broken,dsh-compatible,dsh-exploding,dsh-incompatible,dsh-peer-only,dsh-silent", report.report.plugins.map((plugin) => plugin.name));
check("ok keeps the declared range, not the target", byName["dsh-compatible"] && byName["dsh-compatible"].status === "ok" && byName["dsh-compatible"].requirements["engines.dsh"] === "^0.2.2-rc.5", byName["dsh-compatible"]);
check("incompatible keeps the declared range", byName["dsh-incompatible"] && byName["dsh-incompatible"].status === "incompatible" && byName["dsh-incompatible"].requirements["engines.dsh"] === ">=0.3.0" && !Object.values(byName["dsh-incompatible"].requirements).includes("0.2.2-rc.5"), byName["dsh-incompatible"]);
check("engines.dsh takes precedence over peers", !("peerDependencies.@deepseek-ai/dsh" in byName["dsh-incompatible"].requirements), byName["dsh-incompatible"]);
check("peer-only plugins use DSH peer ranges", byName["dsh-peer-only"] && byName["dsh-peer-only"].status === "incompatible" && byName["dsh-peer-only"].requirements["peerDependencies.@deepseek-ai/dsh"] === ">=0.3.0" && byName["dsh-peer-only"].requirements["peerDependencies.@deepseek-ai/dsh-runtime"] === "^0.4.0" && !("peerDependencies.lodash" in byName["dsh-peer-only"].requirements), byName["dsh-peer-only"]);
check("undeclared plugins stay compatible with an empty requirements object", byName["dsh-silent"] && byName["dsh-silent"].status === "ok" && byName["dsh-silent"].declared === false && Object.keys(byName["dsh-silent"].requirements).length === 0, byName["dsh-silent"]);
check("an unreadable manifest becomes a row instead of throwing", byName["dsh-broken"] && byName["dsh-broken"].status === "unreadable" && Object.keys(byName["dsh-broken"].requirements).length === 0, byName["dsh-broken"]);
check("one throwing evaluator degrades only that row", byName["dsh-exploding"] && byName["dsh-exploding"].status === "unreadable" && byName["dsh-compatible"].status === "ok", report.report.plugins);
check("report counts checked and skipped manifests", report.report.checked === 4 && report.report.skipped === 2, report.report);

const reportNoManager = await pluginCompatibilityReport({}, "0.2.2-rc.5");
check("a report without a plugin manager is structured", reportNoManager.ok === false && reportNoManager.error.code === "plugin-manager-unavailable", reportNoManager);
const reportListFailure = await pluginCompatibilityReport({ pluginManager: { listBundles: async () => { throw new Error("boom"); } } }, "0.2.2-rc.5");
check("a report list failure is structured", reportListFailure.ok === false && reportListFailure.error.code === "list-failed" && reportListFailure.error.message === "boom", reportListFailure);
for (const badTarget of ["", "   ", null, 42, "0.3", "0.3.0.1", "latest", "v"]) {
	const badReport = await pluginCompatibilityReport(reportCtx, badTarget);
	check("report rejects target " + JSON.stringify(badTarget), badReport.ok === false && badReport.error.code === "invalid-version", badReport);
}

// --- an incompatible row names only the range that rejects the target --------
const mixedCtx = {
	pluginManager: {
		listBundles: async () => [
			{ name: "dsh-mixed", version: "8.0.0", installed: true, enabled: true, availability: "profile" }
		]
	}
};
const mixedManifest = {
	name: "dsh-mixed",
	version: "8.0.0",
	peerDependencies: { "@deepseek-ai/dsh": "^0.2.2-rc.5", "@deepseek-ai/dsh-runtime": ">=0.9.0" }
};
const mixedRead = () => ({ manifest: mixedManifest, version: mixedManifest.version });
const mixedReport = await pluginCompatibilityReport(mixedCtx, "0.2.2-rc.5", {
	readManifest: mixedRead,
	evaluator: (manifest, target) => evaluateManifestCompatibility(manifest, target)
});
const mixedRow = mixedReport.report.plugins[0];
check("a mixed peer set reports only the unmet range", mixedRow.status === "incompatible"
	&& mixedRow.requirements["peerDependencies.@deepseek-ai/dsh-runtime"] === ">=0.9.0"
	&& !("peerDependencies.@deepseek-ai/dsh" in mixedRow.requirements), mixedRow);

// dsh-app-boot names the bare package; the panel must see one key shape.
const bareReport = await pluginCompatibilityReport(mixedCtx, "0.2.2-rc.5", {
	readManifest: mixedRead,
	evaluator: () => ({ name: "dsh-mixed", version: "8.0.0", requirements: { "@deepseek-ai/dsh": ">=0.3.0" } })
});
const bareRow = bareReport.report.plugins[0];
check("an evaluator naming the bare package is normalized",
	bareRow.status === "incompatible" && bareRow.requirements["peerDependencies.@deepseek-ai/dsh"] === ">=0.3.0", bareRow);

const prefixedReport = await pluginCompatibilityReport(mixedCtx, " v0.2.2-rc.5 ", {
	readManifest: mixedRead,
	evaluator: (manifest, target) => evaluateManifestCompatibility(manifest, target)
});
check("a v-prefixed complete version is accepted", prefixedReport.ok === true && prefixedReport.report.target === "v0.2.2-rc.5", prefixedReport);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("plugin compat unit: OK (" + (ranges.length + 3) + "+ assertions)");
