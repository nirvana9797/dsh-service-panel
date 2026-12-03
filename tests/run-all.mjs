/** Runs every test suite in this directory, in order. */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const suites = readdirSync(here)
	// e2e-live.mjs needs a running harness plus a token, so it is run by hand.
	.filter((file) => file.endsWith(".mjs") && file !== "run-all.mjs" && file !== "e2e-live.mjs")
	.sort();

let failed = 0;
for (const suite of suites) {
	process.stdout.write("• " + suite + "\n");
	const result = spawnSync(process.execPath, [join(here, suite)], { stdio: "inherit" });
	if (result.status !== 0) failed += 1;
}
if (failed > 0) {
	console.error("\n" + failed + " of " + suites.length + " suites failed");
	process.exit(1);
}
console.log("\nall " + suites.length + " suites passed");