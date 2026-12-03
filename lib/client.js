/**
 * dsh-service-panel - browser half.
 *
 * One compact icon in the bottom-right overlay layer: hover shows a tooltip,
 * a click opens the panel with live status, restart, stop, and a harness
 * update check. Every call is a same-origin POST to /dsh-service-panel, so
 * the browser session cookie authenticates it; no token handling happens here.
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
			".dsc-badge[data-state='update']{background:var(--dsw-accent-strong,#2563eb)}",
			".dsc-tip{position:absolute;right:0;bottom:calc(100% + 8px);max-width:260px;padding:6px 10px;border-radius:8px;background:var(--dsw-specific-tooltip,#1f2329);color:#ffffff;white-space:nowrap;opacity:0;transform:translateY(2px);transition:opacity .12s ease,transform .12s ease;pointer-events:none;box-shadow:var(--dsw-shadow-lv2,0 2px 8px rgba(0,0,0,.16))}",
			".dsc-entry:hover .dsc-tip{opacity:1;transform:translateY(0)}",
			".dsc-tip-line{display:block}",
			".dsc-tip-dim{opacity:.7}",
			".dsc-card{width:272px;padding:12px 14px 10px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.12))}",
			".dsc-head{display:flex;align-items:center;gap:6px;margin-bottom:8px}",
			".dsc-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-success,#16a34a);flex:none}",
			".dsc-dot[data-state='offline']{background:var(--dsw-alias-label-tertiary,#9aa0a6)}",
			".dsc-dot[data-state='pending']{background:var(--dsw-warning,#d97706)}",
			".dsc-title{font-size:12px;font-weight:600;flex:1}",
			".dsc-close{border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#9aa0a6);cursor:pointer;font-size:14px;line-height:1;padding:0 2px}",
			".dsc-row{display:flex;gap:8px;justify-content:space-between;padding:1px 0}",
			".dsc-label{color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-value{color:inherit;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:168px}",
			".dsc-note{margin-top:8px;color:var(--dsw-alias-label-secondary,#646a73);word-break:break-word}",
			".dsc-actions{display:flex;gap:8px;margin-top:10px}",
			".dsc-btn{flex:1;height:28px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-white,#ffffff);color:inherit;cursor:pointer;font-size:12px}",
			".dsc-btn:disabled{opacity:.55;cursor:not-allowed}",
			".dsc-btn-primary{border-color:transparent;background:var(--dsw-accent-strong,#2563eb);color:#ffffff}",
			".dsc-btn-danger{border-color:transparent;background:var(--dsw-danger,#dc2626);color:#ffffff}",
			".dsc-btn-ghost{background:transparent}"
		].join("");
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(cssId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-service-panel";
			tag.dataset.pluginCss = cssId;
			tag.textContent = css;
			document.head.appendChild(tag);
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
		function uptimeText(seconds) {
			if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "-";
			const total = Math.max(0, Math.round(seconds));
			const hours = Math.floor(total / 3600);
			const minutes = Math.floor((total % 3600) / 60);
			if (hours > 0) return hours + " 小时 " + minutes + " 分";
			if (minutes > 0) return minutes + " 分 " + (total % 60) + " 秒";
			return total + " 秒";
		}

		function row(label, value, title) {
			return h("div", { className: "dsc-row" },
				h("span", { className: "dsc-label" }, label),
				h("span", { className: "dsc-value", title: title === undefined ? value : title }, value));
		}

		/** Power glyph: one icon stands for the whole restart / stop surface. */
		function PowerIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" },
				h("path", { d: "M12 3v9" }),
				h("path", { d: "M6.6 6.6a7.5 7.5 0 1 0 10.8 0" }));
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
								? "发现新版本 " + result.update.installed + " → " + result.update.latest
								: "已是最新版本（" + result.update.latest + "）");
						}
					} else if (!silent) {
						setPhase("idle");
						setMessage("检查更新失败：" + (result && result.error && result.error.message ? result.error.message : "未知错误"));
					}
				} catch (error) {
					if (!silent) {
						setPhase("idle");
						setMessage("检查更新失败：" + (error && error.message ? error.message : String(error)));
					}
				} finally {
					setChecking(false);
				}
			}

			async function run(method, payload) {
				setBusy(true);
				setPhase("pending");
				setMessage(method === "restart" ? "正在请求重启…" : "正在关闭服务…");
				try {
					const result = await rpc(method, payload);
					if (result && result.ok) {
						setMessage(method === "restart"
							? (payload && payload.update
								? "正在更新到 " + payload.update + " 并重启：完成后会自动打开带新 token 的页面（本页可关闭）。"
								: "重启已开始：后台会重新拉起服务，并自动打开带新 token 的页面（本页可关闭）。")
							: "服务已关闭，可以关闭此页面。");
					} else {
						setPhase("idle");
						setMessage("操作失败：" + (result && result.error && result.error.message ? result.error.message : "未知错误"));
					}
				} catch (error) {
					setPhase("idle");
					setMessage("操作失败：" + (error && error.message ? error.message : String(error)));
				} finally {
					setBusy(false);
				}
			}

			const online = status !== null;
			const hasUpdate = Boolean(updateInfo && updateInfo.updateAvailable);
			const dotState = phase === "pending" ? "pending" : !online ? "offline" : hasUpdate ? "update" : "online";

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
					? "服务控制 · 运行中 · 端口 " + (status.port === null ? "-" : status.port)
					: "服务控制 · 未连接";
				const tipSub = hasUpdate
					? "可更新到 " + updateInfo.latest + " · 点击展开"
					: "点击展开：重启 / 关闭 / 检查更新";
				return h("div", rootProps(),
					h("div", { className: "dsc-entry" },
						h("button", {
							type: "button",
							className: "dsc-icon",
							"aria-label": "DeepSeek Harness 服务控制",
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
			const locked = busy || phase === "pending";

			return h("div", rootProps(),
				h("div", { className: "dsc-card" },
					h("div", { className: "dsc-head" },
						h("span", { className: "dsc-dot", "data-state": dotState }),
						h("span", { className: "dsc-title" }, "DeepSeek Harness 服务"),
						h("button", { type: "button", className: "dsc-close", title: "收起", onClick: function () { setOpen(false); } }, "x")),
					row("状态", online ? "运行中" : "未连接"),
					row("端口", online && status.port !== null ? String(status.port) : "-"),
					row("PID", online ? String(status.pid) : "-"),
					row("已运行", online ? uptimeText(status.uptimeSec) : "-"),
					row("版本", online && status.version ? status.version : "-"),
					updateInfo === null ? null : row("最新版本", updateInfo.latest, hasUpdate ? "有新版本可用" : "已是最新"),
					message === null ? null : h("div", { className: "dsc-note" }, message),
					confirmUpdate ? h("div", { className: "dsc-actions" },
						h("button", { type: "button", className: "dsc-btn dsc-btn-primary", disabled: locked, onClick: function () { run("restart", { update: updateInfo.latest }); } }, "更新并重启"),
						h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", disabled: locked, onClick: function () { setPhase("idle"); } }, "取消"))
					: confirmRestart ? h("div", { className: "dsc-actions" },
						h("button", { type: "button", className: "dsc-btn dsc-btn-primary", disabled: locked, onClick: function () { run("restart"); } }, "确认重启"),
						h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", disabled: locked, onClick: function () { setPhase("idle"); } }, "取消"))
					: confirmStop ? h("div", { className: "dsc-actions" },
						h("button", { type: "button", className: "dsc-btn dsc-btn-danger", disabled: locked, onClick: function () { run("stop"); } }, "确认关闭"),
						h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", disabled: locked, onClick: function () { setPhase("idle"); } }, "取消"))
					: h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-primary",
							disabled: locked,
							title: "重启后会自动打开带新 token 的页面",
							onClick: function () { setMessage(null); setPhase("confirm-restart"); }
						}, "重启服务"),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-danger",
							disabled: locked,
							title: "关闭后需要手动运行启动脚本",
							onClick: function () { setMessage(null); setPhase("confirm-stop"); }
						}, "关闭服务")),
					h("div", { className: "dsc-actions" },
						hasUpdate
							? h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								title: "下载并安装 " + updateInfo.latest + "，然后重启服务",
								onClick: function () { setMessage(null); setPhase("confirm-update"); }
							}, "更新到 " + updateInfo.latest)
							: h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked || checking,
								title: "查询 npm 上是否有更新的 harness 版本",
								onClick: function () { check(false); }
							}, checking ? "检查中…" : "检查更新"))));
		}
		//#endregion
		//#region entry
		const inject = ["slots"];

		function apply(ctx) {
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
