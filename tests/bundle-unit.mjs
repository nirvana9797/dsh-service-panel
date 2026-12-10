/**
 * Unit tests for the diagnostics bundle.
 *
 * Two things matter here: the archive must not carry a credential off the
 * machine, and it must be readable by whoever opens the issue. The redaction
 * tests therefore check both directions - the token is gone, and ordinary text
 * (a version number, a long word, a query without a token) is untouched.
 */
import { inflateRawSync } from "node:zlib";
import {
	BUNDLE_LOG_BYTES,
	BUNDLE_MAX_LOGS,
	buildBundle,
	redactText,
	tailOf
} from "../lib/bundle.js";
import { readZipNames } from "../lib/zip.js";

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
	if (condition) {
		passed += 1;
		return;
	}
	failed += 1;
	console.log("FAIL " + name + (detail === undefined ? "" : ": " + detail));
}

function textOf(entries, name) {
	return entries.find((entry) => entry.name === name);
}

// --- redaction ---------------------------------------------------------------
check("a url token is masked", redactText("http://h/p?token=abc") === "http://h/p?token=***", redactText("http://h/p?token=abc"));
check("a second query token is masked", redactText("/x?a=1&access_token=abc&b=2") === "/x?a=1&access_token=***&b=2", redactText("/x?a=1&access_token=abc&b=2"));
check("auth, key and secret are masked", redactText("?auth=1&key=2&secret=3") === "?auth=***&key=***&secret=***", redactText("?auth=1&key=2&secret=3"));
check("the token rule ignores case", redactText("?TOKEN=abc") === "?TOKEN=***", redactText("?TOKEN=abc"));
check("a json token is masked", redactText("{\"token\":\"x\"}") === "{\"token\":\"***\"}", redactText("{\"token\":\"x\"}"));
check("a json password is masked", redactText("{\"password\": \"hunter2\"}") === "{\"password\": \"***\"}", redactText("{\"password\": \"hunter2\"}"));
check("a json api key is masked", redactText("{\"api_key\":\"abc\"}") === "{\"api_key\":\"***\"}", redactText("{\"api_key\":\"abc\"}"));
check("a json api-key variant is masked", redactText("{\"api-key\":\"abc\"}") === "{\"api-key\":\"***\"}", redactText("{\"api-key\":\"abc\"}"));
check("a json authorization is masked", redactText("{\"Authorization\":\"abc\"}") === "{\"Authorization\":\"***\"}", redactText("{\"Authorization\":\"abc\"}"));
check("a bearer header is masked", redactText("Authorization: Bearer xyz") === "Authorization: Bearer ***", redactText("Authorization: Bearer xyz"));
check("a bearer token with punctuation is masked", redactText("Bearer a.b_c-d+e/f==") === "Bearer ***", redactText("Bearer a.b_c-d+e/f=="));
check("a bearer token ignores case", redactText("bearer xyz") === "Bearer ***", redactText("bearer xyz"));
check("an env api key is masked", redactText("OPENAI_API_KEY=sk-abc123456789012345") === "OPENAI_API_KEY=***", redactText("OPENAI_API_KEY=sk-abc123456789012345"));
check("a bare provider key is masked", redactText("key sk-abcdefghijklmnopqrstuvwxyz") === "key ***", redactText("key sk-abcdefghijklmnopqrstuvwxyz"));
check("a word that merely ends in key is kept", redactText("MONKEY=banana") === "MONKEY=banana", redactText("MONKEY=banana"));
check("a 32 hex token is masked", redactText("key " + "a".repeat(32)) === "key ***", redactText("key " + "a".repeat(32)));
check("a 64 hex token is masked", redactText("f".repeat(64)) === "***", redactText("f".repeat(64)));
check("a short hex string is kept", redactText("deadbeef") === "deadbeef", redactText("deadbeef"));
check("a 31 character hex string is kept", redactText("a".repeat(31)) === "a".repeat(31), redactText("a".repeat(31)));

check("a version number is kept", redactText("0.15.0") === "0.15.0", redactText("0.15.0"));
check("a plain query is kept", redactText("http://h/p?page=2&sort=name") === "http://h/p?page=2&sort=name", redactText("http://h/p?page=2&sort=name"));
check("ordinary prose is kept", redactText("the helper exited with code 1 after 1200 ms") === "the helper exited with code 1 after 1200 ms", redactText("the helper exited with code 1 after 1200 ms"));
check("a long word under 32 is kept", redactText("supercalifragilisticexpialidocious") === "supercalifragilisticexpialidocious", redactText("supercalifragilisticexpialidocious"));
check("a path is kept", redactText("C:\\\\Users\\\\me\\\\.dsh\\\\logs") === "C:\\\\Users\\\\me\\\\.dsh\\\\logs", redactText("C:\\\\Users\\\\me\\\\.dsh\\\\logs"));
check("a non-string becomes empty", redactText(undefined) === "" && redactText(42) === "" && redactText(null) === "", [redactText(undefined), redactText(42)]);

// --- tail --------------------------------------------------------------------
check("a short text is returned whole", tailOf("hello", 1024) === "hello", tailOf("hello", 1024));
check("an empty text stays empty", tailOf("", 10) === "", tailOf("", 10));
{
	const text = "line1\nline2\nline3\n";
	const tail = tailOf(text, 8);
	check("a tail starts after a newline", tail === "line3\n" || tail === "\nline3\n", JSON.stringify(tail));
	check("a tail is a suffix of the original", text.endsWith(tail), tail);
}
{
	// A real log has line breaks, so the tail can be trimmed back to one.
	const chinese = new Array(400).fill("中文日志内容").join("\n");
	const tail = tailOf(chinese, 101);
	check("a chinese tail is smaller than the limit", Buffer.byteLength(tail, "utf8") <= 101, Buffer.byteLength(tail, "utf8"));
	check("a chinese tail has no replacement character", tail.indexOf("\ufffd") === -1, tail.slice(0, 20));
	check("a chinese tail is a suffix", chinese.endsWith(tail), tail.slice(0, 20));
	check("a chinese tail keeps content", tail.length > 0, tail.length);
}
{
	// A single long line cannot be cut without breaking a character, so it is dropped.
	const single = "中".repeat(200);
	check("a single long line yields nothing", tailOf(single, 100) === "", tailOf(single, 100));
}
{
	const exact = "abc";
	check("an exact fit is not truncated", tailOf(exact, 3) === "abc", tailOf(exact, 3));
	check("a zero limit yields nothing", tailOf("abc", 0) === "", tailOf("abc", 0));
	check("a negative limit yields nothing", tailOf("abc", -5) === "", tailOf("abc", -5));
}

// --- the bundle --------------------------------------------------------------
const exportedAt = new Date(2024, 4, 15, 13, 45, 30);
function baseInput() {
	return {
		exportedAt: exportedAt,
		diagnosticsText: "report\n?token=abc\n",
		manifest: { plugin: "dsh-service-panel", version: "0.15.0" },
		selfCheck: { ok: true, checks: [] },
		history: { items: [] },
		prefs: { channel: "latest" }
	};
}

{
	const result = buildBundle(baseInput());
	const names = readZipNames(result.buffer);
	check("the archive holds the report first", names[0] === "diagnostics.txt", names);
	check("the archive holds the manifest second", names[1] === "manifest.json", names);
	check("the optional files follow", names.slice(2).join(",") === "self-check.json,history.json,prefs.json", names);
	check("the entries mirror the archive", result.entries.map((entry) => entry.name).join(",") === names.join(","), result.entries);
	check("every entry reports its bytes", result.entries.every((entry) => Number.isInteger(entry.bytes) && entry.bytes >= 0), result.entries);
	check("totalBytes is the archive length", result.totalBytes === result.buffer.length, [result.totalBytes, result.buffer.length]);
	check("the filename is timestamped", result.filename === "dsh-service-panel-diagnostics-20240515-134530.zip", result.filename);
	check("the filename matches the documented shape", /^dsh-service-panel-diagnostics-\d{8}-\d{6}\.zip$/.test(result.filename), result.filename);
}
{
	const result = buildBundle(baseInput());
	const manifest = JSON.parse(textOfText(result.buffer, "manifest.json"));
	check("the manifest keeps the caller fields", manifest.plugin === "dsh-service-panel" && manifest.version === "0.15.0", manifest);
	check("the manifest gets exportedAt", manifest.exportedAt === exportedAt.toISOString(), manifest.exportedAt);
	check("the manifest lists every file", manifest.files.join(",") === "diagnostics.txt,manifest.json,self-check.json,history.json,prefs.json", manifest.files);
}
{
	const result = buildBundle({ exportedAt: exportedAt, diagnosticsText: "plain", manifest: { a: 1 } });
	const names = readZipNames(result.buffer);
	check("optional files are omitted when absent", names.join(",") === "diagnostics.txt,manifest.json", names);
	const manifest = JSON.parse(textOfText(result.buffer, "manifest.json"));
	check("the manifest lists only what exists", manifest.files.join(",") === "diagnostics.txt,manifest.json", manifest.files);
}
{
	const input = baseInput();
	input.diagnosticsText = "secret ?token=abc\npassword in json {\"password\":\"hunter2\"}\nBearer abc.def\n" + "a".repeat(40);
	const result = buildBundle(input);
	const text = textOfText(result.buffer, "diagnostics.txt");
	check("the report is redacted", text.indexOf("abc") === -1 || text.indexOf("?token=***") !== -1, text);
	check("the report keeps the token key", text.indexOf("?token=***") !== -1, text);
	check("the report masks the json password", text.indexOf("hunter2") === -1, text);
	check("the report masks the bearer token", text.indexOf("Bearer ***") !== -1, text);
	check("the report masks the hex run", text.indexOf("a".repeat(40)) === -1, text);
}
{
	const input = baseInput();
	input.prefs = { channel: "latest", note: "?token=abc", hex: "b".repeat(32) };
	const result = buildBundle(input);
	const prefs = textOfText(result.buffer, "prefs.json");
	check("json values are redacted too", prefs.indexOf("abc") === -1, prefs);
	check("json hex values are redacted too", prefs.indexOf("b".repeat(32)) === -1, prefs);
	check("json stays valid after redaction", (() => { try { JSON.parse(prefs); return true; } catch { return false; } })(), prefs);
}
{
	const input = baseInput();
	input.logs = [
		{ name: "helper.log", text: "first\nsecond\n?token=abc\n" },
		{ name: "bad name/with spaces.log", text: "x" }
	];
	const result = buildBundle(input);
	const names = readZipNames(result.buffer);
	check("logs come last", names.slice(-2).join(",") === "logs/helper.log,logs/bad_name_with_spaces.log", names);
	const log = textOfText(result.buffer, "logs/helper.log");
	check("a log is redacted", log.indexOf("abc") === -1, log);
}
{
	const input = baseInput();
	input.logs = [
		{ name: "a.log", text: "1" },
		{ name: "a.log", text: "2" },
		{ name: "a.log", text: "3" }
	];
	const names = readZipNames(buildBundle(input).buffer).filter((name) => name.startsWith("logs/"));
	check("duplicate log names are numbered", names.join(",") === "logs/a.log,logs/a.log-2,logs/a.log-3", names);
}
{
	const input = baseInput();
	input.logs = [
		{ name: "a.log", text: "1" },
		{ name: "a-2.log", text: "2" },
		{ name: "a.log", text: "3" }
	];
	const names = readZipNames(buildBundle(input).buffer).filter((name) => name.startsWith("logs/"));
	check("a numbered name does not collide", new Set(names).size === names.length, names);
}
{
	const input = baseInput();
	input.logs = [];
	for (let index = 0; index < 10; index += 1) input.logs.push({ name: "l" + index + ".log", text: "line\n" });
	const result = buildBundle(input);
	const logs = readZipNames(result.buffer).filter((name) => name.startsWith("logs/"));
	check("the log count is capped", logs.length === BUNDLE_MAX_LOGS, logs);
	check("the cap is four", BUNDLE_MAX_LOGS === 4, BUNDLE_MAX_LOGS);
}
{
	const input = baseInput();
	const longText = "head\n" + "中".repeat(BUNDLE_LOG_BYTES);
	input.logs = [{ name: "big.log", text: longText }];
	const result = buildBundle(input);
	const stored = textOf(result.entries, "logs/big.log");
	check("a log is truncated to the limit", stored.bytes <= BUNDLE_LOG_BYTES, stored);
	check("a truncated log is still a suffix", longText.endsWith(textOfText(result.buffer, "logs/big.log")), stored);
	check("a truncated log has no replacement character", textOfText(result.buffer, "logs/big.log").indexOf("\ufffd") === -1, stored);
}
{
	const result = buildBundle({ exportedAt: exportedAt, diagnosticsText: "x", manifest: { a: 1 }, logs: [] });
	check("empty logs still build", readZipNames(result.buffer).length === 2, readZipNames(result.buffer));
}
{
	const result = buildBundle({ exportedAt: exportedAt, diagnosticsText: "x", manifest: { a: 1 }, logs: [{ name: "", text: "y" }] });
	const names = readZipNames(result.buffer);
	check("an empty log name gets a fallback", names[names.length - 1] === "logs/log", names);
}
{
	let code = "no-throw";
	try {
		buildBundle({ exportedAt: exportedAt, manifest: {} });
	} catch (error) {
		code = error.code;
	}
	check("a missing report is refused", code === "invalid-input", code);
	let code2 = "no-throw";
	try {
		buildBundle({ exportedAt: exportedAt, diagnosticsText: "x" });
	} catch (error) {
		code2 = error.code;
	}
	check("a missing manifest is refused", code2 === "invalid-input", code2);
}
{
	const result = buildBundle(baseInput());
	check("the archive is a buffer", Buffer.isBuffer(result.buffer), typeof result.buffer);
	check("the archive is non-empty", result.buffer.length > 0, result.buffer.length);
}

function textOfText(buffer, name) {
	// Walk the local headers: the central directory tells us which entry is
	// which, the local header tells us where its payload starts.
	const names = readZipNames(buffer);
	const index = names.indexOf(name);
	if (index === -1) return "";
	let offset = 0;
	for (let current = 0; current < index; current += 1) {
		const nameLength = buffer.readUInt16LE(offset + 26);
		const extraLength = buffer.readUInt16LE(offset + 28);
		const compressed = buffer.readUInt32LE(offset + 18);
		offset += 30 + nameLength + extraLength + compressed;
	}
	const nameLength = buffer.readUInt16LE(offset + 26);
	const extraLength = buffer.readUInt16LE(offset + 28);
	const compressed = buffer.readUInt32LE(offset + 18);
	const start = offset + 30 + nameLength + extraLength;
	const body = buffer.subarray(start, start + compressed);
	return inflateRawSync(body).toString("utf8");
}

if (failed > 0) {
	console.log("bundle unit: " + failed + " failed, " + passed + " passed");
	process.exitCode = 1;
} else {
	console.log("bundle unit: OK (" + passed + " assertions)");
}
