/**
 * Diagnostics bundle: one zip the user can attach to an issue.
 *
 * The report already exists (the diagnostics RPC writes it), but an issue needs
 * the manifest, the self check, the recent restarts and the tail of the helper
 * log as well. Everything here is pure: no file system, no host call, so the
 * same input always produces the same archive and the tests can pin it.
 *
 * The archive leaves the machine, so every string goes through redactText:
 * a token pasted into a URL is exactly the kind of thing a log tail contains.
 */
import { buildZip } from "./zip.js";

/** Most logs one bundle carries; more than this stops being readable. */
export const BUNDLE_MAX_LOGS = 4;
/** Bytes kept from the end of each log. */
export const BUNDLE_LOG_BYTES = 128 * 1024;

const TOKEN_IN_QUERY = /([?&](?:token|access_token|auth|key|secret)=)[^&#\s"']+/gi;
const JSON_CREDENTIAL = /("(?:token|password|secret|api[_-]?key|authorization)"\s*:\s*")[^"]*(")/gi;
const ENV_CREDENTIAL = /(^|[\s;])((?:[A-Z][A-Z0-9]*_)*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|AUTH)\s*=\s*)[^\s"';]+/gi;
const PROVIDER_KEY = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/g;
const BEARER_HEADER = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi;
const BARE_HEX = /\b[A-Fa-f0-9]{32,}\b/g;

function bundleError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

/**
 * Mask the common shapes a credential takes in the material we collect. Order
 * matters: a URL token is rewritten before the bare-hex rule can chew it, and
 * the JSON and environment rules run before the hex rule for the same reason.
 *
 * @param {string} text
 * @returns {string}
 */
export function redactText(text) {
	if (typeof text !== "string") return "";
	return text
		.replace(TOKEN_IN_QUERY, "$1***")
		.replace(JSON_CREDENTIAL, "$1***$2")
		.replace(ENV_CREDENTIAL, "$1$2***")
		.replace(PROVIDER_KEY, "***")
		.replace(BEARER_HEADER, "Bearer ***")
		.replace(BARE_HEX, "***");
}

/**
 * Tail of a text, measured in UTF-8 bytes.
 *
 * Cutting a buffer can land inside a multi-byte character, and a lone half
 * character renders as U+FFFD. Rather than repair the first character, the
 * first (possibly broken) line is dropped: the next line starts on a byte
 * boundary, so the result is always valid UTF-8. A tail without a newline
 * cannot be trimmed safely, so it becomes an empty string.
 *
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
export function tailOf(text, maxBytes) {
	if (typeof text !== "string" || text === "") return "";
	const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0;
	if (limit === 0) return "";
	const bytes = Buffer.from(text, "utf8");
	if (bytes.length <= limit) return text;
	const tail = bytes.subarray(bytes.length - limit);
	const newline = tail.indexOf(0x0a);
	if (newline === -1) return "";
	return tail.subarray(newline + 1).toString("utf8");
}

/** Only characters every file system shows without quoting survive. */
function safeLogName(name) {
	const raw = typeof name === "string" ? name : "";
	const safe = raw.replace(/[^A-Za-z0-9._-]/g, "_");
	return safe === "" ? "log" : safe;
}

function uniqueLogName(name, used) {
	let candidate = name;
	let counter = 2;
	while (used.has(candidate)) {
		candidate = name + "-" + counter;
		counter += 1;
	}
	used.add(candidate);
	return candidate;
}

function pad2(value) {
	return value < 10 ? "0" + value : String(value);
}

/** Local time, so the file name matches the clock on the user's screen. */
function bundleFilename(date) {
	const stamp =
		date.getFullYear() +
		pad2(date.getMonth() + 1) +
		pad2(date.getDate()) +
		"-" +
		pad2(date.getHours()) +
		pad2(date.getMinutes()) +
		pad2(date.getSeconds());
	return "dsh-service-panel-diagnostics-" + stamp + ".zip";
}

/**
 * Assemble the bundle.
 *
 * @param {{
 *   exportedAt?: Date,
 *   diagnosticsText: string,
 *   manifest: object,
 *   selfCheck?: object,
 *   history?: object,
 *   prefs?: object,
 *   logs?: Array<{name: string, text: string}>
 * }} input
 * @returns {{buffer: Buffer, filename: string, entries: Array<{name: string, bytes: number}>, totalBytes: number}}
 */
export function buildBundle(input) {
	const source = input && typeof input === "object" ? input : {};
	if (typeof source.diagnosticsText !== "string") {
		throw bundleError("invalid-input", "diagnosticsText is required");
	}
	if (!source.manifest || typeof source.manifest !== "object" || Array.isArray(source.manifest)) {
		throw bundleError("invalid-input", "manifest must be an object");
	}
	const exportedAt = source.exportedAt instanceof Date && !Number.isNaN(source.exportedAt.getTime()) ? source.exportedAt : new Date();

	// Logs are named first: the manifest lists every file, logs included.
	const used = new Set();
	const logPayloads = [];
	const logs = Array.isArray(source.logs) ? source.logs.slice(0, BUNDLE_MAX_LOGS) : [];
	for (const log of logs) {
		const name = uniqueLogName(safeLogName(log && log.name), used);
		const text = log && typeof log.text === "string" ? log.text : "";
		logPayloads.push({ name: "logs/" + name, data: redactText(tailOf(text, BUNDLE_LOG_BYTES)) });
	}

	const optional = [
		["self-check.json", source.selfCheck],
		["history.json", source.history],
		["prefs.json", source.prefs]
	];
	const files = ["diagnostics.txt", "manifest.json"];
	for (const pair of optional) {
		if (pair[1] && typeof pair[1] === "object") files.push(pair[0]);
	}
	for (const payload of logPayloads) files.push(payload.name);

	const manifest = Object.assign({}, source.manifest, { exportedAt: exportedAt.toISOString(), files: files });

	const payloads = [{ name: "diagnostics.txt", data: redactText(source.diagnosticsText) }];
	payloads.push({ name: "manifest.json", data: redactText(JSON.stringify(manifest, null, 2)) });
	for (const pair of optional) {
		if (pair[1] && typeof pair[1] === "object") {
			payloads.push({ name: pair[0], data: redactText(JSON.stringify(pair[1], null, 2)) });
		}
	}
	for (const payload of logPayloads) payloads.push(payload);

	// Bytes are counted from the text actually written, after redaction and
	// truncation, so they match the uncompressed size in the archive.
	const entries = payloads.map(function (payload) {
		return { name: payload.name, bytes: Buffer.byteLength(payload.data, "utf8") };
	});
	const buffer = buildZip(
		payloads.map(function (payload) {
			return { name: payload.name, data: payload.data, date: exportedAt };
		}),
		{ date: exportedAt }
	);

	return { buffer: buffer, filename: bundleFilename(exportedAt), entries: entries, totalBytes: buffer.length };
}
