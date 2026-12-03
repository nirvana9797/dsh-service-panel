/**
 * dsh-service-panel - browser half.
 *
 * One compact icon in the bottom-right overlay layer: hover shows a tooltip,
 * a click opens the panel with live status, restart, stop, and a harness
 * update check. Every call is a same-origin POST to /dsh-service-panel, so
 * the browser session cookie authenticates it; no token handling happens here.
 *
 * Three behaviours are deliberate:
 *
 *   safety      a restart or stop is refused while the harness still has work
 *               in flight. The card shows what is running and offers an explicit
 *               "restart anyway" instead of asking the user to judge blind.
 *   restore     a restart reports the current path, query (token removed) and
 *               hash, so the relaunched tab lands on the same view.
 *   schedule    a stop can be deferred: after 30 seconds, or once the harness is
 *               idle, and either one can be cancelled again.
 *
 * The card collapses three ways: the minus button, a press anywhere outside
 * the card, and Escape. Labels follow the harness language (zh / en), read
 * from the locale runtime when reachable, else from the lang attribute the
 * locale plugin writes, else from navigator.language.
 */
window.__ModuleLoader__.load({
	id: "dsh-service-panel",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const react = require("react");
		const h = react.createElement;
		//#region styles
		const cssId = "dsh-service-panel/panel.css";
		const css = [
			".dsc-root{position:absolute;right:12px;bottom:12px;z-index:6;pointer-events:auto;box-sizing:border-box;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary,#1f2329);font-family:var(--dsw-font-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif)}",
			".dsc-entry{position:relative;display:flex;align-items:center;justify-content:flex-end}",
			".dsc-icon{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);color:var(--dsw-alias-label-secondary,#646a73);cursor:pointer;box-shadow:var(--dsw-shadow-lv2,0 2px 8px rgba(0,0,0,.08))}",
			".dsc-icon:hover{color:var(--dsw-alias-label-primary,#1f2329);border-color:var(--dsw-alias-border-l1,rgba(127,127,127,.45))}",
			".dsc-icon svg{width:15px;height:15px;display:block}",
			".dsc-badge{position:absolute;top:-1px;right:-1px;width:7px;height:7px;border-radius:50%;background:var(--dsw-success,#16a34a);box-shadow:0 0 0 1.5px var(--dsw-specific-menu,#ffffff)}",
			".dsc-badge[data-state='offline']{background:var(--dsw-alias-label-tertiary,#9aa0a6)}",
			".dsc-badge[data-state='pending']{background:var(--dsw-warning,#d97706)}",
			".dsc-badge[data-state='busy']{background:var(--dsw-warning,#d97706)}",
			".dsc-badge[data-state='update']{background:var(--dsw-accent-strong,#3b6ef0)}",
			".dsc-tip{position:absolute;right:0;bottom:calc(100% + 8px);max-width:280px;padding:6px 10px;border-radius:8px;background:var(--dsw-specific-tooltip,#1f2329);color:#ffffff;white-space:nowrap;opacity:0;transform:translateY(2px);transition:opacity .12s ease,transform .12s ease;pointer-events:none;box-shadow:var(--dsw-shadow-lv2,0 2px 8px rgba(0,0,0,.16))}",
			".dsc-entry:hover .dsc-tip{opacity:1;transform:translateY(0)}",
			".dsc-tip-line{display:block}",
			".dsc-tip-dim{opacity:.7}",
			".dsc-card{width:296px;padding:12px 14px 10px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.12))}",
			".dsc-head{display:flex;align-items:center;gap:6px;margin-bottom:8px}",
			".dsc-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-success,#16a34a);flex:none}",
			".dsc-dot[data-state='offline']{background:var(--dsw-alias-label-tertiary,#9aa0a6)}",
			".dsc-dot[data-state='pending']{background:var(--dsw-warning,#d97706)}",
			".dsc-dot[data-state='busy']{background:var(--dsw-warning,#d97706)}",
			".dsc-title{font-size:12px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-close{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,#9aa0a6);cursor:pointer;transition:background .15s ease,color .15s ease}",
			".dsc-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,#1f2329)}",
			".dsc-close:focus-visible{outline:2px solid var(--dsw-accent-strong,#3b6ef0);outline-offset:1px}",
			".dsc-close svg{width:12px;height:12px;display:block}",
			".dsc-row{display:flex;gap:8px;justify-content:space-between;padding:1px 0}",
			".dsc-label{color:var(--dsw-alias-label-secondary,#646a73);flex:none}",
			".dsc-value{color:inherit;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:188px}",
			".dsc-note{margin-top:8px;color:var(--dsw-alias-label-secondary,#646a73);word-break:break-word}",
			".dsc-warn{color:var(--dsw-warning,#d97706)}",
			".dsc-list{margin-top:4px;display:flex;flex-direction:column;gap:2px}",
			".dsc-item{display:flex;gap:6px;align-items:baseline;color:var(--dsw-alias-label-secondary,#646a73);overflow:hidden}",
			".dsc-item-kind{flex:none;font-size:11px;opacity:.75}",
			".dsc-item-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-actions{display:flex;gap:8px;margin-top:10px}",
			".dsc-btn{flex:1;height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-white,#ffffff);color:inherit;cursor:pointer;font-size:12px;font-weight:500;transition:transform .12s ease,box-shadow .15s ease,filter .15s ease,background .15s ease}",
			".dsc-btn:disabled{opacity:.55;cursor:not-allowed;transform:none;filter:none}",
			".dsc-btn:focus-visible{outline:2px solid var(--dsw-accent-strong,#3b6ef0);outline-offset:2px}",
			".dsc-btn-primary{border-color:transparent;background:linear-gradient(135deg,#5b8def 0%,#3b6ef0 100%);color:#ffffff;box-shadow:0 1px 2px rgba(59,110,240,.28),0 6px 14px -8px rgba(59,110,240,.75)}",
			".dsc-btn-primary:hover:not(:disabled){filter:brightness(1.06);transform:translateY(-1px);box-shadow:0 2px 4px rgba(59,110,240,.3),0 10px 18px -8px rgba(59,110,240,.8)}",
			".dsc-btn-primary:active:not(:disabled){transform:translateY(0);filter:brightness(.97)}",
			".dsc-btn-danger{border-color:transparent;background:linear-gradient(135deg,#fb8a7a 0%,#e5484d 100%);color:#ffffff;box-shadow:0 1px 2px rgba(229,72,77,.26),0 6px 14px -8px rgba(229,72,77,.7)}",
			".dsc-btn-danger:hover:not(:disabled){filter:brightness(1.06);transform:translateY(-1px);box-shadow:0 2px 4px rgba(229,72,77,.28),0 10px 18px -8px rgba(229,72,77,.75)}",
			".dsc-btn-danger:active:not(:disabled){transform:translateY(0);filter:brightness(.97)}",
			".dsc-btn-ghost{background:transparent;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,#1f2329)}"
		].join("");
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(cssId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-service-panel";
			tag.dataset.pluginCss = cssId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		//#endregion
		//#region i18n
		const DICT = {
			zh: {
				"panel.title": "DeepSeek Harness 服务",
				"panel.aria": "DeepSeek Harness 服务控制",
				"panel.collapse": "收起",
				"tip.running": "服务控制 · 运行中 · 端口 {port}",
				"tip.offline": "服务控制 · 未连接",
				"tip.update": "可更新到 {version} · 点击展开",
				"tip.busy": "{n} 个任务进行中 · 重启已受保护",
				"tip.expand": "点击展开：重启 / 关闭 / 检查更新",
				"row.status": "状态",
				"row.port": "端口",
				"row.pid": "PID",
				"row.uptime": "已运行",
				"row.version": "版本",
				"row.latest": "最新版本",
				"row.latest.available": "有新版本可用",
				"row.latest.current": "已是最新",
				"row.activity": "进行中",
				"row.lastRestart": "上次重启",
				"row.scheduled": "定时关闭",
				"state.running": "运行中",
				"state.offline": "未连接",
				"state.active": "{n} 个任务",
				"state.idle": "无任务",
				"action.restart": "重启服务",
				"action.stop": "关闭服务",
				"action.confirmRestart": "确认重启",
				"action.confirmStop": "确认关闭",
				"action.updateRestart": "更新并重启",
				"action.cancel": "取消",
				"action.check": "检查更新",
				"action.checking": "检查中…",
				"action.updateTo": "更新到 {version}",
				"action.forceRestart": "仍然重启",
				"action.forceStop": "仍然关闭",
				"action.delayStop": "30 秒后关闭",
				"action.waitIdle": "等空闲后关闭",
				"action.cancelScheduled": "取消定时关闭",
				"hint.restart": "重启后会自动打开带新 token 的页面，并回到当前页面位置",
				"hint.stop": "关闭后需要手动运行启动脚本",
				"hint.check": "查询 npm 上是否有更新的 harness 版本",
				"hint.update": "下载并安装 {version}，然后重启服务",
				"hint.force": "跳过安全检查，正在运行的任务会被中断",
				"hint.delayStop": "给后台任务留出 30 秒收尾时间",
				"hint.waitIdle": "任务全部结束后自动关闭，最多等待 5 分钟",
				"msg.found": "发现新版本 {from} → {to}",
				"msg.current": "已是最新版本（{version}）",
				"msg.checkFailed": "检查更新失败：{detail}",
				"msg.restarting": "正在请求重启…",
				"msg.stopping": "正在关闭服务…",
				"msg.restartStarted": "重启已开始：后台会重新拉起服务，并自动打开带新 token 的页面（本页可关闭）。",
				"msg.updateRestartStarted": "正在更新到 {version} 并重启：完成后会自动打开带新 token 的页面（本页可关闭）。",
				"msg.stopped": "服务已关闭，可以关闭此页面。",
				"msg.opFailed": "操作失败：{detail}",
				"msg.unknown": "未知错误",
				"msg.blocked": "有 {n} 个任务正在进行，已拒绝该操作",
				"msg.safetyNote": "有任务进行中，重启与关闭默认被拒绝",
				"msg.stopScheduled": "已安排在 {when} 关闭服务",
				"msg.stopWhenIdle": "任务全部结束后会自动关闭服务",
				"msg.stopCancelled": "已取消定时关闭",
				"msg.failureStreak": "连续 {n} 次重启失败",
				"item.agent": "会话 {id}",
				"item.job": "任务 {label}",
				"item.jobPlain": "后台任务 {id}",
				"outcome.relaunched": "已完成",
				"outcome.failed": "失败",
				"outcome.unknown": "未知",
				"outcome.stopped": "已关闭",
				"outcome.cancelled": "已取消",
				"outcome.pending": "进行中",
				"diag.updateFailed": "更新没有装上，可手动执行 npm install 后再重启",
				"diag.oldProcessStuck": "旧进程没有释放端口，请先结束占用端口的进程",
				"diag.launchPathChanged": "记录的 node 或入口路径已不存在，请重装 harness",
				"diag.workingDirectoryMissing": "记录的启动目录已不存在，请从有效目录启动",
				"diag.relaunchFailed": "重启助手没能拉起服务，请手动启动并查看日志",
				"diag.outcomeUnknown": "重启没有留下可用日志，请确认服务状态",
				"diag.restartFailed": "上次重启没有完成，请查看日志",
				"uptime.hm": "{h} 小时 {m} 分",
				"uptime.ms": "{m} 分 {s} 秒",
				"uptime.s": "{s} 秒"
			},
			en: {
				"panel.title": "DeepSeek Harness service",
				"panel.aria": "DeepSeek Harness service control",
				"panel.collapse": "Collapse",
				"tip.running": "Service control · Running · Port {port}",
				"tip.offline": "Service control · Not connected",
				"tip.update": "Update to {version} available · Click to expand",
				"tip.busy": "{n} task(s) running · restart is protected",
				"tip.expand": "Click to expand: restart / stop / check for updates",
				"row.status": "Status",
				"row.port": "Port",
				"row.pid": "PID",
				"row.uptime": "Uptime",
				"row.version": "Version",
				"row.latest": "Latest",
				"row.latest.available": "A newer version is available",
				"row.latest.current": "Already the latest",
				"row.activity": "Active",
				"row.lastRestart": "Last restart",
				"row.scheduled": "Scheduled stop",
				"state.running": "Running",
				"state.offline": "Not connected",
				"state.active": "{n} task(s)",
				"state.idle": "None",
				"action.restart": "Restart service",
				"action.stop": "Stop service",
				"action.confirmRestart": "Confirm restart",
				"action.confirmStop": "Confirm stop",
				"action.updateRestart": "Update and restart",
				"action.cancel": "Cancel",
				"action.check": "Check for updates",
				"action.checking": "Checking…",
				"action.updateTo": "Update to {version}",
				"action.forceRestart": "Restart anyway",
				"action.forceStop": "Stop anyway",
				"action.delayStop": "Stop in 30s",
				"action.waitIdle": "Stop when idle",
				"action.cancelScheduled": "Cancel scheduled stop",
				"hint.restart": "A restart reopens the page with a fresh token, on the same view",
				"hint.stop": "Stopping requires starting the service manually",
				"hint.check": "Ask npm whether a newer harness is available",
				"hint.update": "Install {version}, then restart the service",
				"hint.force": "Skips the safety check; running work will be interrupted",
				"hint.delayStop": "Leaves background work 30 seconds to finish",
				"hint.waitIdle": "Stops once every task finished, waiting at most 5 minutes",
				"msg.found": "New version {from} → {to}",
				"msg.current": "Already up to date ({version})",
				"msg.checkFailed": "Update check failed: {detail}",
				"msg.restarting": "Requesting a restart…",
				"msg.stopping": "Stopping the service…",
				"msg.restartStarted": "Restart started: the service relaunches in the background and opens a page with a fresh token (this page can be closed).",
				"msg.updateRestartStarted": "Updating to {version} and restarting: the service relaunches in the background and opens a page with a fresh token (this page can be closed).",
				"msg.stopped": "Service stopped. You can close this page.",
				"msg.opFailed": "Action failed: {detail}",
				"msg.unknown": "Unknown error",
				"msg.blocked": "{n} task(s) still running, so this action was refused",
				"msg.safetyNote": "Work is running, so restart and stop are refused by default",
				"msg.stopScheduled": "The service stops at {when}",
				"msg.stopWhenIdle": "The service stops as soon as its work is finished",
				"msg.stopCancelled": "Scheduled stop cancelled",
				"msg.failureStreak": "{n} restarts in a row failed",
				"item.agent": "Session {id}",
				"item.job": "Job {label}",
				"item.jobPlain": "Background job {id}",
				"outcome.relaunched": "Completed",
				"outcome.failed": "Failed",
				"outcome.unknown": "Unknown",
				"outcome.stopped": "Stopped",
				"outcome.cancelled": "Cancelled",
				"outcome.pending": "In progress",
				"diag.updateFailed": "The update did not install; run npm install by hand, then restart",
				"diag.oldProcessStuck": "The old process kept its port; end whatever holds the port first",
				"diag.launchPathChanged": "The recorded node binary or entry is gone; reinstall the harness",
				"diag.workingDirectoryMissing": "The recorded working directory is gone; start from an existing one",
				"diag.relaunchFailed": "The helper could not start the service; start it by hand and read the log",
				"diag.outcomeUnknown": "The restart left no usable log; check whether the service is running",
				"diag.restartFailed": "The last restart did not complete; read the helper log",
				"uptime.hm": "{h}h {m}m",
				"uptime.ms": "{m}m {s}s",
				"uptime.s": "{s}s"
			}
		};

		/** Collapse any BCP 47 tag onto the two dictionaries this panel ships. */
		function normalizeLang(id) {
			return typeof id === "string" && id.toLowerCase().indexOf("zh") === 0 ? "zh" : "en";
		}

		/**
		 * Language of the surrounding harness. The locale plugin writes
		 * document.documentElement.lang on every change, so that attribute is the
		 * most reliable signal; navigator.language covers a host without it.
		 */
		function detectLang() {
			try {
				if (typeof document !== "undefined" && document.documentElement) {
					const lang = document.documentElement.lang;
					if (typeof lang === "string" && lang !== "") return normalizeLang(lang);
				}
			} catch (error) {
				// fall through to navigator
			}
			try {
				if (typeof navigator !== "undefined") {
					const list = navigator.languages && navigator.languages.length > 0 ? navigator.languages : [navigator.language];
					for (const tag of list) {
						if (typeof tag === "string" && tag !== "") return normalizeLang(tag);
					}
				}
			} catch (error) {
				// fall through to the default
			}
			return "en";
		}

		function translate(lang, key, params) {
			const table = DICT[lang] || DICT.en;
			let text = table[key];
			if (text === undefined) text = DICT.en[key];
			if (text === undefined) return key;
			if (!params) return text;
			return text.replace(/\{(\w+)\}/g, function (match, name) {
				return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
			});
		}

		/** Subscribers re-render the panel when the harness language changes. */
		const langListeners = new Set();

		function notifyLangChange() {
			for (const listener of Array.from(langListeners)) {
				try {
					listener();
				} catch (error) {
					// One broken subscriber must not stop the rest.
				}
			}
		}
		//#endregion
		//#region rpc
		const ENDPOINT = "/dsh-service-panel";

		/** Loopback-only unary RPC: {type, rpcId, method, payload} -> {type, rpcId, result}. */
		async function rpc(method, payload) {
			const rpcId = typeof crypto !== "undefined" && crypto.randomUUID
				? crypto.randomUUID()
				: String(Date.now()) + "-" + Math.random().toString(36).slice(2);
			const response = await fetch(ENDPOINT + "/" + method, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					type: "client-request",
					rpcId: rpcId,
					method: method,
					payload: payload === undefined ? {} : payload
				})
			});
			if (!response.ok) throw new Error("HTTP " + response.status);
			const full = await response.json();
			if (!full || !full.result) throw new Error("empty response");
			return full.result;
		}
		//#endregion
		//#region ui
		function uptimeText(t, seconds) {
			if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "-";
			const total = Math.max(0, Math.round(seconds));
			const hours = Math.floor(total / 3600);
			const minutes = Math.floor((total % 3600) / 60);
			if (hours > 0) return t("uptime.hm", { h: hours, m: minutes });
			if (minutes > 0) return t("uptime.ms", { m: minutes, s: total % 60 });
			return t("uptime.s", { s: total });
		}

		function row(label, value, title) {
			return h("div", { className: "dsc-row" },
				h("span", { className: "dsc-label" }, label),
				h("span", { className: "dsc-value", title: title === undefined ? value : title }, value));
		}

		/** Local wall-clock time of an ISO instant, or "-" when unusable. */
		function clockText(value) {
			const at = Date.parse(value);
			if (!Number.isFinite(at)) return "-";
			const date = new Date(at);
			const pad = function (part) {
				return part < 10 ? "0" + part : String(part);
			};
			return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
		}

		/**
		 * The view to restore after a restart: path, query without the token, and
		 * hash. The host rejects anything that is not a rooted path, and a fresh
		 * token is always minted by the new process.
		 */
		function currentView() {
			try {
				if (typeof window === "undefined" || !window.location) return null;
				const location = window.location;
				const params = new URLSearchParams(typeof location.search === "string" ? location.search : "");
				params.delete("token");
				const query = params.toString();
				const path = typeof location.pathname === "string" && location.pathname !== "" ? location.pathname : "/";
				const hash = typeof location.hash === "string" ? location.hash : "";
				if (path === "/" && query === "" && hash === "") return null;
				return path + (query === "" ? "" : "?" + query) + hash;
			} catch (error) {
				return null;
			}
		}

		/** Power glyph: one icon stands for the whole restart / stop surface. */
		function PowerIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" },
				h("path", { d: "M12 3v9" }),
				h("path", { d: "M6.6 6.6a7.5 7.5 0 1 0 10.8 0" }));
		}

		/** Minus glyph: the collapse affordance, drawn rather than typed so it stays crisp. */
		function MinusIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" },
				h("path", { d: "M5 12h14" }));
		}

		function ServiceControlPanel() {
			const [open, setOpen] = react.useState(false);
			const [status, setStatus] = react.useState(null);
			const [phase, setPhase] = react.useState("idle");
			const [message, setMessage] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [checking, setChecking] = react.useState(false);
			const [updateInfo, setUpdateInfo] = react.useState(null);
			const autoChecked = react.useRef(false);
			const [, bumpLang] = react.useState(0);

			// Re-render when the harness language changes so every label follows it.
			react.useEffect(function () {
				function bump() {
					bumpLang(function (value) { return value + 1; });
				}
				langListeners.add(bump);
				return function () {
					langListeners.delete(bump);
				};
			}, []);

			const lang = detectLang();
			const t = function (key, params) {
				return translate(lang, key, params);
			};

			react.useEffect(function () {
				let cancelled = false;
				async function load() {
					try {
						const result = await rpc("status");
						if (cancelled) return;
						setStatus(result && result.ok ? result.status : null);
					} catch {
						if (!cancelled) setStatus(null);
					}
				}
				load();
				const timer = setInterval(load, open ? 5000 : 10000);
				return function () {
					cancelled = true;
					clearInterval(timer);
				};
			}, [open]);

			/**
			 * Sit beside the update pill instead of on top of it: measure the
			 * neighbouring overlay entry (dsh-auto-update owns the corner) and align
			 * to its baseline, falling back to the plain corner when it is absent.
			 */
			const [anchor, setAnchor] = react.useState(null);

			react.useEffect(function () {
				if (typeof document === "undefined" || typeof window === "undefined") return undefined;
				function measure() {
					const neighbour = document.querySelector(".dau-pill") || document.querySelector(".dau-root");
					if (neighbour === null) {
						setAnchor(null);
						return;
					}
					const rect = neighbour.getBoundingClientRect();
					setAnchor({
						right: Math.max(12, Math.round(window.innerWidth - rect.left + 8)),
						bottom: Math.max(12, Math.round(window.innerHeight - rect.bottom))
					});
				}
				measure();
				const retries = [setTimeout(measure, 500), setTimeout(measure, 1800)];
				window.addEventListener("resize", measure);
				return function () {
					retries.forEach(clearTimeout);
					window.removeEventListener("resize", measure);
				};
			}, []);

			/**
			 * While the card is open, a press anywhere outside it collapses the panel.
			 * The target is classified through the DOM rather than a React ref, so a
			 * click on a nested overlay element is still judged correctly, and the
			 * capture phase sees the press before any handler can stop it.
			 */
			react.useEffect(function () {
				if (!open) return undefined;
				if (typeof document === "undefined" || typeof document.addEventListener !== "function") return undefined;
				function isInside(target, selector) {
					return typeof target.closest === "function" && target.closest(selector) !== null;
				}
				function onPointerDown(event) {
					const target = event && event.target;
					if (!target || typeof target.closest !== "function") return;
					if (isInside(target, ".dsc-card") || isInside(target, ".dsc-icon")) return;
					setOpen(false);
				}
				function onKeyDown(event) {
					if (event && (event.key === "Escape" || event.key === "Esc")) setOpen(false);
				}
				document.addEventListener("mousedown", onPointerDown, true);
				document.addEventListener("touchstart", onPointerDown, true);
				document.addEventListener("keydown", onKeyDown);
				return function () {
					document.removeEventListener("mousedown", onPointerDown, true);
					document.removeEventListener("touchstart", onPointerDown, true);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [open]);

			function rootProps() {
				if (anchor === null) return { className: "dsc-root" };
				return {
					className: "dsc-root",
					style: { right: anchor.right + "px", bottom: anchor.bottom + "px" }
				};
			}

			/** Ask the host (which shells out to npm) whether a newer harness exists. */
			async function check(silent) {
				if (checking) return;
				setChecking(true);
				if (!silent) setMessage(null);
				try {
					const result = await rpc("check-update");
					if (result && result.ok) {
						setUpdateInfo(result.update);
						setPhase("idle");
						if (!silent) {
							setMessage(result.update.updateAvailable
								? t("msg.found", { from: result.update.installed, to: result.update.latest })
								: t("msg.current", { version: result.update.latest }));
						}
					} else if (!silent) {
						setPhase("idle");
						setMessage(t("msg.checkFailed", {
							detail: result && result.error && result.error.message ? result.error.message : t("msg.unknown")
						}));
					}
				} catch (error) {
					if (!silent) {
						setPhase("idle");
						setMessage(t("msg.checkFailed", { detail: error && error.message ? error.message : String(error) }));
					}
				} finally {
					setChecking(false);
				}
			}

			/** A refused action explains itself through the count the host sent back. */
			function failureText(result) {
				const error = result && result.error;
				if (error && error.code === "active-work") {
					const details = error.details || {};
					const count = (Array.isArray(details.agents) ? details.agents.length : 0)
						+ (Array.isArray(details.jobs) ? details.jobs.length : 0);
					return t("msg.opFailed", { detail: t("msg.blocked", { n: count }) });
				}
				return t("msg.opFailed", { detail: error && error.message ? error.message : t("msg.unknown") });
			}

			async function run(method, payload, pendingKey) {
				setBusy(true);
				setPhase("pending");
				setMessage(t(pendingKey === undefined
					? (method === "restart" ? "msg.restarting" : "msg.stopping")
					: pendingKey));
				try {
					const result = await rpc(method, payload);
					if (result && result.ok) {
						setPhase("idle");
						if (method === "cancel-stop") {
							setMessage(t("msg.stopCancelled"));
						} else if (method === "restart") {
							setMessage(payload && payload.update
								? t("msg.updateRestartStarted", { version: payload.update })
								: t("msg.restartStarted"));
						} else if (result.scheduled) {
							setMessage(result.waitForIdle
								? t("msg.stopWhenIdle")
								: t("msg.stopScheduled", { when: clockText(result.dueAt) }));
						} else {
							setMessage(t("msg.stopped"));
						}
					} else {
						setPhase("idle");
						setMessage(failureText(result));
					}
				} catch (error) {
					setPhase("idle");
					setMessage(t("msg.opFailed", { detail: error && error.message ? error.message : String(error) }));
				} finally {
					setBusy(false);
				}
			}

			function restartWith(extra) {
				const payload = Object.assign({ returnTo: currentView() }, extra || {});
				return run("restart", payload);
			}

			const online = status !== null;
			const hasUpdate = Boolean(updateInfo && updateInfo.updateAvailable);
			const activity = status && status.activity ? status.activity : null;
			const activeItems = activity && activity.active && Array.isArray(activity.items) ? activity.items : [];
			const activeCount = activeItems.length;
			const history = status && status.history ? status.history : null;
			const lastRestart = history && history.lastRestart ? history.lastRestart : null;
			const diagnosis = history && history.diagnosis ? history.diagnosis : null;
			const scheduled = status && status.scheduledStop ? status.scheduledStop : null;
			// The host defaults to the safety gate; only an explicit false lifts it.
			const safetyOn = !(status && status.safety && status.safety.enabled === false);
			const guarded = safetyOn && activeCount > 0;
			const dotState = phase === "pending"
				? "pending"
				: !online
					? "offline"
					: guarded
						? "busy"
						: hasUpdate ? "update" : "online";

			function openCard() {
				setOpen(true);
				// First open runs one background check so the panel can show the state
				// without the user pressing anything; a failure stays silent there.
				if (!autoChecked.current) {
					autoChecked.current = true;
					check(true);
				}
			}

			if (!open) {
				const tipTitle = online
					? t("tip.running", { port: status.port === null ? "-" : status.port })
					: t("tip.offline");
				const tipSub = guarded
					? t("tip.busy", { n: activeCount })
					: hasUpdate
						? t("tip.update", { version: updateInfo.latest })
						: t("tip.expand");
				return h("div", rootProps(),
					h("div", { className: "dsc-entry" },
						h("button", {
							type: "button",
							className: "dsc-icon",
							"aria-label": t("panel.aria"),
							onClick: openCard
						},
							h(PowerIcon),
							h("span", { className: "dsc-badge", "data-state": dotState })),
						h("span", { className: "dsc-tip" },
							h("span", { className: "dsc-tip-line" }, tipTitle),
							h("span", { className: "dsc-tip-line dsc-tip-dim" }, tipSub))));
			}

			const confirmRestart = phase === "confirm-restart";
			const confirmStop = phase === "confirm-stop";
			const confirmUpdate = phase === "confirm-update";
			const blockedRestart = phase === "blocked-restart";
			const blockedStop = phase === "blocked-stop";
			const locked = busy || phase === "pending";

			/** One line per thing the safety gate is protecting. */
			function activeList() {
				if (activeCount === 0) return null;
				return h("div", { className: "dsc-list" },
					activeItems.slice(0, 4).map(function (item, index) {
						const kind = item && item.kind === "agent" ? t("item.agent", { id: item.id }) : item && item.label
							? t("item.job", { label: item.label })
							: t("item.jobPlain", { id: item && item.id ? item.id : "?" });
						return h("div", { className: "dsc-item", key: "item-" + index },
							h("span", { className: "dsc-item-text", title: kind }, kind));
					}));
			}

			function diagnosisNote() {
				if (diagnosis === null) return null;
				const code = typeof diagnosis.code === "string" ? diagnosis.code : "restart-failed";
				const key = "diag." + code.replace(/-([a-z])/g, function (match, letter) {
					return letter.toUpperCase();
				});
				const streak = history && history.failureStreak >= 2
					? t("msg.failureStreak", { n: history.failureStreak }) + " · "
					: "";
				return h("div", { className: "dsc-note dsc-warn" }, streak + t(key));
			}

			function outcomeText(entry) {
				if (entry === null) return "-";
				const outcome = entry.outcome === null || entry.outcome === undefined ? "pending" : entry.outcome;
				return t("outcome." + (DICT[lang]["outcome." + outcome] === undefined ? "unknown" : outcome));
			}

			function stopActions() {
				if (scheduled !== null) {
					const when = scheduled.dueAt === null
						? t("msg.stopWhenIdle")
						: t("msg.stopScheduled", { when: clockText(scheduled.dueAt) });
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { run("cancel-stop", {}, "msg.stopping"); }
						}, t("action.cancelScheduled")));
				}
				if (confirmStop) {
					return [
						h("div", { className: "dsc-actions", key: "stop-confirm" },
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-danger",
								disabled: locked,
								onClick: function () { run("stop", {}); }
							}, t("action.confirmStop")),
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								onClick: function () { setPhase("idle"); }
							}, t("action.cancel"))),
						h("div", { className: "dsc-actions", key: "stop-delayed" },
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								title: t("hint.delayStop"),
								onClick: function () { run("stop", { delayMs: 30000 }, "msg.stopping"); }
							}, t("action.delayStop")),
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								title: t("hint.waitIdle"),
								onClick: function () { run("stop", { waitForIdle: true }, "msg.stopping"); }
							}, t("action.waitIdle")))
					];
				}
				if (blockedStop) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-danger",
							disabled: locked,
							title: t("hint.force"),
							onClick: function () { run("stop", { force: true }); }
						}, t("action.forceStop")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							title: t("hint.waitIdle"),
							onClick: function () { run("stop", { waitForIdle: true }, "msg.stopping"); }
						}, t("action.waitIdle")));
				}
				if (confirmRestart) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-primary",
							disabled: locked,
							onClick: function () { restartWith(); }
						}, t("action.confirmRestart")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { setPhase("idle"); }
						}, t("action.cancel")));
				}
				if (blockedRestart) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-primary",
							disabled: locked,
							title: t("hint.force"),
							onClick: function () { restartWith({ force: true }); }
						}, t("action.forceRestart")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { setPhase("idle"); }
						}, t("action.cancel")));
				}
				if (confirmUpdate) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-primary",
							disabled: locked,
							onClick: function () { restartWith({ update: updateInfo.latest }); }
						}, t("action.updateRestart")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { setPhase("idle"); }
						}, t("action.cancel")));
				}
				return h("div", { className: "dsc-actions" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-primary",
						disabled: locked,
						title: t("hint.restart"),
						onClick: function () {
							setMessage(null);
							setPhase(guarded ? "blocked-restart" : "confirm-restart");
						}
					}, t("action.restart")),
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-danger",
						disabled: locked,
						title: t("hint.stop"),
						onClick: function () {
							setMessage(null);
							setPhase(guarded ? "blocked-stop" : "confirm-stop");
						}
					}, t("action.stop")));
			}

			return h("div", rootProps(),
				h("div", { className: "dsc-card" },
					h("div", { className: "dsc-head" },
						h("span", { className: "dsc-dot", "data-state": dotState }),
						h("span", { className: "dsc-title" }, t("panel.title")),
						h("button", {
							type: "button",
							className: "dsc-close",
							title: t("panel.collapse"),
							"aria-label": t("panel.collapse"),
							onClick: function () { setOpen(false); }
						}, h(MinusIcon))),
					row(t("row.status"), online ? t("state.running") : t("state.offline")),
					row(t("row.port"), online && status.port !== null ? String(status.port) : "-"),
					row(t("row.pid"), online ? String(status.pid) : "-"),
					row(t("row.uptime"), online ? uptimeText(t, status.uptimeSec) : "-"),
					row(t("row.version"), online && status.version ? status.version : "-"),
					updateInfo === null ? null : row(t("row.latest"), updateInfo.latest, hasUpdate ? t("row.latest.available") : t("row.latest.current")),
					online && activity !== null
						? row(t("row.activity"), activeCount > 0 ? t("state.active", { n: activeCount }) : t("state.idle"))
						: null,
					scheduled === null
						? null
						: row(t("row.scheduled"), scheduled.dueAt === null ? t("state.active", { n: 0 }) : clockText(scheduled.dueAt)),
					lastRestart === null ? null : row(t("row.lastRestart"), outcomeText(lastRestart)),
					guarded ? h("div", { className: "dsc-note dsc-warn" }, t("msg.safetyNote")) : null,
					activeList(),
					diagnosisNote(),
					message === null ? null : h("div", { className: "dsc-note" }, message),
					stopActions(),
					h("div", { className: "dsc-actions" },
						hasUpdate
							? h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								title: t("hint.update", { version: updateInfo.latest }),
								onClick: function () { setMessage(null); setPhase("confirm-update"); }
							}, t("action.updateTo", { version: updateInfo.latest }))
							: h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked || checking,
								title: t("hint.check"),
								onClick: function () { check(false); }
							}, checking ? t("action.checking") : t("action.check")))));
		}
		//#endregion
		//#region entry
		const inject = ["slots"];

		/**
		 * Keep the panel language in step with the harness. The locale runtime is
		 * the authoritative source when it is reachable; a MutationObserver on the
		 * lang attribute covers hosts where it is not, and detectLang() is the
		 * final fallback, so none of this is required for the panel to work.
		 */
		function watchLocale(ctx) {
			try {
				const runtime = ctx && ctx.locale;
				if (runtime && typeof runtime.subscribe === "function") {
					const off = runtime.subscribe(notifyLangChange);
					if (typeof off === "function" && typeof ctx.effect === "function") {
						ctx.effect(function () { return off; }, "service-panel: locale");
					}
				}
			} catch (error) {
				// The locale service is optional.
			}
			try {
				if (typeof document !== "undefined" && typeof MutationObserver === "function" && document.documentElement) {
					const observer = new MutationObserver(function () { notifyLangChange(); });
					observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
				}
			} catch (error) {
				// No DOM mutation support: labels still resolve on the next render.
			}
		}

		function apply(ctx) {
			watchLocale(ctx);
			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register({
					name: "shell.overlay",
					id: "service-control",
					order: 0,
					inject: function () { return {}; }
				}, ServiceControlPanel);
			});
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
