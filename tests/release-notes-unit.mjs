/** Unit tests for the harness release notes reader. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
	harnessReleaseNotes,
	parseBlocks,
	parseRelease,
	resetReleaseNotesCache,
	splitLanguages
} from "../lib/release-notes.js";

const here = dirname(fileURLToPath(import.meta.url));
const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

const BODY = [
	"[中文](#cn-v0.3.0-rc.2) | [English](#en-v0.3.0-rc.2)",
	"",
	'<h3 id="cn-v0.3.0-rc.2">新增功能</h3>',
	"",
	"- 支持 **批量** 安装",
	"- 修复 `dsh plugin` 的报错",
	"  续行应当并进上一条",
	"",
	"#### 细节",
	"",
	"详见 [文档](https://example.test/doc)。",
	"",
	'<h3 id="en-v0.3.0-rc.2">New</h3>',
	"",
	"- added A",
	"",
	"Full Changelog: https://github.com/deepseek-ai/deepseek-harness/compare/a...b"
].join("\n");

function raw(version, body, extra) {
	return Object.assign({
		tag_name: "dsh-v" + version,
		name: "dsh " + version,
		body,
		published_at: "2026-12-01T00:00:00Z",
		prerelease: version.indexOf("-") !== -1,
		html_url: "https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v" + version
	}, extra || {});
}

// --- blocks ------------------------------------------------------------------
const blocks = parseBlocks("## 新增功能\n\n- 一\n- 二\n\n### 修复\n\n普通段落");
check("markdown headings become blocks", blocks.filter((block) => block.kind === "heading").map((block) => block.text).join(",") === "新增功能,修复", blocks);
check("bullets become items", blocks.filter((block) => block.kind === "item").length === 2, blocks);
check("plain prose stays text", blocks.some((block) => block.kind === "text" && block.text === "普通段落"), blocks);

const html = parseBlocks('<h2 id="cn-x">标题</h2>\n<h5 id="cn-y">小标题</h5>\n<li>条目</li>');
check("html headings are read", html[0].kind === "heading" && html[0].text === "标题", html);
check("deep html headings are subheadings", html[1].kind === "subheading" && html[1].text === "小标题", html);
check("html list items are read", html[2].kind === "item" && html[2].text === "条目", html);

const inline = parseBlocks("- 见 [文档](https://example.test/doc) &amp; 说明");
check("a link keeps its label and address", inline[0].text === "见 文档 (https://example.test/doc) & 说明", inline);
const bare = parseBlocks("- [https://example.test/x](https://example.test/x)");
check("a bare link is not repeated", bare[0].text === "https://example.test/x", bare);

const joined = parseBlocks("- 第一条\n  接着写");
check("an indented continuation joins its item", joined.length === 1 && joined[0].text === "第一条 接着写", joined);

const code = parseBlocks("说明\n\n```\nnpm i x\n```\n\n结尾");
check("a fenced block is one code block", code.filter((block) => block.kind === "code").length === 1 && code[1].text === "npm i x", code);

const noisy = parseBlocks("[中文](#cn-x) | [English](#en-x)\n\n- 一条\n\nFull Changelog: https://github.com/x/compare/a...b");
check("the language nav line is dropped", noisy.length === 1 && noisy[0].text === "一条", noisy);

const long = parseBlocks("- " + "字".repeat(2000));
check("a huge item is clamped", long[0].text.length === 1200 && long[0].text.slice(-1) === "…", long[0].text.length);

const many = parseBlocks(Array.from({ length: 700 }, (_, index) => "- 第" + String(index) + "条").join("\n"));
check("a huge release is capped", many.length === 600 && many.truncated === true, many.length);

// --- languages ---------------------------------------------------------------
const halves = splitLanguages(BODY);
check("the english half starts at its own heading", halves.en.indexOf('<h3 id="en-') === 0, halves.en.slice(0, 40));
check("the chinese half keeps the chinese part", halves.zh.indexOf("新增功能") !== -1 && halves.zh.indexOf("added A") === -1, halves.zh.slice(0, 60));
const englishHeading = splitLanguages("## 中文\n\n正文\n\n## English\n\n- added");
check("a plain english heading also splits", englishHeading.en.indexOf("English") !== -1 && englishHeading.zh.indexOf("正文") !== -1, englishHeading);
const mono = splitLanguages("## 只有中文\n\n- 一条");
check("a single language body has no english half", mono.en === "" && mono.zh.indexOf("只有中文") !== -1, mono);

// --- one release -------------------------------------------------------------
const release = parseRelease(raw("0.3.0-rc.2", BODY));
check("the version comes from the tag", release.version === "0.3.0-rc.2" && release.tag === "dsh-v0.3.0-rc.2", release.tag);
check("a default name is filled in", release.name === "dsh 0.3.0-rc.2", release.name);
check("prereleases are marked", release.prerelease === true, release.prerelease);
check("both halves are parsed", release.zh.length >= 4 && release.en.length >= 1, { zh: release.zh.length, en: release.en.length });
check("the compare link is captured", release.compareUrl === "https://github.com/deepseek-ai/deepseek-harness/compare/a...b", release.compareUrl);
check("nothing is truncated", release.truncated === false, release.truncated);
check("a release without a body still parses", parseRelease(raw("0.2.0", "")).zh.length === 0, parseRelease(raw("0.2.0", "")));
check("a foreign tag is not a harness release", parseRelease({ tag_name: "v1.2.3", body: "" }) === null, parseRelease({ tag_name: "v1.2.3", body: "" }));
check("a release without a tag is skipped", parseRelease({ body: "x" }) === null, parseRelease({ body: "x" }));
const custom = parseRelease(raw("0.2.2-rc.5", "", { name: "Release 0.2.2", html_url: "" }));
check("a custom title is kept", custom.name === "Release 0.2.2", custom.name);
check("a missing url falls back to the tag page", custom.url === "https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.5", custom.url);

// --- the reader --------------------------------------------------------------
const calls = [];
function fetcher(list) {
	return async function (url) {
		calls.push(url);
		return list;
	};
}

resetReleaseNotesCache();
const first = await harnessReleaseNotes({ version: "0.2.2-rc.5", limit: 5 }, {
	fetchJson: fetcher([raw("0.2.2-rc.5", BODY), raw("0.3.0-rc.2", BODY)])
});
check("releases come back newest first", first.ok === true && first.notes.releases[0].version === "0.3.0-rc.2" && first.notes.releases[1].version === "0.2.2-rc.5", first.ok ? first.notes.releases.map((item) => item.version) : first);
check("newer is judged against the running dsh", first.notes.releases[0].newer === true && first.notes.releases[1].newer === false, first.notes.releases.map((item) => item.newer));
check("the first read is not cached", first.notes.cached === false && first.notes.source === "github", first.notes.source);
check("the request asks github for the limit", calls[0].indexOf("per_page=5") !== -1, calls[0]);

const second = await harnessReleaseNotes({ version: "0.2.2-rc.5", limit: 5 }, { fetchJson: fetcher([]) });
check("a repeat read is served from the cache", second.ok === true && second.notes.cached === true && calls.length === 1, { cached: second.notes.cached, calls: calls.length });

const refreshed = await harnessReleaseNotes({ version: "0.2.2-rc.5", limit: 5, refresh: true }, {
	fetchJson: fetcher([raw("0.3.0-rc.2", BODY)])
});
check("refresh bypasses the cache", refreshed.ok === true && refreshed.notes.cached === false && calls.length === 2 && refreshed.notes.releases.length === 1, { calls: calls.length });

resetReleaseNotesCache();
await harnessReleaseNotes({ limit: 999 }, { fetchJson: fetcher([raw("0.3.0-rc.2", BODY)]) });
check("the limit is clamped from above", calls[calls.length - 1].indexOf("per_page=30") !== -1, calls[calls.length - 1]);
resetReleaseNotesCache();
await harnessReleaseNotes({ limit: 0 }, { fetchJson: fetcher([raw("0.3.0-rc.2", BODY)]) });
check("the limit is clamped from below", calls[calls.length - 1].indexOf("per_page=1") !== -1, calls[calls.length - 1]);

resetReleaseNotesCache();
const unknownHost = await harnessReleaseNotes({ limit: 3 }, { fetchJson: fetcher([raw("0.3.0-rc.2", BODY)]) });
check("an unknown host leaves newer empty", unknownHost.ok === true && unknownHost.notes.releases[0].newer === null, unknownHost.ok ? unknownHost.notes.releases[0].newer : unknownHost);

resetReleaseNotesCache();
let childCalls = 0;
const limited = await harnessReleaseNotes({ limit: 3 }, {
	fetchJson: async () => {
		const error = new Error("github answered 403");
		error.code = "rate-limited";
		throw error;
	},
	childFetch: async () => {
		childCalls += 1;
		return { ok: true, value: [raw("0.3.0-rc.2", BODY)] };
	}
});
check("a rate limit is reported as such", limited.ok === false && limited.error.code === "rate-limited", limited);
check("a rate limit does not retry through a child", childCalls === 0, childCalls);

resetReleaseNotesCache();
const viaChild = await harnessReleaseNotes({ limit: 3 }, {
	fetchJson: async () => {
		throw new Error("blocked by the host");
	},
	childFetch: async () => ({ ok: true, value: [raw("0.3.0-rc.2", BODY)] })
});
check("a blocked fetch falls back to a child process", viaChild.ok === true && viaChild.notes.releases.length === 1, viaChild.ok ? viaChild.notes.releases.length : viaChild);

resetReleaseNotesCache();
const down = await harnessReleaseNotes({ limit: 3 }, {
	fetchJson: async () => {
		throw new Error("blocked by the host");
	},
	childFetch: async () => ({ ok: false, error: { code: "notes-unavailable", message: "the child fetch timed out" } })
});
check("a total failure is reported", down.ok === false && down.error.code === "notes-unavailable", down);

resetReleaseNotesCache();
const foreign = await harnessReleaseNotes({ limit: 3 }, { fetchJson: fetcher([{ tag_name: "v9.9.9", body: "" }]) });
check("a list without harness releases is reported", foreign.ok === false && foreign.error.code === "no-releases", foreign);

// --- wiring ------------------------------------------------------------------
const index = readFileSync(join(here, "..", "lib", "index.js"), "utf8");
const client = readFileSync(join(here, "..", "lib", "client.js"), "utf8");
check("the host serves the endpoint", index.indexOf('case "harness-notes":') !== -1 && index.indexOf("harnessReleaseNotes") !== -1, "index.js");
check("the panel asks for the notes", client.indexOf('"harness-notes"') !== -1 && client.indexOf("function HarnessNotesView") !== -1, "client.js");
check("the panel has a notes entry", client.indexOf('t("notes.open")') !== -1, "client.js");

if (failures.length > 0) {
	for (const failure of failures) console.error("FAIL " + failure);
	process.exit(1);
}
console.log("release notes unit: OK (" + String(6) + " groups)");
