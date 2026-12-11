/**
 * The standalone "restart in progress" page.
 *
 * The harness takes roughly a minute to load its plugin tree and print the
 * fresh token URL. Rather than leave the user on a dead tab for that minute,
 * the relaunch helper serves this page on a loopback port and opens it right
 * away. The page polls the helper and navigates itself to the token URL as
 * soon as the new process is ready.
 *
 * The page is intentionally dependency-free: it ships inside the helper's own
 * process, has no build step, and never talks to anything except its parent.
 */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

/** The page shown while a restart is in flight. Static, so it is built once. */
let cachedProgressPage = null;
export function renderProgressPage() {
	if (cachedProgressPage === null) cachedProgressPage = buildProgressPage();
	return cachedProgressPage;
}

function buildProgressPage() {
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>正在重启 DeepSeek Harness</title>
<style>
:root{--bg:#eef3ff;--card:#ffffff;--fg:#1b2333;--muted:#667085;--line:#e4e9f2;--accent:#4d6bfe;--accent-soft:#e8edff;--ok:#0f9d58;--err:#d92d20}
@media (prefers-color-scheme:dark){:root{--bg:#101624;--card:#171e2e;--fg:#eef2ff;--muted:#98a2b3;--line:#2a3448;--accent:#7c93ff;--accent-soft:#202b47;--ok:#47c78a;--err:#ff7b72}}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:grid;place-items:center;padding:24px;background:radial-gradient(900px 500px at 20% 0%,#dbe6ff 0%,transparent 60%),radial-gradient(700px 420px at 100% 100%,#e4ddff 0%,transparent 55%),var(--bg);color:var(--fg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.card{width:min(440px,100%);background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px 28px 22px;box-shadow:0 24px 70px rgba(31,45,80,.14)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:22px}
.logo{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:linear-gradient(135deg,var(--accent),#8b5cf6);color:#fff;font-weight:700;font-size:13px;letter-spacing:.3px}
.brand-name{font-weight:600;font-size:13px;color:var(--muted)}
h1{margin:0 0 6px;font-size:22px;line-height:1.35;letter-spacing:-.3px}
.sub{margin:0 0 22px;color:var(--muted);font-size:13px}
.stage{display:flex;align-items:center;gap:10px;min-height:26px;margin-bottom:16px}
.dot{width:10px;height:10px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 5px var(--accent-soft);flex:none}
.stage-text{font-weight:600;font-size:15px}
.detail{margin:-6px 0 16px;color:var(--err);font-size:13px;word-break:break-word}
.track{height:8px;border-radius:999px;background:var(--accent-soft);overflow:hidden;position:relative}
.bar{position:absolute;inset:0;width:40%;border-radius:inherit;background:linear-gradient(90deg,transparent,var(--accent),transparent);animation:slide 1.4s ease-in-out infinite}
.track.done .bar{width:100%;animation:none;background:var(--ok)}
.meta{display:flex;justify-content:space-between;gap:12px;margin-top:12px;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.hint{margin:22px 0 0;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
.log{margin:10px 0 0;color:var(--muted);font-size:11px;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.failed .dot{background:var(--err);box-shadow:0 0 0 5px color-mix(in srgb,var(--err) 18%,transparent)}
.failed .bar{background:var(--err);width:100%;animation:none}
.link{display:none;margin-top:16px;color:var(--accent);font-weight:600;text-decoration:none}
.link.show{display:inline-block}
@keyframes slide{0%{transform:translateX(-110%)}100%{transform:translateX(310%)}}
</style>
</head>
<body>
<main class="card" id="card" aria-live="polite">
	<div class="brand"><div class="logo">DS</div><div class="brand-name">DeepSeek Harness</div></div>
	<h1 id="title">正在重启服务</h1>
	<p class="sub" id="sub">旧进程退出后会重新拉起服务，请保持此页面打开。</p>
	<div class="stage"><span class="dot"></span><span class="stage-text" id="stage">正在关闭旧服务…</span></div>
	<div class="detail" id="detail" hidden></div>
	<div class="track" id="track"><div class="bar"></div></div>
	<div class="meta"><span id="elapsed">已用时 0 秒</span><span id="status">启动中</span></div>
	<a class="link" id="link" href="#">页面没有自动跳转？点这里进入</a>
	<p class="hint">通常需要 30–60 秒。重启完成后本页会自动跳转到新的 DSH 页面。</p>
	<p class="log" id="log"></p>
</main>
<script>
(function () {
	var zh = /^zh/i.test(navigator.language || navigator.userLanguage || "");
	var copy = {
		zh: {
			title: "正在重启服务",
			sub: "旧进程退出后会重新拉起服务，请保持此页面打开。",
			stages: { stopping: "正在关闭旧服务…", updating: "正在安装更新…", starting: "正在启动 DeepSeek Harness…", "rolling-back": "更新没有起来，正在回滚…", ready: "已经就绪，正在跳转…", failed: "重启失败", offline: "与重启服务的连接中断" },
			elapsed: "已用时 {n} 秒",
			starting: "启动中",
			ready: "即将跳转",
			failed: "需要检查日志",
			link: "页面没有自动跳转？点这里进入",
			log: "助手日志：{path}"
		},
		en: {
			title: "Restarting the service",
			sub: "The old process exits, then the service is started again. Keep this tab open.",
			stages: { stopping: "Stopping the old service…", updating: "Installing the update…", starting: "Starting DeepSeek Harness…", "rolling-back": "The update did not start — rolling back…", ready: "Ready — redirecting…", failed: "Restart failed", offline: "Lost contact with the restart helper" },
			elapsed: "{n}s elapsed",
			starting: "Starting",
			ready: "Redirecting",
			failed: "Check the log",
			link: "No automatic redirect? Open the page here",
			log: "Helper log: {path}"
		}
	};
	var t = zh ? copy.zh : copy.en;
	document.documentElement.lang = zh ? "zh-CN" : "en";
	document.title = t.title;
	var card = document.getElementById("card");
	var title = document.getElementById("title");
	var sub = document.getElementById("sub");
	var stage = document.getElementById("stage");
	var detail = document.getElementById("detail");
	var track = document.getElementById("track");
	var elapsed = document.getElementById("elapsed");
	var status = document.getElementById("status");
	var link = document.getElementById("link");
	var log = document.getElementById("log");
	var redirected = false;
	title.textContent = t.title;
	sub.textContent = t.sub;
	link.textContent = t.link;
	function render(state) {
		var label = t.stages[state.stage] || t.stages.stopping;
		stage.textContent = label;
		status.textContent = state.stage === "ready" ? t.ready : state.stage === "failed" ? t.failed : t.starting;
		elapsed.textContent = t.elapsed.replace("{n}", String(Math.max(0, Math.round((state.elapsedMs || 0) / 1000))));
		if (state.log) log.textContent = t.log.replace("{path}", state.log);
		if (state.stage === "failed") {
			card.className = "card failed";
			detail.hidden = false;
			detail.textContent = state.detail || "";
			track.className = "track done";
		} else if (state.stage === "ready") {
			card.className = "card";
			detail.hidden = true;
			track.className = "track done";
			if (state.readyUrl) {
				link.href = state.readyUrl;
				link.className = "link show";
				if (!redirected) {
					redirected = true;
					setTimeout(function () { location.replace(state.readyUrl); }, 250);
				}
			}
		} else {
			card.className = "card";
			detail.hidden = true;
		}
	}
	function poll() {
		fetch("state", { cache: "no-store" }).then(function (response) {
			if (!response.ok) throw new Error("HTTP " + response.status);
			return response.json();
		}).then(function (state) {
			render(state);
			if (!(state.stage === "ready" && state.readyUrl)) setTimeout(poll, 400);
		}).catch(function () {
			stage.textContent = t.stages.offline;
			status.textContent = t.starting;
			setTimeout(poll, 1200);
		});
	}
	poll();
})();
</script>
</body>
</html>`;
}

/**
 * Serve the progress page on an ephemeral loopback port.
 *
 * The random path segment is not an authorization boundary; it simply keeps
 * unrelated local pages from stumbling onto the endpoint. The server never
 * leaves 127.0.0.1 and is closed by the helper when the restart is over.
 */
export function startProgressServer(options) {
	const logPath = options && typeof options.logPath === "string" ? options.logPath : "";
	const secret = randomBytes(16).toString("hex");
	const base = "/" + secret + "/";
	const startedAt = Date.now();
	const state = { stage: "stopping", detail: "", readyUrl: null };
	let clients = 0;
	let resolveFirstClient = null;
	const firstClient = new Promise(function (resolve) {
		resolveFirstClient = resolve;
	});
	const server = createServer(function (request, response) {
		// A client that hangs up mid-response emits an error on the request; with no
		// listener that becomes an uncaught exception and kills the helper in the
		// middle of a restart, so the page would take the whole restart down with it.
		request.on("error", function () { /* the client went away */ });
		if (request.method !== "GET" && request.method !== "HEAD") {
			response.writeHead(405, { "content-type": "text/plain; charset=utf-8", "allow": "GET, HEAD" });
			response.end("method not allowed");
			return;
		}
		let pathname;
		try {
			pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
		} catch {
			pathname = "/";
		}
		if (pathname === base) {
			clients += 1;
			if (typeof resolveFirstClient === "function") {
				resolveFirstClient();
				resolveFirstClient = null;
			}
			response.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"x-content-type-options": "nosniff"
			});
			response.end(renderProgressPage());
			return;
		}
		if (pathname === base + "state") {
			response.writeHead(200, {
				"content-type": "application/json; charset=utf-8",
				"cache-control": "no-store",
				"x-content-type-options": "nosniff"
			});
			response.end(JSON.stringify({
				stage: state.stage,
				detail: state.detail,
				readyUrl: state.readyUrl,
				elapsedMs: Date.now() - startedAt,
				log: logPath
			}));
			return;
		}
		response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
		response.end("not found");
	});
	// A malformed request line makes Node hand the error to the server instead of a
	// request; destroying the socket answers it without crashing the helper.
	server.on("clientError", function (error, socket) {
		if (socket && !socket.destroyed) socket.destroy();
	});
	return new Promise(function (resolve, reject) {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", function () {
			server.removeListener("error", reject);
			// A late socket/server error must not crash the helper mid-restart; the
			// page is best effort and the restart itself does not depend on it.
			server.on("error", function () { /* best effort */ });
			const address = server.address();
			const port = address && typeof address === "object" ? address.port : 0;
			resolve({
				url: "http://127.0.0.1:" + port + base,
				port: port,
				firstClient: firstClient,
				clientCount: function () { return clients; },
				setStage: function (stage, detail) {
					state.stage = stage;
					state.detail = typeof detail === "string" ? detail : "";
				},
				setReady: function (url) {
					state.stage = "ready";
					state.detail = "";
					state.readyUrl = url;
				},
				setFailed: function (detail) {
					state.stage = "failed";
					state.detail = typeof detail === "string" ? detail : "";
				},
				close: function () {
					try {
						if (typeof server.closeAllConnections === "function") server.closeAllConnections();
					} catch {
						/* best effort */
					}
					try {
						server.close();
					} catch {
						/* already closed */
					}
				}
			});
		});
	});
}
