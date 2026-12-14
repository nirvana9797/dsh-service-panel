/**
 * Harness release notes: what changed in each published DSH version.
 *
 * The harness publishes one GitHub release per version, tagged dsh-v<version>,
 * with a bilingual body: a 中文 half and an English half, separated by an
 * <h3 id="en-..."> anchor. The panel ships no markdown renderer and takes no
 * new dependencies, so this module turns each half into flat blocks
 * ({kind, text}) that the client draws as headings, paragraphs, lists and code.
 *
 * Reading is read-only and cached for ten minutes: GitHub answers 60 anonymous
 * requests per hour per address, so one cached request per view is the budget.
 */

import { spawn, spawnSync } from "node:child_process";
import { compareVersions } from "./version.js";

const REPO = "deepseek-ai/deepseek-harness";
const API = "https://api.github.com/repos/" + REPO + "/releases";
const CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;
const MAX_RELEASES = 30;
const DEFAULT_LIMIT = 12;
const MAX_BLOCKS = 600;
const MAX_TEXT = 1200;
const MAX_CHILD_BYTES = 4 * 1024 * 1024;

/** dsh-v0.3.0-rc.2 and friends; anything else is not a harness release. */
const VERSION_TAG = /^dsh-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
/** The "[中文](#cn-x) | [English](#en-x)" navigation line at the top of a body. */
const NAV_LINE = /^\s*\[[^\]]+\]\(#(?:cn|en)-[^)]+\)\s*\|\s*\[[^\]]+\]\(#(?:cn|en)-[^)]+\)\s*$/;
const HTML_HEADING = /^\s*<h([1-6])[^>]*>([\s\S]*?)<\/h\1>\s*$/i;
const HTML_HEADING_OPEN = /^\s*<h([1-6])[^>]*>([\s\S]*)$/i;
const MD_HEADING = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/;
const HTML_ITEM = /^\s*<li[^>]*>([\s\S]*?)(?:<\/li>)?\s*$/i;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;
const COMPARE_LINE = /^\s*Full Changelog:\s*(\S+)\s*$/i;
const EN_MARKER = /<h[1-6][^>]*\bid=["']en-/i;
const EN_HEADING = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:<h[1-6][^>]*>[ \t]*)?English[ \t]*(?:<\/h[1-6]>)?[ \t]*(?:\n|$)/i;

/** Runs in a child process so a fetch blocked inside the host still works. */
const CHILD_SCRIPT = [
	"const url = process.argv[1];",
	"const response = await fetch(url, { headers: { accept: \"application/vnd.github+json\", \"user-agent\": \"dsh-service-panel\" } });",
	"if (!response.ok) process.exit(3);",
	"process.stdout.write(await response.text());"
].join("\n");

/** { at, limit, notes } for the last successful read. */
let cache = null;

function errorResult(code, message, details) {
	return { ok: false, error: { code, message, details: details === undefined ? {} : details } };
}

function taggedError(message, code) {
	const error = new Error(message);
	error.code = code;
	return error;
}

function decodeEntities(text) {
	return String(text)
		.replace(/&nbsp;/gi, " ")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, "\"")
		.replace(/&#0*39;|&apos;/gi, "'")
		.replace(/&#(\d+);/g, function (whole, code) {
			const value = Number(code);
			return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : whole;
		})
		.replace(/&amp;/gi, "&");
}

/** One line of markdown/HTML reduced to readable text. */
function cleanInline(text) {
	if (text === undefined || text === null) return "";
	let out = String(text);
	out = out.replace(/<br\s*\/?>/gi, " ");
	out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
	out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (whole, label, url) {
		const title = String(label).trim();
		return title === "" || title === url ? url : title + " (" + url + ")";
	});
	out = out.replace(/<[^>]*>/g, " ");
	out = decodeEntities(out);
	out = out.replace(/`{1,3}([^`]*)`{1,3}/g, "$1");
	out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
	out = out.replace(/__([^_]+)__/g, "$1");
	out = out.replace(/(^|\s)\*([^*\s][^*]*)\*/g, "$1$2");
	out = out.replace(/\s+/g, " ");
	return out.trim();
}

function trimBlock(text) {
	return String(text)
		.replace(/[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/**
 * Turn one language half of a release body into flat blocks.
 * @param {string} text
 * @returns {{kind: "heading"|"subheading"|"item"|"text"|"code", text: string}[]}
 */
export function parseBlocks(text) {
	const blocks = [];
	if (typeof text !== "string" || text.trim() === "") return blocks;
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	let fence = false;
	let code = [];
	let last = null;
	let full = false;
	for (let index = 0; index < lines.length; index += 1) {
		const raw = lines[index];
		const line = raw.replace(/[ \t]+$/, "");
		if (/^\s*```/.test(line)) {
			if (fence) {
				if (code.length > 0) blocks.push({ kind: "code", text: trimBlock(code.join("\n")) });
				code = [];
				fence = false;
			} else {
				fence = true;
			}
			last = null;
			continue;
		}
		if (fence) {
			code.push(raw);
			continue;
		}
		if (line.trim() === "") {
			last = null;
			continue;
		}
		if (NAV_LINE.test(line)) continue;
		if (COMPARE_LINE.test(line)) continue;
		if (blocks.length >= MAX_BLOCKS) {
			full = true;
			break;
		}
		const html = HTML_HEADING.exec(line) || HTML_HEADING_OPEN.exec(line);
		if (html) {
			const heading = cleanInline(html[2]);
			if (heading !== "") blocks.push({ kind: Number(html[1]) <= 3 ? "heading" : "subheading", text: heading });
			last = null;
			continue;
		}
		const markdown = MD_HEADING.exec(line);
		if (markdown) {
			const heading = cleanInline(markdown[2]);
			if (heading !== "") blocks.push({ kind: markdown[1].length <= 3 ? "heading" : "subheading", text: heading });
			last = null;
			continue;
		}
		const htmlItem = HTML_ITEM.exec(line);
		if (htmlItem) {
			const item = cleanInline(htmlItem[1]);
			if (item !== "") {
				blocks.push({ kind: "item", text: item });
				last = blocks[blocks.length - 1];
			}
			continue;
		}
		const bullet = BULLET.exec(line);
		if (bullet) {
			const item = cleanInline(bullet[1]);
			if (item !== "") {
				blocks.push({ kind: "item", text: item });
				last = blocks[blocks.length - 1];
			}
			continue;
		}
		if (last !== null && last.kind === "item" && /^\s+\S/.test(raw)) {
			last.text = trimBlock(last.text + " " + cleanInline(line));
			continue;
		}
		blocks.push({ kind: "text", text: cleanInline(line) });
		last = blocks[blocks.length - 1];
	}
	if (code.length > 0) blocks.push({ kind: "code", text: trimBlock(code.join("\n")) });
	const kept = [];
	for (const block of blocks) {
		if (block.text === "") continue;
		kept.push({ kind: block.kind, text: block.text.length > MAX_TEXT ? block.text.slice(0, MAX_TEXT - 1) + "…" : block.text });
	}
	if (full) kept.truncated = true;
	return kept;
}

/**
 * Split a bilingual body into its 中文 and English halves.
 * @param {string} body
 * @returns {{zh: string, en: string}}
 */
export function splitLanguages(body) {
	const text = String(body === undefined || body === null ? "" : body).replace(/\r\n?/g, "\n");
	const marker = EN_MARKER.exec(text);
	if (marker !== null && typeof marker.index === "number") {
		return { zh: text.slice(0, marker.index), en: text.slice(marker.index) };
	}
	const heading = EN_HEADING.exec(text);
	if (heading !== null && typeof heading.index === "number") {
		return { zh: text.slice(0, heading.index), en: text.slice(heading.index) };
	}
	return { zh: text, en: "" };
}

/**
 * One API release object to what the panel draws, or null when the tag is not a
 * harness version.
 * @param {object} raw
 */
export function parseRelease(raw) {
	if (!raw || typeof raw !== "object") return null;
	const tag = typeof raw.tag_name === "string" ? raw.tag_name.trim() : "";
	const matched = VERSION_TAG.exec(tag);
	if (matched === null) return null;
	const body = typeof raw.body === "string" ? raw.body : "";
	const halves = splitLanguages(body);
	const compare = /Full Changelog:\s*(\S+)/i.exec(body.replace(/\r\n?/g, "\n"));
	const zh = parseBlocks(halves.zh);
	const en = parseBlocks(halves.en);
	const name = typeof raw.name === "string" ? raw.name.trim() : "";
	return {
		version: matched[1],
		tag,
		name: name === "" || name === tag ? "dsh " + matched[1] : name,
		publishedAt: typeof raw.published_at === "string" ? raw.published_at : null,
		prerelease: raw.prerelease === true,
		url: typeof raw.html_url === "string" && raw.html_url !== ""
			? raw.html_url
			: "https://github.com/" + REPO + "/releases/tag/" + tag,
		compareUrl: compare === null ? null : compare[1],
		zh,
		en,
		truncated: zh.truncated === true || en.truncated === true
	};
}

function clampLimit(value) {
	const number = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(number)) return DEFAULT_LIMIT;
	return Math.max(1, Math.min(MAX_RELEASES, Math.floor(number)));
}

function apiUrl(limit) {
	return API + "?per_page=" + String(limit);
}

function killTree(child) {
	if (!child || typeof child.pid !== "number") return;
	try {
		if (process.platform === "win32") {
			spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
		} else {
			child.kill("SIGTERM");
		}
	} catch {
		// the timeout path must never throw over a failed cleanup
	}
}

async function fetchJsonInProcess(url, options) {
	if (typeof options.fetchJson === "function") return await options.fetchJson(url);
	if (typeof globalThis.fetch !== "function") throw taggedError("fetch is not available in this process", "fetch-unavailable");
	const controller = typeof AbortController === "function" ? new AbortController() : null;
	const timer = controller === null ? null : setTimeout(function () {
		controller.abort();
	}, FETCH_TIMEOUT_MS);
	try {
		const response = await globalThis.fetch(url, {
			headers: { accept: "application/vnd.github+json", "user-agent": "dsh-service-panel" },
			signal: controller === null ? undefined : controller.signal
		});
		if (!response || response.ok !== true) {
			const status = response && typeof response.status === "number" ? response.status : 0;
			throw taggedError("github answered " + String(status), status === 403 || status === 429 ? "rate-limited" : "notes-unavailable");
		}
		return await response.json();
	} finally {
		if (timer !== null) clearTimeout(timer);
	}
}

function fetchJsonViaChild(url, options) {
	if (typeof options.childFetch === "function") return Promise.resolve(options.childFetch(url));
	return new Promise(function (resolve) {
		let child = null;
		try {
			child = spawn(process.execPath, ["--input-type=module", "-e", CHILD_SCRIPT, url], {
				windowsHide: true,
				env: process.env
			});
		} catch (error) {
			resolve({ ok: false, error: taggedError(error && error.message ? error.message : "the child fetch did not start", "notes-unavailable") });
			return;
		}
		let out = "";
		let size = 0;
		let settled = false;
		const finish = function (result) {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(function () {
			killTree(child);
			finish({ ok: false, error: taggedError("the child fetch timed out", "notes-unavailable") });
		}, FETCH_TIMEOUT_MS * 2);
		child.stdout.on("data", function (chunk) {
			if (settled) return;
			size += chunk.length;
			if (size > MAX_CHILD_BYTES) {
				killTree(child);
				finish({ ok: false, error: taggedError("the release list is too large", "notes-unavailable") });
				return;
			}
			out += chunk.toString("utf8");
		});
		child.on("error", function (error) {
			finish({ ok: false, error: taggedError(error && error.message ? error.message : "the child fetch failed", "notes-unavailable") });
		});
		child.on("close", function (code) {
			if (code !== 0) {
				finish({ ok: false, error: taggedError("the child fetch exited with " + String(code), "notes-unavailable") });
				return;
			}
			try {
				finish({ ok: true, value: JSON.parse(out) });
			} catch {
				finish({ ok: false, error: taggedError("the child fetch printed something that is not JSON", "notes-unavailable") });
			}
		});
	});
}

function failureResult(failure) {
	const code = failure && typeof failure.code === "string" && failure.code !== "" ? failure.code : "notes-unavailable";
	const message = failure && failure.message ? String(failure.message) : "the release notes could not be read";
	return errorResult(code, message);
}

function annotate(releases, hostVersion) {
	const known = typeof hostVersion === "string" && hostVersion !== "";
	for (const release of releases) {
		if (!known) {
			release.newer = null;
			continue;
		}
		const diff = compareVersions(release.version, hostVersion);
		release.newer = Number.isFinite(diff) ? diff > 0 : null;
	}
}

/** Drop the cache so the next read hits the network again. */
export function resetReleaseNotesCache() {
	cache = null;
}

/**
 * Read the harness release notes, newest first.
 * @param {{refresh?: boolean, limit?: number, version?: string}} [payload]
 * @param {{fetchJson?: Function, childFetch?: Function}} [options]
 */
export async function harnessReleaseNotes(payload, options) {
	const settings = options || {};
	const input = payload || {};
	const limit = clampLimit(input.limit);
	const hostVersion = typeof input.version === "string" ? input.version.trim() : "";
	if (input.refresh !== true && cache !== null && Date.now() - cache.at < CACHE_TTL_MS && cache.limit >= limit) {
		const cached = Object.assign({}, cache.notes, { cached: true, releases: cache.notes.releases.slice(0, limit) });
		annotate(cached.releases, hostVersion);
		return { ok: true, notes: cached };
	}
	let value = null;
	let failure = null;
	try {
		value = await fetchJsonInProcess(apiUrl(limit), settings);
	} catch (error) {
		failure = error;
	}
	if (value === null && (failure === null || failure.code !== "rate-limited")) {
		const child = await fetchJsonViaChild(apiUrl(limit), settings);
		if (child.ok === true) {
			value = child.value;
			failure = null;
		} else {
			failure = child.error;
		}
	}
	if (!Array.isArray(value)) return failureResult(failure);
	const releases = [];
	for (const raw of value) {
		const release = parseRelease(raw);
		if (release !== null) releases.push(release);
	}
	if (releases.length === 0) return errorResult("no-releases", "github lists no dsh release");
	releases.sort(function (a, b) {
		const diff = compareVersions(b.version, a.version);
		return Number.isFinite(diff) ? diff : 0;
	});
	const notes = {
		source: "github",
		repo: REPO,
		fetchedAt: new Date().toISOString(),
		cached: false,
		releases: releases.slice(0, limit)
	};
	annotate(notes.releases, hostVersion);
	cache = { at: Date.now(), limit, notes };
	return { ok: true, notes };
}
