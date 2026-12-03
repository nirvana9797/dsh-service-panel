/** Unit tests for the semver helpers used by the update check. */
import { compareVersions, isNewerVersion, parseVersion } from "../lib/version.js";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const accepted = ["0.2.2", "v0.2.2", "0.2.2-rc.5", "0.2.2-rc.5+build.7", "1.0.0-alpha.beta", " 0.2.2 "];
for (const value of accepted) check("parses " + JSON.stringify(value), parseVersion(value) !== null, parseVersion(value));
for (const value of ["", "0.2", "0.2.2.1", "latest", "0.2.2-", "x.y.z", null, undefined, 3]) {
	check("rejects " + JSON.stringify(value), parseVersion(value) === null, parseVersion(value));
}

const ordered = [
	["0.2.2-rc.4", "0.2.2-rc.5"],
	["0.2.2-rc.5", "0.2.2-rc.10"],
	["0.2.2-rc.10", "0.2.2"],
	["0.2.2", "0.2.3"],
	["0.2.3", "0.3.0"],
	["0.3.0", "1.0.0"],
	["1.0.0-alpha", "1.0.0-alpha.1"],
	["1.0.0-alpha.1", "1.0.0-alpha.beta"],
	["1.0.0-alpha.beta", "1.0.0-beta"],
];
for (const [lower, higher] of ordered) {
	check(lower + " < " + higher, compareVersions(lower, higher) < 0, compareVersions(lower, higher));
	check(higher + " > " + lower, compareVersions(higher, lower) > 0, compareVersions(higher, lower));
	check("isNewer(" + higher + ", " + lower + ")", isNewerVersion(higher, lower) === true);
	check("notNewer(" + lower + ", " + higher + ")", isNewerVersion(lower, higher) === false);
}
check("equal versions compare to 0", compareVersions("0.2.2", "v0.2.2") === 0, compareVersions("0.2.2", "v0.2.2"));
check("the same version is not newer", isNewerVersion("0.2.2", "0.2.2") === false);
check("a malformed candidate is never newer", isNewerVersion("garbage", "0.2.2") === false);
check("a malformed current is never newer", isNewerVersion("0.2.3", "garbage") === false);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("version unit: OK (" + (accepted.length + ordered.length * 2) + " assertions)");
