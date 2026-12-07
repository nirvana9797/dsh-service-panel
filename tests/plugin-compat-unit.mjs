/** Unit tests for the pre-update plugin compatibility probe. */
import { evaluateManifestCompatibility, satisfiesRange, checkPluginCompatibility } from "../lib/plugin-compat.js";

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

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("plugin compat unit: OK (" + (ranges.length + 3) + "+ assertions)");
