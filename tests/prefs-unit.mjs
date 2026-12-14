/** Unit tests for the host-side update preferences (channel and pin). */
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "dsc-prefs-"));
process.env.DSH_HOME = join(root, "dsh");
process.env.LOCALAPPDATA = join(root, "local");
process.env.XDG_STATE_HOME = join(root, "state");

const { CHANNELS, DEFAULT_CHANNEL, normalizePrefs, readPrefs, writePrefs } = await import("../lib/host-prefs.js");
const { stateDir } = await import("../lib/paths.js");

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}
function codeOf(fn) {
	try {
		fn();
		return null;
	} catch (error) {
		return error && error.code ? error.code : "no-code";
	}
}

const file = join(stateDir(), "settings.json");
check("the channels are the published dist-tags", CHANNELS.join(",") === "latest,next,alpha", CHANNELS);
check("the default channel is latest", DEFAULT_CHANNEL === "latest");
check("a legacy rc channel follows next", normalizePrefs({ channel: "rc" }).channel === "next", normalizePrefs({ channel: "rc" }));
check("a missing file reads as the defaults", readPrefs().channel === "latest" && readPrefs().pin === null, readPrefs());
check("an unknown channel falls back", normalizePrefs({ channel: "beta" }).channel === "latest");
check("a v-prefixed pin is normalised", normalizePrefs({ pin: "v1.2.3" }).pin === "1.2.3", normalizePrefs({ pin: "v1.2.3" }));
check("a malformed pin is dropped", normalizePrefs({ pin: "one" }).pin === null);
check("null input is the default", normalizePrefs(null).channel === "latest");
check("an array is not an object", normalizePrefs([]).channel === "latest");

const saved = writePrefs({ channel: "next" });
check("a channel is stored", saved.channel === "next" && readPrefs().channel === "next", readPrefs());
check("the file is created in the state folder", readdirSync(stateDir()).indexOf("settings.json") !== -1, readdirSync(stateDir()));
const onDisk = JSON.parse(readFileSync(file, "utf8"));
check("the document carries a version", onDisk.version === 1, onDisk);
check("the document carries the channel", onDisk.channel === "next", onDisk);
check("no temp file is left behind", readdirSync(stateDir()).every((name) => !name.endsWith(".tmp")), readdirSync(stateDir()));

check("an omitted field is kept", writePrefs({ pin: "0.12.0" }).channel === "next", readPrefs());
check("a pin is stored", readPrefs().pin === "0.12.0", readPrefs());
check("pin: null clears it", writePrefs({ pin: null }).pin === null && readPrefs().pin === null, readPrefs());
check("an unknown channel is refused", codeOf(() => writePrefs({ channel: "beta" })) === "invalid-channel");
check("a malformed version is refused", codeOf(() => writePrefs({ pin: "latest" })) === "invalid-version");
check("a refusal does not touch the file", readPrefs().channel === "next", readPrefs());

writeFileSync(file, "{ not json", "utf8");
check("a corrupt file reads as the defaults", readPrefs().channel === "latest" && readPrefs().pin === null, readPrefs());
check("a corrupt file can be repaired", writePrefs({ channel: "rc" }).channel === "next", readPrefs());

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("host prefs unit: OK (" + (readdirSync(stateDir()).length) + " file(s) in the state folder)");
