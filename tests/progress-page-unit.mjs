/** Unit tests for the standalone restart progress page and its tiny server. */
import { startProgressServer } from "../lib/progress-page.mjs";

const failures = [];
function check(label, condition, detail) {
	if (!condition) failures.push(label + (detail === undefined ? "" : " -> " + JSON.stringify(detail)));
}

function timeout(ms) {
	return new Promise((resolve) => setTimeout(() => resolve(false), ms));
}

const page = await startProgressServer({ logPath: "C:/Users/test/AppData/Local/dsh-service-panel/restart.log" });
try {
	check("the page listens on loopback", /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/$/.test(page.url), page.url);
	check("nobody has loaded the page yet", page.clientCount() === 0, page.clientCount());

	const first = await Promise.race([page.firstClient.then(() => true), timeout(1000)]);
	check("the first-client promise waits for a visitor", first === false);

	const response = await fetch(page.url);
	const html = await response.text();
	check("the progress page answers 200", response.status === 200, response.status);
	check("the progress page is HTML", (response.headers.get("content-type") || "").includes("text/html"), response.headers.get("content-type"));
	check("the page shows the restart title", html.includes("正在重启服务"), html.slice(0, 160));
	check("the page polls its own state", html.includes('fetch("state"'), html.slice(-400));
	check("the page renders the helper log path from state", html.includes("t.log.replace"));
	check("the page localises the document language", html.includes("document.documentElement.lang"), html.slice(-400));
	check("loading the page counts a client", page.clientCount() === 1, page.clientCount());
	check("the first-client promise resolves", await Promise.race([page.firstClient.then(() => true), timeout(1000)]) === true);

	const stateUrl = page.url + "state";
	let stateResponse = await fetch(stateUrl);
	let state = await stateResponse.json();
	check("state starts as stopping", state.stage === "stopping", state);
	check("state has no ready URL yet", state.readyUrl === null, state);
	check("state carries the log path", state.log === "C:/Users/test/AppData/Local/dsh-service-panel/restart.log", state.log);
	check("state reports elapsed milliseconds", typeof state.elapsedMs === "number" && state.elapsedMs >= 0, state.elapsedMs);

	page.setStage("starting");
	state = await (await fetch(stateUrl)).json();
	check("setStage changes the stage", state.stage === "starting", state);
	check("setStage without detail clears it", state.detail === "", state.detail);

	page.setReady("http://127.0.0.1:18082/?token=abc");
	state = await (await fetch(stateUrl)).json();
	check("setReady marks the page ready", state.stage === "ready", state);
	check("setReady exposes the token URL", state.readyUrl === "http://127.0.0.1:18082/?token=abc", state.readyUrl);

	page.setFailed("stop-failed: stuck");
	state = await (await fetch(stateUrl)).json();
	check("setFailed marks the page failed", state.stage === "failed", state);
	check("setFailed keeps the detail", state.detail === "stop-failed: stuck", state.detail);

	const missing = await fetch(new URL("nope", page.url));
	check("unknown paths are 404", missing.status === 404, missing.status);
} finally {
	page.close();
}

let closed = false;
try {
	await fetch(page.url, { signal: AbortSignal.timeout(500) });
} catch {
	closed = true;
}
check("closing the page shuts the server down", closed);

if (failures.length > 0) {
	console.error("FAIL\n" + failures.map((line) => " - " + line).join("\n"));
	process.exit(1);
}
console.log("progress page unit: OK");
