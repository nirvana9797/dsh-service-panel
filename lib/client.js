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
			".dsc-root{position:absolute;right:12px;bottom:12px;z-index:6;pointer-events:auto;box-sizing:border-box;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary,#1f2329);font-family:var(--dsw-font-ui,var(--dsw-font-family,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif))}",
			".dsc-entry{position:relative;display:flex;align-items:center;justify-content:flex-end}",
			".dsc-icon{position:relative;display:inline-flex;align-items:center;justify-content:center;width:34px;height:30px;padding:0;border-radius:9px;border:1px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));cursor:pointer;font:inherit;line-height:1;box-shadow:0 1px 2px rgba(15,23,42,.08),0 8px 18px -12px rgba(15,23,42,.45);transition:transform .18s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,background-color .15s ease,color .15s ease}",
			".dsc-icon:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));transform:translateY(-1px);box-shadow:0 2px 6px rgba(15,23,42,.12),0 12px 24px -12px rgba(15,23,42,.5)}",
			".dsc-icon:active{transform:translateY(0) scale(.97)}",
			".dsc-icon:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:2px}",
			".dsc-icon svg{width:15px;height:15px;display:block;flex:none}",
			".dsc-icon-img{width:100%;height:100%;object-fit:cover;border-radius:8px;display:block;pointer-events:none}",
			".dsc-badge{position:absolute;top:-2px;right:-2px;width:8px;height:8px;border-radius:50%;background:var(--dsw-success,var(--dsw-alias-state-success-primary,#16a34a));box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff))}",
			".dsc-badge[data-state='pending'],.dsc-badge[data-state='busy'],.dsc-badge[data-state='update']{animation:dsc-pulse 1.6s ease-in-out infinite}",
			"@keyframes dsc-pulse{0%,100%{opacity:1}50%{opacity:.4}}",
			".dsc-badge[data-state='offline']{background:var(--dsw-alias-label-tertiary,#9aa0a6)}",
			".dsc-badge[data-state='pending']{background:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-badge[data-state='busy']{background:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-badge[data-state='update']{background:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-tip{position:absolute;right:0;bottom:calc(100% + 10px);width:max-content;max-width:280px;padding:7px 11px;border-radius:10px;background:var(--dsw-specific-tooltip,#1f2329);color:#ffffff;white-space:normal;word-break:break-word;opacity:0;transform:translateY(4px) scale(.98);transform-origin:bottom right;transition:opacity .16s ease,transform .16s cubic-bezier(.22,1,.36,1);pointer-events:none;box-shadow:0 10px 26px -12px rgba(0,0,0,.55)}",
			".dsc-entry:hover .dsc-tip{opacity:1;transform:translateY(0) scale(1)}",
			".dsc-tip-line{display:block}",
			".dsc-tip-dim{opacity:.7}",
			".dsc-card{box-sizing:border-box;width:296px;padding:12px 14px 10px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.12));max-height:calc(100vh - 72px);overflow:auto;overscroll-behavior:contain}",
			".dsc-head{display:flex;align-items:center;gap:6px;margin-bottom:8px}",
			".dsc-card > .dsc-head{position:sticky;top:0;z-index:3;margin:-12px -14px 8px;padding:12px 14px 8px;border-radius:12px 12px 0 0;background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff))}",
			".dsc-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-success,var(--dsw-alias-state-success-primary,#16a34a));flex:none}",
			".dsc-dot[data-state='offline']{background:var(--dsw-alias-label-tertiary,#9aa0a6)}",
			".dsc-dot[data-state='pending']{background:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-dot[data-state='busy']{background:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-title{font-size:12px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-close{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,#9aa0a6);cursor:pointer;transition:background .15s ease,color .15s ease}",
			".dsc-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,#1f2329)}",
			".dsc-close:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:1px}",
			".dsc-close svg{width:12px;height:12px;display:block}",
			".dsc-row{display:flex;gap:8px;justify-content:space-between;padding:1px 0}",
			".dsc-label{color:var(--dsw-alias-label-secondary,#646a73);flex:none}",
			".dsc-value{color:inherit;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:188px}",
			".dsc-note{margin-top:8px;color:var(--dsw-alias-label-secondary,#646a73);word-break:break-word}",
			".dsc-warn{color:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-compat{margin-top:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.05)))}",
			".dsc-compat-list{margin-top:4px;display:flex;flex-direction:column;gap:4px;max-height:132px;overflow:auto}",
			".dsc-compat-item{display:flex;flex-direction:column;gap:1px;min-width:0}",
			".dsc-compat-name{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-compat-req{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0a6);word-break:break-all}",
			".dsc-countdown{margin-top:4px;color:var(--dsw-alias-label-secondary,#646a73);font-variant-numeric:tabular-nums}",
			".dsc-dead{opacity:.97}",
			".dsc-path{margin-top:4px;color:var(--dsw-alias-label-tertiary,#9aa0a6);word-break:break-all}",
			".dsc-list{margin-top:4px;display:flex;flex-direction:column;gap:2px}",
			".dsc-item{display:flex;gap:6px;align-items:baseline;color:var(--dsw-alias-label-secondary,#646a73);overflow:hidden}",
			".dsc-item-kind{flex:none;font-size:11px;opacity:.75}",
			".dsc-item-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-actions{display:flex;gap:8px;margin-top:10px}",
			".dsc-btn{flex:1;height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:inherit;cursor:pointer;font-size:12px;font-weight:500;transition:transform .12s ease,box-shadow .15s ease,filter .15s ease,background .15s ease}",
			".dsc-btn:disabled{opacity:.55;cursor:not-allowed;transform:none;filter:none}",
			".dsc-btn:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:2px}",
			".dsc-btn-primary{border-color:transparent;background:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));color:#ffffff;box-shadow:0 1px 2px rgba(15,23,42,.18),0 6px 14px -8px rgba(15,23,42,.45)}",
			".dsc-btn-primary:hover:not(:disabled){filter:brightness(1.06);transform:translateY(-1px);box-shadow:0 2px 4px rgba(15,23,42,.2),0 10px 18px -8px rgba(15,23,42,.5)}",
			".dsc-btn-primary:active:not(:disabled){transform:translateY(0);filter:brightness(.97)}",
			".dsc-btn-danger{border-color:color-mix(in srgb,var(--dsc-danger,var(--dsw-alias-state-error-primary,#e5484d)) 40%,transparent);background:color-mix(in srgb,var(--dsc-danger,var(--dsw-alias-state-error-primary,#e5484d)) 11%,transparent);color:var(--dsc-danger,var(--dsw-alias-state-error-primary,#e5484d));box-shadow:none}",
			".dsc-btn-danger:hover:not(:disabled){filter:none;transform:translateY(-1px);border-color:color-mix(in srgb,var(--dsc-danger,var(--dsw-alias-state-error-primary,#e5484d)) 62%,transparent);background:color-mix(in srgb,var(--dsc-danger,var(--dsw-alias-state-error-primary,#e5484d)) 18%,transparent)}",
			".dsc-btn-danger:active:not(:disabled){transform:translateY(0);filter:brightness(.96)}",
			".dsc-btn-ghost{background:transparent;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,#1f2329)}",
			".dsc-settings{display:flex;flex-direction:column;gap:2px;max-width:620px;padding:2px 0 8px}",
			".dsc-set-title{margin:0;font-size:14px;font-weight:600}",
			".dsc-set-sub{margin:2px 0 10px;color:var(--dsw-alias-label-secondary,#646a73)}",
			// A row is text plus one control column. The body grows, so the control
			// still ends at the right edge on one line, while a control that had to
			// wrap starts flush left instead of floating alone on the right.
			".dsc-set-row{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:flex-start;justify-content:flex-start;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16))}",
			".dsc-set-subrow{padding-left:18px}",
			".dsc-set-body{flex:1 1 260px;min-width:0}",
			".dsc-set-name{font-weight:500}",
			".dsc-set-desc{margin-top:2px;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-set-control{flex:0 1 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;padding-top:1px;max-width:100%}",
			".dsc-set-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-start;gap:8px}",
				".dsc-set-row-stack{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}",
				".dsc-set-row-stack .dsc-set-body{min-width:0}",
				".dsc-set-row-stack .dsc-set-control{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-start;gap:6px 8px;min-width:0;padding-top:0}",
				".dsc-set-row-stack .dsc-chips{margin-top:0;min-width:0}",
			".dsc-toggle{min-width:64px;height:28px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:inherit;cursor:pointer;font-size:12px;font-weight:500}",
			".dsc-toggle[data-on='true']{border-color:transparent;background:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));color:#ffffff}",
			".dsc-toggle:disabled{opacity:.55;cursor:not-allowed}",
			".dsc-num{width:68px;height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:var(--dsw-alias-label-primary,#1f2329);font-size:12px;font-variant-numeric:tabular-nums;appearance:textfield;-moz-appearance:textfield}",
			".dsc-num::-webkit-outer-spin-button,.dsc-num::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}",
			".dsc-num:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:1px}",
			".dsc-chip,.dsc-chip-apply,.dsc-accent-chip{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:transparent;color:var(--dsw-alias-label-secondary,#646a73);cursor:pointer;font-size:12px;flex:none;white-space:nowrap}",
			".dsc-chip[data-active='true'],.dsc-accent-chip[data-active='true']{border-color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-chip svg{width:14px;height:14px;display:block}",
			".dsc-chip[data-state='incompatible']{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 45%,transparent);color:var(--dsw-alias-state-error-primary,#e5484d)}",
			".dsc-chip[data-state='unreadable']{border-color:color-mix(in srgb,var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706)) 45%,transparent);color:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-chip[data-state='undeclared']{color:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-plan-ver{max-width:150px;height:28px;padding:0 6px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:inherit;font-size:12px}",
			".dsc-plan-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l2,rgba(127,127,127,.25))}",
			".dsc-plan-note{margin-top:6px;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-plan-note.dsc-warn{color:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-plan-note.dsc-accent{color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-chip-img{width:14px;height:14px;border-radius:4px;object-fit:cover;display:block}",
			".dsc-icon-control{justify-content:flex-start;flex-wrap:wrap}",
			".dsc-icon-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
			".dsc-icon-file{display:none}",
			".dsc-icon-preview{width:28px;height:28px;border-radius:7px;object-fit:cover;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));display:block}",
			".dsc-set-note{margin-top:8px;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-set-note.dsc-warn{color:var(--dsw-warning,var(--dsw-alias-state-warn-primary,#d97706))}",
			".dsc-set-note.dsc-accent{color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
				".dsc-swatch{display:inline-flex;align-items:center;gap:5px;margin-left:2px;font-size:11px;line-height:1;color:var(--dsw-alias-label-tertiary,#8f959e)}",
				".dsc-swatch-dot{width:10px;height:10px;border-radius:50%;background:var(--dsw-alias-border-l2,#d8dbe0);box-shadow:0 0 0 1px rgba(127,127,127,.3)}",
				".dsc-swatch-text{font-variant-numeric:tabular-nums;white-space:nowrap}",
			".dsc-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(86px,1fr));gap:1px;margin-top:12px;border-radius:8px;overflow:hidden;background:var(--dsw-alias-border-l2,rgba(127,127,127,.16))}",
			".dsc-fact{display:flex;flex-direction:column;gap:3px;padding:8px 10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));min-width:0}",
			".dsc-fact-label{color:var(--dsw-alias-label-tertiary,#9aa0a6);font-size:11px;line-height:1.2;white-space:nowrap}",
			".dsc-fact-value{font-size:12px;font-weight:600;line-height:1.35;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-btn-inline{flex:none;width:auto;padding:0 12px;height:28px}",
			".dsc-set-info{margin:18px 0 0;padding:14px 16px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.05)))}",
			".dsc-set-info-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}",
			".dsc-set-info-title{min-width:0}",
			".dsc-star-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 6px;padding:8px 10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff))}",
			".dsc-star-links{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-star-link{color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));text-decoration:none;font-weight:500}",
			".dsc-star-link:hover{text-decoration:underline}",
			".dsc-star-dot{color:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-ver-pill{flex:none;display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 10px;border-radius:13px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:transparent;color:var(--dsw-alias-label-secondary,#646a73);cursor:pointer;font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}",
			".dsc-ver-pill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,#1f2329)}",
			".dsc-ver-pill:disabled{cursor:progress;opacity:.75}",
			".dsc-ver-pill[data-state='update']{border-color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-ver-pill[data-state='installed']{border-color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-ver-pill[data-state='failed']{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e5484d) 45%,transparent);color:var(--dsw-alias-state-error-primary,#e5484d)}",
			".dsc-ver-pill svg{width:12px;height:12px;display:block}",
			".dsc-ver-pill[data-busy='true'] svg{animation:dsc-spin .9s linear infinite}",
			"@keyframes dsc-spin{to{transform:rotate(360deg)}}",
			".dsc-card[data-wide='true']{width:520px;max-width:calc(100vw - 32px)}",
			".dsc-root-embedded{position:static;right:auto;bottom:auto;z-index:auto;flex:1 1 auto;min-height:0;width:100%;overflow:hidden;display:flex;flex-direction:column}",
			".dsc-card[data-embedded='true']{width:100%;max-width:none;max-height:none;flex:1 1 auto;min-height:0;overflow:auto;border:0;border-radius:0;box-shadow:none}",
			".dsc-card[data-embedded='true']>.dsc-head{border-radius:0}",
			".dsc-card[data-embedded='true'][data-wide='true']{width:100%;max-width:none}",
			".dsc-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}",
			".dsc-log{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));display:flex;flex-direction:column;gap:8px}",
			".dsc-log-head{display:flex;align-items:center;justify-content:space-between;gap:8px}",
			".dsc-log-title{font-weight:600}",
			".dsc-log-tools{display:flex;align-items:center;gap:6px;flex:none}",
			".dsc-log-tools .dsc-btn{flex:none;white-space:nowrap}",
			".dsc-log-list{display:flex;flex-direction:column;gap:2px;max-height:190px;overflow:auto}",
			".dsc-log-item{display:flex;align-items:center;gap:8px;width:100%;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left}",
			".dsc-log-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}",
			".dsc-log-item:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:1px}",
			".dsc-log-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-log-meta{flex:none;color:var(--dsw-alias-label-tertiary,#8f959e);font-variant-numeric:tabular-nums}",
			".dsc-log-body{margin:0;max-height:280px;overflow:auto;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.45;white-space:pre-wrap;word-break:break-word}",
			".dsc-log-note{color:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-log-note.dsc-accent{color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)))}",
			".dsc-log-source{flex:none;padding:1px 5px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));color:var(--dsw-alias-label-tertiary,#8f959e);font-size:11px;line-height:1.25}",
			".dsc-check-list{display:flex;flex-direction:column;gap:3px;max-height:240px;overflow:auto;margin-top:6px}",
			".dsc-check{display:flex;align-items:center;gap:8px;min-height:20px;font-size:12px}",
			".dsc-check-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-check-dot[data-status='pass']{background:#2ea44f}",
			".dsc-check-dot[data-status='warn']{background:#d29922}",
			".dsc-check-dot[data-status='fail']{background:#d1242f}",
			".dsc-check-name{flex:none;width:110px;color:var(--dsw-alias-label-secondary,#646a73)}",
			".dsc-check-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}",
			".dsc-check-hint{flex:none;color:#d29922}",
			".dsc-hist-list{display:flex;flex-direction:column;max-height:min(320px,45vh);overflow:auto;margin-top:2px}",
			".dsc-hist{display:flex;align-items:center;gap:8px;padding:4px 0;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.12));font-size:12px}",
			// A button inside an inventory row is an action, not a full-width form control.
			".dsc-hist .dsc-btn,.dsc-hist-group .dsc-log-note .dsc-btn{flex:none;height:28px;padding:0 10px;border-radius:8px;font-size:12px}",
			".dsc-hist-group{padding-bottom:4px}",
			// Replacement suggestions sit under the row they belong to: a quiet
			// block, so a long inventory does not turn into a wall of cards.
			".dsc-alt{display:flex;flex-direction:column;gap:6px;margin:0 0 6px;padding:8px 10px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06));font-size:12px}",
			".dsc-alt-head{color:var(--dsw-alias-label-secondary,#646a73);font-size:11px}",
			".dsc-alt-note{color:var(--dsw-alias-label-tertiary,#8f959e);font-size:11px;line-height:1.5}",
			".dsc-alt-item{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l2,rgba(127,127,127,.18))}",
			".dsc-alt-item:first-of-type{border-top:0;padding-top:0}",
			".dsc-alt-name{font-weight:500;word-break:break-all}",
			".dsc-alt-ver{color:var(--dsw-alias-label-tertiary,#8f959e);font-variant-numeric:tabular-nums}",
			".dsc-alt-actions{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}",
			// Same compact control size the inventory rows use: these are row
			// actions, not form buttons, and the label must not break in two.
			".dsc-alt .dsc-btn{flex:none;height:26px;padding:0 10px;border-radius:8px;font-size:12px;white-space:nowrap;line-height:24px}",
			".dsc-alt .dsc-chip{height:22px;padding:0 8px;border-radius:11px;font-size:11px}",
			".dsc-alt-desc{flex-basis:100%;color:var(--dsw-alias-label-secondary,#646a73);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-alt-why{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--dsw-alias-label-tertiary,#8f959e);font-size:11px}",
			".dsc-hist-group .dsc-log-note{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:2px 0 6px;line-height:1.5}",
			".dsc-hist:first-child{border-top:0}",
			".dsc-hist-time{flex:none;color:var(--dsw-alias-label-tertiary,#8f959e);font-variant-numeric:tabular-nums}",
			".dsc-hist-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}",
			".dsc-hist-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
			".dsc-hist-meta{color:var(--dsw-alias-label-tertiary,#8f959e);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}",
			".dsc-hist-state{flex:none}",
			".dsc-hist-state[data-state='failed']{color:#d1242f}",
			".dsc-hist-state[data-state='cancelled']{color:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-hist-state[data-state='pending']{color:#d29922}",
			".dsc-pin{display:flex;flex-wrap:wrap;align-items:center;gap:6px}",
			".dsc-pin-input{width:96px;height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:var(--dsw-alias-label-primary,#1f2329);font:inherit;font-variant-numeric:tabular-nums}",
			".dsc-pin-input:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:1px}",
			".dsc-pin-select{min-width:150px;max-width:210px;height:28px;padding:0 6px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:var(--dsw-alias-label-primary,#1f2329);font:inherit;font-size:12px}",
			".dsc-notes-body{max-height:360px;overflow:auto;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));display:flex;flex-direction:column;gap:6px}",
			".dsc-notes-h{font-weight:600;font-size:13px;margin-top:2px}",
			".dsc-notes-sub{font-weight:600;font-size:12px;color:var(--dsw-alias-label-secondary,#5f6672);margin-top:4px}",
			".dsc-notes-p{margin:0;font-size:12px;line-height:1.6;white-space:pre-wrap}",
			".dsc-notes-item{font-size:12px;line-height:1.6;padding-left:12px;text-indent:-12px}",
			".dsc-notes-code{margin:0;padding:6px 8px;border-radius:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;white-space:pre-wrap;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16))}",
			".dsc-notes-meta{display:flex;flex-wrap:wrap;align-items:center;gap:10px;font-size:11px;color:var(--dsw-alias-label-tertiary,#8f959e)}",
			".dsc-notes-link{color:var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));text-decoration:none;font-size:11px}",
			".dsc-notes-link:hover{text-decoration:underline}",
			".dsc-time{height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-layer-1,var(--dsw-specific-menu,#ffffff));color:var(--dsw-alias-label-primary,#1f2329);font:inherit;font-variant-numeric:tabular-nums}",
			".dsc-time:focus-visible{outline:2px solid var(--dsc-accent,var(--dsw-accent-strong,var(--dsw-alias-brand-primary,#3b6ef0)));outline-offset:1px}",
		].join("");
		/** Cross-tab signal: every open tab learns the host is going away. */
		const CLOSING_CHANNEL = "dsh-service-panel/closing";

		/** Tell the other open tabs that this host is going away. */
		function broadcastClosing(action) {
			if (typeof BroadcastChannel === "undefined") return;
			let channel = null;
			try {
				channel = new BroadcastChannel(CLOSING_CHANNEL);
				channel.postMessage({ type: "closing", action: action });
			} catch (error) {
				return;
			}
			setTimeout(function () {
				try {
					channel.close();
				} catch (error) {
					// Nothing to do: the message already left.
				}
			}, 0);
		}
		/** Seconds the page stays readable after the host is asked to go away. */
		const CLOSE_SECONDS = 5;
		/** Browser-side preferences: one localStorage key, no host round trip. */
		const PREFS_KEY = "dsh-service-panel/prefs";
		const PREF_DEFAULTS = { closeSeconds: CLOSE_SECONDS, icon: "power", customIcon: "", accent: "dsw", petMenu: true, petOnly: false };
		/** Pet menu items, in the order the pet shows them. */
		const PET_MENU_ITEMS = ["panel", "restart", "stop", "update"];
		/** Each item borrows the label the menu already uses for it. */
		const PET_MENU_LABELS = { panel: "settings.title", restart: "pet.restart", stop: "pet.stop", update: "pet.update" };
		const ICON_NAMES = ["power", "restart", "stop"];
		/** A custom icon is a small data URL: no host round trip, no file left behind. */
		const CUSTOM_ICON_TYPES = ["image/png", "image/jpeg", "image/webp"];
		const CUSTOM_ICON_MAX_BYTES = 512 * 1024;
		const CUSTOM_ICON_MAX_CHARS = 720 * 1024;
		const CUSTOM_ICON_PATTERN = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
		/** dsh-pet publishes its right-click menu through a page-level service. */
		const PET_OWNER = "dsh-service-panel";
		const PET_MENU_PATH = "/dsh-pet-7340/menu/item";
		const PET_EVENTS_PATH = "/dsh-pet-7340/menu/events";
		const PET_CONFIG_PATH = "/dsh-pet-7340/config";
		const PET_BROADCAST_PATH = "/dsh-pet-7340/broadcast";
		/** Which pet the user last clicked, and which result was already spoken. */
		const PET_LAST_KEY = "dsh-service-panel/pet-last";
		const PET_SAY_KEY = "dsh-service-panel/pet-said";
		/**
		 * Refusals that mean "not now" rather than "never": the pet is asleep,
		 * locked by another interaction, or the request never reached the host. The
		 * next status poll tries again inside the freshness window. dsh-pet 0.4
		 * reports a busy pet as "lock-required" (or "lock-lost" for a stale lock),
		 * so older "locked" alone would drop the bubble. Anything else (unknown
		 * pet, invalid body) will fail the same way forever.
		 */
		const PET_TRANSIENT_REASONS = ["network", "unknown", "sleeping", "locked", "lock-required", "lock-lost"];
		const PET_SAY_DURATION_MS = 8000;
		/** Only a restart that just happened is worth announcing. */
		const PET_SAY_FRESH_MS = 90000;
		/** The warning banner appears this long before an armed restart fires. */
		const WARNING_WINDOW_MS = 60000;
		const POSTPONE_MS = 10 * 60 * 1000;
		const PET_RETRY_MS = 5000;
		/** A missing dsh-pet is retried with a growing pause, not every five seconds. */
		const PET_RETRY_MAX_MS = 60000;
		const PET_POLL_MS = 800;
		const PET_LOCAL_POLL_MS = 200;
		const PET_MENU_WAIT_MS = 10000;
		/** A lost host registry is re-registered at most this often. */
		const PET_REREGISTER_MS = 5000;
		/** A registration that never answers must not stall the retry loop. */
		const PET_REGISTER_TIMEOUT_MS = 4000;
		/** "dsw" follows the harness theme; "theme" borrows a theme plugin's accent. */
		const ACCENT_NAMES = ["dsw", "theme"];
		/** Subscribers re-render both surfaces when a preference changes. */
		const prefsListeners = new Set();
		/** Public repo of this plugin: where a star and an issue both land. */
		const REPO_URL = "https://github.com/nirvana9797/dsh-service-panel";
		const ISSUE_URL = REPO_URL + "/issues/new";

		function notifyPrefs(next) {
			for (const listener of Array.from(prefsListeners)) {
				try {
					listener(next);
				} catch (error) {
					// One broken subscriber must not stop the rest.
				}
			}
		}

		/** Clamp a stored or typed countdown into the range the panel offers. */
		function clampSeconds(value) {
			const number = Math.round(Number(value));
			if (!Number.isFinite(number)) return PREF_DEFAULTS.closeSeconds;
			return Math.min(30, Math.max(1, number));
		}

		function normalizeCustomIcon(value) {
			if (typeof value !== "string" || value.length === 0 || value.length > CUSTOM_ICON_MAX_CHARS) return "";
			return CUSTOM_ICON_PATTERN.test(value) ? value : "";
		}

		/** A missing item is on: older preferences had no per-item choice. */
		function normalizePetMenuItems(raw) {
			const source = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
			const items = {};
			for (const name of PET_MENU_ITEMS) items[name] = source[name] !== false;
			return items;
		}

		function hasPetMenuItem(items) {
			for (const name of PET_MENU_ITEMS) {
				if (items[name] === true) return true;
			}
			return false;
		}

		function normalizePrefs(raw) {
			const source = raw !== null && typeof raw === "object" ? raw : {};
			const customIcon = normalizeCustomIcon(source.customIcon);
			const petMenu = source.petMenu !== false;
			const petMenuItems = normalizePetMenuItems(source.petMenuItems);
			const icon = source.icon === "custom"
				? (customIcon === "" ? PREF_DEFAULTS.icon : "custom")
				: (ICON_NAMES.indexOf(source.icon) === -1 ? PREF_DEFAULTS.icon : source.icon);
			return {
				closeSeconds: clampSeconds(source.closeSeconds),
				icon: icon,
				customIcon: customIcon,
				accent: ACCENT_NAMES.indexOf(source.accent) === -1 ? PREF_DEFAULTS.accent : source.accent,
				petMenu: petMenu,
				petMenuItems: petMenuItems,
				// The intent survives the master switch: turning the pet menu off
				// must not silently forget "open from the pet only", or turning it
				// back on leaves the corner button visible against the user's wish.
				// An empty item selection still clears it, because then no menu exists.
				petOnly: hasPetMenuItem(petMenuItems) && source.petOnly === true
			};
		}

		function readPrefs() {
			try {
				if (typeof localStorage === "undefined") return normalizePrefs(null);
				const raw = localStorage.getItem(PREFS_KEY);
				if (raw === null || raw === "") return normalizePrefs(null);
				return normalizePrefs(JSON.parse(raw));
			} catch (error) {
				return normalizePrefs(null);
			}
		}

		function savePrefs(patch) {
			const current = readPrefs();
			const merged = Object.assign({}, current, patch || {});
			// The item map is the one nested field: a patch that names a single item
			// must not reset the others to their defaults.
			if (patch && typeof patch === "object" && patch.petMenuItems !== null && typeof patch.petMenuItems === "object") {
				merged.petMenuItems = Object.assign({}, current.petMenuItems, patch.petMenuItems);
			}
			const next = normalizePrefs(merged);
			try {
				if (typeof localStorage !== "undefined") localStorage.setItem(PREFS_KEY, JSON.stringify(next));
			} catch (error) {
				// A browser that refuses storage still gets the value for this session.
			}
			notifyPrefs(next);
			return next;
		}

		function petApiFrom(props) {
			try {
				const ctx = props && props.petCtx;
				if (!ctx || typeof ctx.get !== "function") return null;
				const api = ctx.get("petApi7340");
				return api && typeof api.menuEvents === "function" ? api : null;
			} catch (error) {
				return null;
			}
		}

		/**
		 * Whether this page carries a dsh-pet client at all. The page-level service
		 * is authoritative once dsh-pet has loaded; before that (or on an older pet)
		 * the boot manifest names every client bundle, so a profile without dsh-pet
		 * skips the route probe instead of logging a failed POST on every load.
		 */
		function petInstalledOnPage(props) {
			if (petApiFrom(props) !== null) return true;
			try {
				const boot = typeof globalThis !== "undefined" ? globalThis.__DSH_BOOT__ : undefined;
				const entries = boot && Array.isArray(boot.entries) ? boot.entries : null;
				if (entries === null) return true;
				return entries.some(function (row) {
					if (!row || typeof row !== "object") return false;
					if (row.id === "dsh-pet") return true;
					return typeof row.url === "string" && /(?:^|[,\/])dsh-pet\/client\.js(?:\?|&|$)/.test(row.url);
				});
			} catch (error) {
				return true;
			}
		}

		async function registerPetMenu(labels) {
			if (typeof fetch !== "function") return false;
			const abort = typeof AbortController === "function" ? new AbortController() : null;
			const timer = abort === null ? null : setTimeout(function () { abort.abort(); }, PET_REGISTER_TIMEOUT_MS);
			try {
				const response = await fetch(PET_MENU_PATH, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ owner: PET_OWNER, labels: labels, target: "web" }),
					signal: abort === null ? undefined : abort.signal
				});
				if (!response || response.ok !== true) return false;
				let result = null;
				try {
					result = await response.json();
				} catch (error) {
					if (abort !== null && abort.signal.aborted) return false;
					// A 200 without a JSON body still means the route accepted the menu.
				}
				return !result || result.ok !== false;
			} catch (error) {
				return false;
			} finally {
				if (timer !== null) clearTimeout(timer);
			}
		}

		/** Every clicked label in a batch; reading the events consumes all marks. */
		function clickedPetLabels(events) {
			const labels = Object.keys(events);
			const clicked = [];
			for (let i = 0; i < labels.length; i += 1) {
				const mark = events[labels[i]];
				if (mark !== null && mark !== undefined) clicked.push({ label: labels[i], petId: mark });
			}
			return clicked;
		}

		/** Remove this panel's menu from the host registry (best effort). */
		async function clearPetMenu() {
			if (typeof fetch !== "function") return false;
			try {
				const response = await fetch(PET_MENU_PATH + "?owner=" + encodeURIComponent(PET_OWNER), { method: "DELETE" });
				return !!(response && response.ok === true);
			} catch (error) {
				return false;
			}
		}

		/**
		 * Make the pet say one line through dsh-pet's broadcast route. The pet id
		 * is required: prefer the pet whose menu the user last clicked, then the
		 * page snapshot, then the configured pets. The host requires ?surface=;
		 * `any` covers web, desktop, both and hidden pets. Returns whether the
		 * bubble was accepted so the caller only records a delivered result.
		 */
		async function petSay(text, api) {
			if (typeof fetch !== "function") return { ok: false, reason: "fetch-unavailable", permanent: true };
			const abort = typeof AbortController === "function" ? new AbortController() : null;
			const timer = abort === null ? null : setTimeout(function () { abort.abort(); }, PET_REGISTER_TIMEOUT_MS);
			try {
				const candidates = [];
				const seen = {};
				function add(id) {
					if (typeof id !== "string" || id === "" || seen[id] === true) return;
					seen[id] = true;
					candidates.push(id);
				}
				try {
					if (typeof localStorage !== "undefined") add(localStorage.getItem(PET_LAST_KEY));
				} catch (error) {
					/* storage is optional */
				}
				if (api && typeof api.getState === "function") {
					try {
						const snapshot = api.getState();
						const pets = snapshot && snapshot.pets && typeof snapshot.pets === "object" ? Object.keys(snapshot.pets) : [];
						for (let i = 0; i < pets.length; i += 1) add(pets[i]);
					} catch (error) {
						/* page snapshot is optional */
					}
				}
				let configIds = null;
				async function loadConfigIds() {
					if (configIds !== null) return configIds;
					configIds = [];
					try {
						const response = await fetch(PET_CONFIG_PATH, abort === null ? undefined : { signal: abort.signal });
						if (!response || response.ok !== true) return configIds;
						const config = await response.json();
						if (config && typeof config === "object") {
							const entries = Object.keys(config).map(function (key) { return config[key]; });
							for (let i = 0; i < entries.length; i += 1) {
								const pets = entries[i] && Array.isArray(entries[i].pets) ? entries[i].pets : [];
								for (let j = 0; j < pets.length; j += 1) {
									if (pets[j] && typeof pets[j].id === "string" && pets[j].id !== "") configIds.push(pets[j].id);
								}
							}
						}
					} catch (error) {
						/* no config */
					}
					return configIds;
				}
				if (candidates.length === 0) {
					const ids = await loadConfigIds();
					for (let i = 0; i < ids.length; i += 1) add(ids[i]);
				}
				if (candidates.length === 0) return { ok: false, reason: "no-pet", permanent: true };
				let index = 0;
				let lastReason = "no-pet";
				while (index < candidates.length) {
					const petId = candidates[index];
					index += 1;
					const init = {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ text: text, duration: PET_SAY_DURATION_MS })
					};
					if (abort !== null) init.signal = abort.signal;
					let response = null;
					let result = null;
					try {
						response = await fetch(PET_BROADCAST_PATH + "?pet=" + encodeURIComponent(petId) + "&surface=any", init);
						if (response && response.ok === true) {
							try { result = await response.json(); } catch (error) { result = null; }
						}
					} catch (error) {
						return { ok: false, reason: "network", permanent: false };
					}
					if (response && response.ok === true && (!result || result.ok !== false)) return { ok: true };
					const reason = result && typeof result.reason === "string"
						? result.reason
						: (response && response.ok === true ? "unknown" : "http-" + (response ? response.status : "error"));
					lastReason = reason;
					if (reason === "unknown-pet") {
						if (configIds === null) {
							const ids = await loadConfigIds();
							for (let i = 0; i < ids.length; i += 1) add(ids[i]);
						}
						continue;
					}
					if (PET_TRANSIENT_REASONS.indexOf(reason) !== -1 || reason.indexOf("http-") === 0) {
						return { ok: false, reason: reason, permanent: false };
					}
					return { ok: false, reason: reason, permanent: true };
				}
				return { ok: false, reason: lastReason, permanent: true };
			} finally {
				if (timer !== null) clearTimeout(timer);
			}
		}

		/** Read one uploaded image into the localStorage-sized data URL the panel accepts. */
		function readCustomIcon(file, done) {
			if (!file || typeof file !== "object") {
				done({ ok: false, key: "settings.icon.invalid" });
				return;
			}
			const type = typeof file.type === "string" ? file.type.toLowerCase() : "";
			if (CUSTOM_ICON_TYPES.indexOf(type) === -1) {
				done({ ok: false, key: "settings.icon.type" });
				return;
			}
			if (typeof file.size !== "number" || file.size <= 0 || file.size > CUSTOM_ICON_MAX_BYTES) {
				done({ ok: false, key: "settings.icon.tooLarge" });
				return;
			}
			if (typeof FileReader === "undefined") {
				done({ ok: false, key: "settings.icon.readFailed" });
				return;
			}
			let reader = null;
			try {
				reader = new FileReader();
			} catch (error) {
				done({ ok: false, key: "settings.icon.readFailed" });
				return;
			}
			let settled = false;
			function finish(result) {
				if (settled) return;
				settled = true;
				done(result);
			}
			reader.onload = function () {
				const data = typeof reader.result === "string" ? reader.result : "";
				if (normalizeCustomIcon(data) === "") {
					finish({ ok: false, key: "settings.icon.invalid" });
					return;
				}
				finish({ ok: true, dataUrl: data });
			};
			reader.onerror = function () { finish({ ok: false, key: "settings.icon.readFailed" }); };
			reader.onabort = function () { finish({ ok: false, key: "settings.icon.readFailed" }); };
			try {
				reader.readAsDataURL(file);
			} catch (error) {
				finish({ ok: false, key: "settings.icon.readFailed" });
			}
		}
		/**
		 * Theme plugins that repaint the page through packaged CSS instead of a
		 * custom property, so their accent has to be known up front. dsh-claude-style
		 * marks the body with data-dsh-claude-style and hard-codes #d97757.
		 */
		const THEME_SKINS = [{ attr: "data-dsh-claude-style", accent: "#d97757" }];
		/** Custom properties a theme plugin may publish; the first non-empty one wins. */
		const THEME_ACCENT_VARS = ["--we-accent", "--dsh-accent", "--theme-accent", "--claude-accent"];

		/** The nodes a skin may mark or paint: the html element, the body, the app root. */
		function themeAnchorNodes() {
			const nodes = [];
			if (typeof document === "undefined") return nodes;
			for (const node of [document.documentElement, document.body]) {
				if (node) nodes.push(node);
			}
			try {
				const root = typeof document.getElementById === "function" ? document.getElementById("root") : null;
				if (root) nodes.push(root);
			} catch (error) {
				// No id lookup on this document: the html and body nodes are enough.
			}
			return nodes;
		}

		/**
		 * The accent the current theme paints with, or null when nothing is detected.
		 *
		 * Read order: a known skin attribute on any anchor node (a skin may mark the
		 * html element, the body or the app root), then a custom property the theme
		 * publishes (dsh-plugin-wallpaper-engine sets --we-accent). Anything
		 * unreadable returns null so the caller keeps the harness accent.
		 */
		function readThemeAccent() {
			try {
				const nodes = themeAnchorNodes();
				if (nodes.length === 0) return null;
				for (const skin of THEME_SKINS) {
					for (const node of nodes) {
						if (typeof node.hasAttribute === "function" && node.hasAttribute(skin.attr)) return skin.accent;
					}
				}
				if (typeof getComputedStyle !== "function") return null;
				for (const node of nodes) {
					const view = getComputedStyle(node);
					if (view === null || typeof view.getPropertyValue !== "function") continue;
					for (const name of THEME_ACCENT_VARS) {
						const value = String(view.getPropertyValue(name) || "").trim();
						if (value !== "") return value;
					}
				}
			} catch (error) {
				// A theme we cannot read simply leaves the harness accent in place.
			}
			return null;
		}

		/** The inline style that repaints our accent, or null to keep the theme's. */
		function accentStyleFor(prefs, accent) {
			if (!prefs || prefs.accent !== "theme" || accent === null || accent === undefined || accent === "") return null;
			return { "--dsc-accent": accent };
		}

		/** Follow the active theme's accent, re-reading whenever the theme repaints. */
		function useThemeAccent() {
			// Lazy initialiser: readThemeAccent() walks three nodes and calls
			// getComputedStyle, and useState(fn()) would do that on every render —
			// a forced style flush on each keystroke of the settings page.
			const [accent, setAccent] = react.useState(readThemeAccent);
			react.useEffect(function () {
				function refresh() {
					setAccent(readThemeAccent());
				}
				refresh();
				if (typeof MutationObserver !== "function" || typeof document === "undefined") return undefined;
				const observer = new MutationObserver(refresh);
				const filter = ["class", "style", "data-dsh-claude-style", "data-theme"];
				for (const node of themeAnchorNodes()) {
					try {
						observer.observe(node, { attributes: true, attributeFilter: filter });
					} catch (error) {
						// One unobservable node does not stop the others from reporting.
					}
				}
				return function () { observer.disconnect(); };
			}, []);
			return accent;
		}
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
				"tip.scheduledRestart": "定时重启 · {time}",
				"tip.scheduledStop": "定时关闭 · {time}",
				"tip.scheduledStopIdle": "任务全部结束后自动关闭",
				"row.status": "状态",
				"row.port": "端口",
				"row.pid": "PID",
				"row.uptime": "已运行",
				"row.memory": "内存",
				"row.cpu": "CPU",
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
				"action.updateRestartWarn": "仍要更新并重启",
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
				"msg.compatChecking": "正在检查已安装插件的兼容性…",
				"msg.compatOk": "已检查 {count} 个已安装插件，未发现与 {version} 的兼容性问题。",
				"msg.compatWarning": "发现 {count} 个已安装插件可能不兼容 {version}：",
				"msg.compatHint": "继续更新可能使这些插件无法加载；更新后请检查并按需升级或重新安装。",
				"msg.compatFailed": "无法检查已安装插件的兼容性：{detail}。你仍可选择继续更新。",
				"msg.compatUnreadable": "已安装插件的版本信息无法读取，未能检查兼容性。你仍可选择继续更新。",
				"msg.compatSkipped": "另有 {n} 个插件无法读取版本信息，未纳入检查。",
				"compat.disabled": "已禁用",
				"msg.restarting": "正在请求重启…",
				"msg.stopping": "正在关闭服务…",
				"msg.cancelling": "正在取消定时关闭…",
				"msg.restartStarted": "重启已开始：后台会重新拉起服务，并自动打开带新 token 的页面（本页可关闭）。",
				"msg.updateRestartStarted": "正在更新到 {version} 并重启：完成后会自动打开带新 token 的页面（本页可关闭）。",
				"msg.stopped": "服务已关闭，可以关闭此页面。",
				"msg.confirmRestartNote": "重启会结束当前宿主进程：此页面随后失效，新页面会自动打开并回到当前位置。",
				"msg.confirmStopNote": "关闭会结束当前宿主进程：此页面随后失效，之后需要手动重新启动 DSH。",
				"msg.closingRestart": "重启已开始，页面将在 {n} 秒后失效",
				"msg.closingStop": "服务正在关闭，页面将在 {n} 秒后失效",
				"msg.peerClosing": "另一个标签页正在结束服务，本页也会失效（{n} 秒后）",
				"msg.closeBlocked": "浏览器拒绝了自动关闭，请手动关闭此标签页（{shortcut}）。",
				"action.closeTab": "关闭此页面",
				"action.stayOpen": "留在此页",
				"hint.closeTab": "浏览器可能拒绝脚本关闭标签页，这时请手动关闭（{shortcut}）",
				"dead.restartTitle": "服务正在重启",
				"dead.stopTitle": "服务已关闭",
				"dead.restartText": "旧页面已失效；服务就绪后会自动打开新页面并回到你原来的位置。若长时间没有出现，请查看下面的助手日志。",
				"dead.stopText": "服务已关闭，本页不再可用；重新启动 DSH 后请用启动日志里的新地址打开。",
				"dead.log": "助手日志：{path}",
				"msg.opFailed": "操作失败：{detail}",
				"msg.unknown": "未知错误",
				"msg.blocked": "有 {n} 个任务正在进行，已拒绝该操作",
				"msg.safetyNote": "有任务进行中，重启与关闭默认被拒绝",
				"msg.stopScheduled": "已安排在 {when} 关闭服务",
				"msg.stopWhenIdle": "任务全部结束后会自动关闭服务",
				"msg.stopCancelled": "已取消定时关闭",
				"msg.stopDeferred": "定时关闭已取消：到点时还有任务在运行",
				"msg.hostPending": "另一个标签页已发起重启或关闭，操作暂时锁定",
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
				"lastRestart.duration": "用时 {value}",
				"lastRestart.trigger.manual": "手动",
				"lastRestart.trigger.watchdog": "看门狗",
				"lastRestart.trigger.schedule": "定时",
				"lastRestart.unit.ms": "{n} 毫秒",
				"lastRestart.unit.s": "{n} 秒",
				"lastRestart.unit.min": "{m} 分 {s} 秒",
				"diag.updateFailed": "更新没有装上，可手动执行 npm install 后再重启",
				"diag.oldProcessStuck": "旧进程没有释放端口，请先结束占用端口的进程",
				"diag.launchPathChanged": "记录的 node 或入口路径已不存在，请重装 harness",
				"diag.workingDirectoryMissing": "记录的启动目录已不存在，请从有效目录启动",
				"diag.relaunchFailed": "重启助手没能拉起服务，请手动启动并查看日志",
				"diag.outcomeUnknown": "重启没有留下可用日志，请确认服务状态",
				"diag.restartFailed": "上次重启没有完成，请查看日志",
				"diag.updateRolledBack": "更新没有起来，已自动回滚到上一个版本",
				"diag.rollbackFailed": "更新没有起来，回滚也失败了，请手动装回上一个版本",
				"settings.title": "服务控制",
				"sidebar.desc": "重启 / 关闭服务，检查与安装更新",
				"pet.restart": "重启服务",
				"pet.stop": "停止服务",
				"pet.update": "检查更新",
				"warn.restartSoon": "将在 {n} 秒后自动重启",
				"warn.restartSoonNow": "即将自动重启",
				"action.postpone": "推迟 10 分钟",
				"msg.postponed": "已推迟到 {time}",
				"tip.restartSoon": "即将重启 · {n} 秒",
				"pet.sayRestarted": "重启好了，用时 {duration}",
				"pet.sayRestartedPlain": "重启好了",
				"pet.sayRestartFailed": "重启没成功，点开面板看看",
				"settings.sub": "这些偏好只保存在当前浏览器；倒计时作用于本页在重启后的保留时间。",
				"settings.autostart.name": "登录时自动启动",
				"settings.autostart.desc": "登录后自动以当前命令启动 DSH，只写入当前用户的一个启动项文件。",
				"settings.autostart.desc.cmd": "登录后自动以当前命令启动 DSH。只写入启动文件夹里的一个 dsh-service-panel.cmd，不改注册表、不建计划任务。",
				"settings.autostart.desc.plist": "登录后自动以当前命令启动 DSH。只写入 ~/Library/LaunchAgents 里的一个 LaunchAgent plist，不建系统服务、不改系统设置。",
				"settings.autostart.desc.desktop": "登录后自动以当前命令启动 DSH。只写入 ~/.config/autostart 里的一个 .desktop 启动项，仅对支持 XDG 自启动的桌面会话生效。",
				"settings.autostart.browser.name": "启动时打开浏览器",
				"settings.autostart.browser.desc": "关闭后开机启动只运行服务，不自动打开 DSH 页面。",
				"settings.autostart.on": "已开启",
				"settings.autostart.off": "已关闭",
				"settings.autostart.unsupported": "当前平台不支持",
				"settings.autostart.failed": "无法修改开机自启动：{detail}",
				"settings.autostart.reading": "读取中…",
				"settings.autostart.unknown": "状态未知，点击重试",
				"settings.closeSeconds.name": "重启页面倒计时",
				"settings.closeSeconds.desc": "重启成功后本页保留的秒数，到点后卡片提示页面已失效。",
				"settings.closeSeconds.unit": "秒",
				"settings.icon.name": "图标样式",
				"settings.icon.desc": "右下角服务控制按钮显示的图标。",
				"settings.icon.hint": "可选内置图标，或上传一张图片作为图标（PNG / WebP / JPEG，建议 128×128，最大 512 KB）。",
				"settings.icon.custom": "自定义",
				"settings.icon.upload": "上传图标",
				"settings.icon.replace": "更换图标",
				"settings.icon.reset": "恢复默认",
				"settings.icon.saved": "图标已更新",
				"settings.icon.cleared": "已恢复默认图标",
				"settings.icon.type": "仅支持 PNG、WebP 或 JPEG 图片",
				"settings.icon.tooLarge": "图片不能超过 512 KB",
				"settings.icon.invalid": "无法读取这张图片，请换一张",
				"settings.icon.readFailed": "读取图片失败，请重试",
				"settings.pet.menu.name": "桌面宠物菜单",
				"settings.pet.menu.desc": "在桌面宠物（dsh-pet）的右键菜单里加入服务控制项，下面可逐项选择要显示哪些；重启 / 停止会先打开面板请你确认，不会直接执行。",
				"settings.pet.menu.hint": "需要安装并启用 dsh-pet；未检测到桌宠时不会注册。",
				"settings.pet.items.name": "显示的菜单项",
				"settings.pet.items.desc": "关闭某一项后，该菜单项不再注册；顺序固定，重启 / 停止仍然需要二次确认。",
				"settings.pet.items.empty": "四项都关闭时不会注册桌宠菜单，「只从桌面宠物菜单打开」也已自动关闭。",
				"settings.pet.only.name": "只从桌面宠物菜单打开",
				"settings.pet.only.desc": "隐藏右下角按钮；只有桌宠菜单注册成功后才隐藏，注册失败或桌宠消失会自动恢复，总开关关闭期间暂不生效、重新打开后仍按这个选择。",
				"icon.power": "电源",
				"icon.restart": "重启",
				"icon.stop": "停止",
				"settings.accent.name": "图标颜色",
				"settings.accent.desc": "跟随当前主题，或借用主题插件（Claude Style、壁纸引擎）的主色。",
				"settings.accent.none": "未检测到",
				"accent.dsw": "跟随主题",
				"accent.theme": "跟随插件",
				"settings.logs.name": "日志目录",
				"settings.logs.desc": "打开宿主写日志的目录，排查启动或重启问题时先看这里。",
				"settings.logs.action": "打开目录",
				"settings.logs.opening": "打开中…",
				"settings.logs.opened": "已打开日志目录",
				"settings.logs.failed": "打开失败：{detail}",
				"settings.diagnostics.name": "诊断信息",
				"settings.diagnostics.desc": "把版本、运行状态、资源占用和最近的重启记录整理成一段文本，方便贴到 issue 里。",
				"settings.diagnostics.action": "复制诊断信息",
				"settings.diagnostics.copying": "复制中…",
				"settings.diagnostics.copied": "已复制（{chars} 字符）",
				"settings.diagnostics.failed": "复制失败：{detail}",
				"settings.readFailed": "读取开机自启动状态失败：{detail}",
				"settings.retry": "重试",
				"settings.version.name": "运行信息",
				"settings.version.desc": "当前宿主版本与运行参数，来自服务控制的状态接口。",
				"settings.check.action": "检查更新",
				"settings.check.checking": "检查中…",
				"settings.check.current": "已是最新版本（{version}）",
				"settings.check.available": "发现新版本 {from} → {to}，可在服务卡片里「更新并重启」",
				"settings.check.failed": "检查更新失败：{detail}",
				"settings.star.ask": "点个 Star ⭐",
				"settings.star.issueAsk": "遇到问题？",
				"settings.star.issue": "提 issue ↗",
				"settings.plugin.action": "检查更新",
				"settings.plugin.checking": "检查中…",
				"settings.plugin.current": "插件已是最新版本（{version}）",
				"settings.plugin.pillAria": "检查插件更新",
				"settings.plugin.pillCurrent": "已是最新 v{version}",
				"settings.plugin.pillUpdate": "v{from} → v{to}",
				"settings.plugin.pillFailed": "检查失败",
				"settings.plugin.available": "插件有新版本 {from} → {to}，点击版本胶囊更新，装完重启一次即可生效",
				"settings.plugin.failed": "检查插件更新失败：{detail}",
				"settings.plugin.pillConfirm": "确认更新到 v{to}",
				"settings.plugin.pillRestart": "重启更新 v{version}",
				"settings.plugin.pillUpdating": "更新中…",
				"settings.plugin.pillRestarting": "重启中…",
				"settings.plugin.confirmHint": "再点一次确认安装 {to}",
				"settings.plugin.confirmNote": "再点一次版本胶囊确认安装 {from} → {to}，装完重启一次生效",
				"settings.plugin.confirmNo": "取消",
				"settings.plugin.updating": "正在安装 {version}…",
				"settings.plugin.installed": "插件 {version} 已安装，重启 DSH 后生效",
				"settings.plugin.restartNow": "立即重启",
				"settings.plugin.restarting": "正在重启 DSH…",
				"settings.plugin.restartHint": "点击重启 DSH 并加载新版本",
				"settings.plugin.updateFailed": "更新插件失败：{detail}",
				"settings.plugin.restartFailed": "重启失败：{detail}",
				"fact.version": "版本",
				"fact.node": "Node",
				"fact.port": "端口",
				"fact.pid": "PID",
				"fact.uptime": "已运行",
				"fact.profile": "配置",
				"uptime.hm": "{h} 小时 {m} 分",
				"uptime.ms": "{m} 分 {s} 秒",
				"uptime.s": "{s} 秒",
				"schedule.later": "定时重启",
				"schedule.pick": "多久之后重启？",
				"schedule.min": "{n} 分钟后",
				"schedule.hour": "1 小时后",
				"schedule.cancel": "取消定时重启",
				"schedule.armed": "已安排 {time} 重启",
				"schedule.cancelled": "定时重启已取消：到点时还有任务在运行",
				"schedule.cancelDone": "已取消定时重启",
				"schedule.custom": "自定义分钟",
				"schedule.apply": "确定",
				"schedule.customInvalid": "请输入 1 到 60 之间的分钟数",
				"schedule.recurring": "定时重启计划",
				"recurring.name": "每天或每周定时重启",
				"recurring.desc": "到点自动重启服务。计划保存在宿主上，重启后依然有效；到点时还有任务在运行会自动跳过。",
				"recurring.daily": "每天",
				"recurring.weekly": "每周",
				"recurring.at": "时间",
				"recurring.apply": "应用",
				"recurring.clear": "清除计划",
				"recurring.saved": "已设置：{when}",
				"recurring.cleared": "已清除定时重启计划",
				"recurring.next": "下次 {time}",
				"recurring.failed": "设置失败：{detail}",
				"recurring.invalid": "请填写 24 小时制的时间，例如 03:30",
				"weekday.sun": "周日",
				"weekday.mon": "周一",
				"weekday.tue": "周二",
				"weekday.wed": "周三",
				"weekday.thu": "周四",
				"weekday.fri": "周五",
				"weekday.sat": "周六",
				"bundle.action": "导出诊断包",
				"bundle.exporting": "打包中…",
				"bundle.saved": "已保存 {name}（{size}）",
				"bundle.unsupported": "这个浏览器不能直接下载；诊断包已经写在宿主上：{path}",
				"bundle.failed": "导出失败：{detail}",
				"log.title": "日志",
				"log.open": "查看日志",
				"log.openAll": "日志文件",
				"log.desc": "宿主启动日志与最近的重启日志",
				"log.empty": "没有可显示的日志文件",
				"log.loading": "读取中…",
				"log.failed": "读取失败：{detail}",
				"log.truncated": "只显示最后 {size}",
				"log.refresh": "刷新",
				"log.copy": "复制",
				"log.copied": "已复制 {chars} 字符",
				"log.copyFailed": "复制失败：{detail}",
				"log.back": "返回列表",
				"log.source.harness": "宿主",
				"log.source.restart": "重启",
				"selfCheck.title": "自检",
				"selfCheck.open": "运行自检",
				"selfCheck.again": "重新检查",
				"selfCheck.running": "检查中…",
				"selfCheck.failed": "自检失败：{detail}",
				"selfCheck.summary.ok": "全部正常",
				"selfCheck.summary.issues": "{fail} 项异常、{warn} 项注意",
				"selfCheck.status.pass": "正常",
				"selfCheck.status.warn": "注意",
				"selfCheck.status.fail": "异常",
				"selfCheck.node": "Node 版本",
				"selfCheck.node-binary": "node 可执行文件",
				"selfCheck.helper": "重启助手",
				"selfCheck.state-dir": "状态目录",
				"selfCheck.logs-dir": "宿主日志目录",
				"selfCheck.port": "监听端口",
				"selfCheck.history": "重启历史",
				"selfCheck.prefs": "更新偏好",
				"selfCheck.disk": "磁盘空间",
				"selfCheck.files": "{n} 个文件",
				"selfCheck.records": "{n} 条记录",
				"selfCheck.free": "剩余 {size}",
				"selfCheck.err.missing": "不存在",
				"selfCheck.err.too-old": "低于要求的 v{minimum}",
				"selfCheck.err.range": "不在要求的版本范围内（{minimum}）",
				"selfCheck.err.no-origin": "拿不到访问地址",
				"selfCheck.err.corrupt": "文件损坏，已回落默认值",
				"selfCheck.err.no-space": "空间不足，装不下更新",
				"selfCheck.err.low-space": "空间偏低",
				"selfCheck.err.unsupported": "当前平台不支持",
				"selfCheck.err.unreadable": "读不出容量",
				"selfCheck.err.unparsable": "版本号无法识别",
				"selfCheck.err.failed": "探测失败",
				"history.title": "历史",
				"history.open": "查看历史",
				"history.loading": "读取中…",
				"history.empty": "还没有重启记录",
				"history.failed": "读取失败：{detail}",
				"history.filter.all": "全部",
				"history.filter.ok": "成功",
				"history.filter.failed": "失败",
				"history.filter.cancelled": "取消",
				"history.summary": "共 {total} 次 · 失败 {failed} · 平均 {avg}",
				"history.summary.none": "共 {total} 次",
				"history.action.restart": "重启",
				"history.action.stop": "停止",
				"history.due": "到点 {time}",
				"history.outcome.relaunched": "成功",
				"history.outcome.stopped": "已停止",
				"history.outcome.failed": "失败",
				"history.outcome.cancelled": "已取消",
				"history.outcome.unknown": "结果未知",
				"history.outcome.pending": "进行中",
				"history.trigger.manual": "手动",
				"history.trigger.watchdog": "看门狗",
				"history.trigger.schedule": "定时",
				"history.copy": "复制 JSON",
				"history.copied": "已复制 {n} 条记录",
				"history.copyFailed": "复制失败：{detail}",
				"history.seconds": "{n} 秒",
				"pluginCompat.title": "插件兼容性",
				"pluginCompat.open": "查看兼容性",
				"pluginCompat.desc": "按目标版本列出所有已安装插件的声明范围",
				"pluginCompat.target": "目标版本",
				"pluginCompat.choice.host": "当前运行 {version}",
				"pluginCompat.choice.latest": "最新 {version}",
				"pluginCompat.choice.custom": "自定义版本…",
				"pluginCompat.check": "检查",
				"pluginCompat.checking": "检查中…",
				"pluginCompat.onlyIncompatible": "仅看不兼容",
				"pluginCompat.summary": "共 {n} 个插件，其中 {bad} 个不兼容，{unreadable} 个无法读取",
				"pluginCompat.invalidVersion": "目标版本不合法：{version}，请填写形如 0.3.0 的完整版本号",
				"pluginCompat.versionUnknown": "读不到当前 DSH 版本，请填写目标版本后再检查",
				"pluginCompat.loading": "读取插件兼容性…",
				"pluginCompat.failed": "兼容性检查失败：{detail}",
				"pluginCompat.empty": "没有符合当前筛选的插件",
				"pluginCompat.version.unknown": "版本未知",
				"pluginCompat.disabled": "已禁用",
				"pluginCompat.requirements.none": "无版本声明",
				"pluginCompat.requirements.many": "{n} 个依赖",
				"pluginCompat.requirements.more": "另有 {n} 组",
				"pluginCompat.status.ok": "兼容",
				"pluginCompat.status.incompatible": "不兼容",
				"pluginCompat.status.undeclared": "未声明",
				"pluginCompat.undeclaredRange": "未声明版本要求（按全版本兼容处理）",
				"pluginCompat.rollback": "回退",
				"pluginCompat.rollbackPlanning": "正在查找可回退的版本…",
				"pluginCompat.rollbackNone": "没有找到兼容当前 DSH 的版本，无法回退",
				"pluginCompat.rollbackCurrent": "当前安装的就是兼容这个 DSH 的最新版本，不需要回退",
				"pluginCompat.rollbackConfirm": "把 {name} 从 {from} 回退到 {version}？",
				"pluginCompat.rollbackApply": "确认回退",
				"pluginCompat.rollbackCancel": "取消",
				"pluginCompat.rollbackApplying": "回退中…",
				"pluginCompat.rollbackDone": "已回退到 {version}，重启 DSH 后生效",
				"pluginCompat.rollbackFailed": "回退失败：{detail}",
				"pluginCompat.reasonUnpublished": "这个插件没有发布到当前使用的 npm 源",
				"pluginCompat.reasonRegistry": "读不到 npm 上的版本信息（网络或源不可用）",
				"pluginCompat.reasonTimeout": "问 npm 太慢，已停止查找；稍后重试或先检查网络",
				"pluginCompat.reasonVersionUnknown": "读不到当前 DSH 版本，无法判断兼容性",
				"pluginCompat.reasonInvalidVersion": "目标版本不合法",
				"pluginCompat.reasonInvalidName": "插件名不合法",
			"pluginCompat.alt.action": "找替代",
			"pluginCompat.alt.all": "为 {n} 个不兼容插件找替代",
			"pluginCompat.alt.loading": "正在按关键词搜索相似的插件…",
			"pluginCompat.alt.searching": "搜索中…",
			"pluginCompat.alt.failed": "搜索替代插件失败：{detail}",
			"pluginCompat.alt.none": "没有找到既相似、又兼容 {version} 的插件；可以到插件市场用关键词「{query}」手动搜索",
			"pluginCompat.alt.degraded.noQuery": "这个插件没有关键词，也提取不出版本无关的名称，无法生成搜索条件",
			"pluginCompat.alt.degraded.registry": "npm 搜索不可用（{code}），只比对了已安装的插件",
			"pluginCompat.alt.header": "替代建议（目标 {version}）",
			"pluginCompat.alt.searched": "比对 {n} 个搜索结果",
			"pluginCompat.alt.installed": "已安装",
			"pluginCompat.alt.compatible": "兼容 {version}",
			"pluginCompat.alt.pinned": "最新版不兼容，装 {version}",
			"pluginCompat.alt.undeclared": "未声明版本范围，按兼容处理",
			"pluginCompat.alt.copy": "复制安装命令",
			"pluginCompat.alt.copied": "已复制：{command}",
			"pluginCompat.alt.copyFailed": "复制失败，请手动复制：{command}",
			"pluginCompat.alt.reasonKeyword": "关键词 {words}",
			"pluginCompat.alt.reasonName": "名称相近",
			"pluginCompat.alt.reasonDesc": "描述相近",
			"pluginCompat.alt.open": "查看",
				"notes.title": "更新内容",
				"notes.open": "查看更新内容",
				"notes.loading": "读取中…",
				"notes.failed": "读不到更新内容：{detail}",
				"notes.empty": "没有可显示的版本",
				"notes.noBody": "这个版本没有正文",
				"notes.rateLimited": "GitHub 的匿名请求额度已用完，请稍后再试",
				"notes.refresh": "刷新",
				"notes.onlyNewer": "只看比当前新的版本",
				"notes.noNewer": "当前已经是最新版本，没有更新的版本",
				"notes.current": "当前",
				"notes.latest": "最新",
				"notes.prerelease": "预览版",
				"notes.stable": "正式版",
				"notes.published": "发布于 {date}",
				"notes.compare": "完整对比",
				"notes.source": "在 GitHub 上查看",
				"notes.lang.zh": "中文",
				"notes.lang.en": "English",
				"notes.summary": "共 {n} 个版本",
				"pluginCompat.status.unreadable": "无法读取",
				"pluginVersion.plan": "生成版本方案",
				"pluginVersion.planning": "生成中…",
				"pluginVersion.title": "版本方案",
				"pluginVersion.verdict.safe": "所有插件都兼容该目标版本",
				"pluginVersion.verdict.actionable": "{n} 个插件可以切换到兼容版本",
				"pluginVersion.verdict.blocked": "{n} 个插件没有兼容版本，切过去会加载失败",
				"pluginVersion.verdict.partial": "部分插件无法判断，请看列表",
				"pluginVersion.status.ok": "无需改动",
				"pluginVersion.status.undeclared": "无版本声明",
				"pluginVersion.status.rollback": "可回退",
				"pluginVersion.status.upgrade": "可升级",
				"pluginVersion.status.blocked": "无兼容版本",
				"pluginVersion.status.unpublished": "未发布",
				"pluginVersion.status.unknown": "查询失败",
				"pluginVersion.status.unreadable": "无法读取",
				"pluginVersion.installed": "当前 {version}",
				"pluginVersion.best": "建议 {version}",
				"pluginVersion.latest": "最新 {version}",
				"pluginVersion.deprecated": "已废弃",
				"pluginVersion.pick": "{name} 的目标版本",
				"pluginVersion.switch": "切换",
				"pluginVersion.confirm": "把 {name} 切换到 {version}？这会写入 profile，重启 DSH 后才生效。",
				"pluginVersion.confirmYes": "确认切换",
				"pluginVersion.confirmNo": "取消",
				"pluginVersion.applying": "切换中…",
				"pluginVersion.applied": "已切换到 {version}，重启 DSH 后生效",
				"pluginVersion.applyFailed": "切换失败：{detail}",
				"pluginVersion.hostOutdated": "面板宿主仍在运行旧代码，请点面板上的「重启服务」后再试",
				"pluginVersion.incompatible": "该版本不接受当前 DSH：{detail}",
				"pluginVersion.confirmRequired": "这次切换没有确认，已取消",
				"pluginVersion.none": "没有任何发布版本接受该 DSH 版本",
				"pluginVersion.afterUpgrade": "这个版本要等 DSH 升到目标版本后才能装，现在切换会被拒绝",
				"pluginVersion.now": "现在可装 {version}",
				"pluginVersion.empty": "所有插件都兼容该目标版本",
				"pluginVersion.restartHint": "版本已改，重启 DSH 后新版本才会加载",
				"pluginVersion.noManager": "这个宿主没有暴露插件管理器，无法生成方案",
				"pluginVersion.failed": "生成版本方案失败：{detail}",
				"pluginVersion.loading": "查询每个插件的可用版本…",
				"update.channel": "更新通道",
				"update.channelDesc": "检查更新时问 npm 哪个标签",
				"update.pin": "锁定版本",
				"update.pinDesc": "填了就只认这个版本，不再跟随通道",
				"update.pinApply": "应用",
				"update.pinClear": "清除",
				"update.pinActive": "已锁定 {version}",
				"update.pinInvalid": "版本号格式不对",
				"update.saved": "已保存",
				"update.saveFailed": "保存失败：{detail}",
				"rollback.action": "回滚到 {version}",
				"rollback.confirm": "确认回滚到 {version}",
				"rollback.desc": "上一个版本是 {version}，装它并重启",
				"rollback.started": "正在回滚到 {version}，重启后生效",
				"rollback.failed": "回滚失败：{detail}"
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
				"tip.scheduledRestart": "Restart scheduled · {time}",
				"tip.scheduledStop": "Stop scheduled · {time}",
				"tip.scheduledStopIdle": "Stops once all work finishes",
				"row.status": "Status",
				"row.port": "Port",
				"row.pid": "PID",
				"row.uptime": "Uptime",
				"row.memory": "Memory",
				"row.cpu": "CPU",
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
				"action.updateRestartWarn": "Update and restart anyway",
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
				"msg.compatChecking": "Checking installed plugins for compatibility…",
				"msg.compatOk": "Checked {count} installed plugin(s); no compatibility issue with {version} was found.",
				"msg.compatWarning": "{count} installed plugin(s) may not be compatible with {version}:",
				"msg.compatHint": "Continuing may prevent these plugins from loading; check and update or reinstall them after the upgrade.",
				"msg.compatFailed": "Could not check installed plugin compatibility: {detail}. You can still continue.",
				"msg.compatUnreadable": "The installed plugin versions could not be read, so compatibility was not checked. You can still continue.",
				"msg.compatSkipped": "{n} more plugin(s) had no readable version and were not checked.",
				"compat.disabled": "disabled",
				"msg.restarting": "Requesting a restart…",
				"msg.stopping": "Stopping the service…",
				"msg.cancelling": "Cancelling the scheduled stop…",
				"msg.restartStarted": "Restart started: the service relaunches in the background and opens a page with a fresh token (this page can be closed).",
				"msg.updateRestartStarted": "Updating to {version} and restarting: the service relaunches in the background and opens a page with a fresh token (this page can be closed).",
				"msg.stopped": "Service stopped. You can close this page.",
				"msg.confirmRestartNote": "A restart ends the current host process, so this page stops working right after; a fresh page opens on the same view.",
				"msg.confirmStopNote": "Stopping ends the current host process, so this page stops working right after; you have to start DSH again by hand.",
				"msg.closingRestart": "Restart started; this page stops working in {n}s",
				"msg.closingStop": "Stopping the service; this page stops working in {n}s",
				"msg.peerClosing": "Another tab is ending the service, so this page stops working too ({n}s)",
				"msg.closeBlocked": "The browser refused to close the tab; please close it yourself ({shortcut}).",
				"action.closeTab": "Close this page",
				"action.stayOpen": "Stay on this page",
				"hint.closeTab": "Browsers may refuse a scripted close; close the tab yourself ({shortcut}) if nothing happens",
				"dead.restartTitle": "Service is restarting",
				"dead.stopTitle": "Service stopped",
				"dead.restartText": "This page is no longer live. A fresh page should open on the view you were on once the service is ready. If it does not appear, check the helper log below.",
				"dead.stopText": "The service is stopped, so this page is no longer usable. Start DSH again and open the new address from its startup log.",
				"dead.log": "Helper log: {path}",
				"msg.opFailed": "Action failed: {detail}",
				"msg.unknown": "Unknown error",
				"msg.blocked": "{n} task(s) still running, so this action was refused",
				"msg.safetyNote": "Work is running, so restart and stop are refused by default",
				"msg.stopScheduled": "The service stops at {when}",
				"msg.stopWhenIdle": "The service stops as soon as its work is finished",
				"msg.stopCancelled": "Scheduled stop cancelled",
				"msg.stopDeferred": "Scheduled stop cancelled: work was still running when it was due",
				"msg.hostPending": "Another tab already asked the service to restart or stop, so actions are locked for now",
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
				"lastRestart.duration": "took {value}",
				"lastRestart.trigger.manual": "manual",
				"lastRestart.trigger.watchdog": "watchdog",
				"lastRestart.trigger.schedule": "scheduled",
				"lastRestart.unit.ms": "{n} ms",
				"lastRestart.unit.s": "{n} s",
				"lastRestart.unit.min": "{m}m {s}s",
				"diag.updateFailed": "The update did not install; run npm install by hand, then restart",
				"diag.oldProcessStuck": "The old process kept its port; end whatever holds the port first",
				"diag.launchPathChanged": "The recorded node binary or entry is gone; reinstall the harness",
				"diag.workingDirectoryMissing": "The recorded working directory is gone; start from an existing one",
				"diag.relaunchFailed": "The helper could not start the service; start it by hand and read the log",
				"diag.outcomeUnknown": "The restart left no usable log; check whether the service is running",
				"diag.restartFailed": "The last restart did not complete; read the helper log",
				"diag.updateRolledBack": "The update did not start, so the previous version was restored",
				"diag.rollbackFailed": "The update did not start and the previous version could not be restored; install it by hand",
				"settings.title": "Service control",
				"sidebar.desc": "Restart / stop the service, check and install updates",
				"pet.restart": "Restart service",
				"pet.stop": "Stop service",
				"pet.update": "Check for updates",
				"warn.restartSoon": "Auto-restart in {n}s",
				"warn.restartSoonNow": "Auto-restarting now",
				"action.postpone": "Postpone 10 min",
				"msg.postponed": "Postponed to {time}",
				"tip.restartSoon": "Restarting in {n}s",
				"pet.sayRestarted": "Restart done in {duration}",
				"pet.sayRestartedPlain": "Restart done",
				"pet.sayRestartFailed": "Restart failed — open the panel to check",
				"settings.sub": "These preferences stay in this browser; the countdown is how long this page survives a restart.",
				"settings.autostart.name": "Start at login",
				"settings.autostart.desc": "Launches DSH with the current command at login; writes one startup entry file in your own profile.",
				"settings.autostart.desc.cmd": "Launches DSH with the current command at login. Writes one dsh-service-panel.cmd into the Startup folder: no registry key, no scheduled task.",
				"settings.autostart.desc.plist": "Launches DSH with the current command at login. Writes one LaunchAgent plist into ~/Library/LaunchAgents: no system daemon, no system settings changed.",
				"settings.autostart.desc.desktop": "Launches DSH with the current command at login. Writes one .desktop entry into ~/.config/autostart; only desktop sessions that honour XDG autostart act on it.",
				"settings.autostart.browser.name": "Open the browser on start",
				"settings.autostart.browser.desc": "When off, login starts the service without opening the DSH page.",
				"settings.autostart.on": "On",
				"settings.autostart.off": "Off",
				"settings.autostart.unsupported": "Not supported on this platform",
				"settings.autostart.failed": "Could not change autostart: {detail}",
				"settings.autostart.reading": "Reading…",
				"settings.autostart.unknown": "Unknown, click to retry",
				"settings.closeSeconds.name": "Restart page countdown",
				"settings.closeSeconds.desc": "Seconds this page stays up after a restart, before the card reports it is gone.",
				"settings.closeSeconds.unit": "s",
				"settings.icon.name": "Icon",
				"settings.icon.desc": "Glyph shown on the service control button in the corner.",
				"settings.icon.hint": "Pick a built-in glyph, or upload an image (PNG / WebP / JPEG, 128×128 recommended, up to 512 KB).",
				"settings.icon.custom": "Custom",
				"settings.icon.upload": "Upload icon",
				"settings.icon.replace": "Replace icon",
				"settings.icon.reset": "Reset to default",
				"settings.icon.saved": "Icon updated",
				"settings.icon.cleared": "Default icon restored",
				"settings.icon.type": "Only PNG, WebP or JPEG images are supported",
				"settings.icon.tooLarge": "The image must be 512 KB or smaller",
				"settings.icon.invalid": "That image could not be read — try another one",
				"settings.icon.readFailed": "Could not read the image — please try again",
				"settings.pet.menu.name": "Desktop pet menu",
				"settings.pet.menu.desc": "Adds service control items to the desktop pet (dsh-pet) context menu; choose below which ones to show. Restart / stop open the panel for confirmation instead of running directly.",
				"settings.pet.menu.hint": "Requires dsh-pet to be installed and enabled; nothing is registered when no pet is detected.",
				"settings.pet.items.name": "Visible items",
				"settings.pet.items.desc": "Turning an item off stops registering it; the order is fixed and restart / stop still need a second confirmation.",
				"settings.pet.items.empty": "With all four off the pet menu is not registered, and “Open from the pet menu only” is turned off too.",
				"settings.pet.only.name": "Open from the pet menu only",
				"settings.pet.only.desc": "Hides the corner button once the pet menu is really registered. A failed registration or a vanished pet brings it back; turning the menu off suspends the choice instead of forgetting it.",
				"icon.power": "Power",
				"icon.restart": "Restart",
				"icon.stop": "Stop",
				"settings.accent.name": "Icon colour",
				"settings.accent.desc": "Follow the harness theme, or borrow the accent of a theme plugin (Claude Style, Wallpaper Engine).",
				"settings.accent.none": "Not detected",
				"accent.dsw": "Theme",
				"accent.theme": "Plugin",
				"settings.logs.name": "Log folder",
				"settings.logs.desc": "Open the folder where the host writes its logs — the first place to look when startup or restart misbehaves.",
				"settings.logs.action": "Open folder",
				"settings.logs.opening": "Opening…",
				"settings.logs.opened": "Log folder opened",
				"settings.logs.failed": "Could not open: {detail}",
				"settings.diagnostics.name": "Diagnostics",
				"settings.diagnostics.desc": "Bundles versions, runtime state, resource use and recent restart history into text you can paste into an issue.",
				"settings.diagnostics.action": "Copy diagnostics",
				"settings.diagnostics.copying": "Copying…",
				"settings.diagnostics.copied": "Copied ({chars} characters)",
				"settings.diagnostics.failed": "Could not copy: {detail}",
				"settings.readFailed": "Could not read the autostart state: {detail}",
				"settings.retry": "retry",
				"settings.version.name": "Running build",
				"settings.version.desc": "The harness version and runtime facts this page is talking to.",
				"settings.check.action": "Check for updates",
				"settings.check.checking": "Checking…",
				"settings.check.current": "Up to date ({version})",
				"settings.check.available": "New version {from} → {to}: use “Update and restart” in the service card",
				"settings.check.failed": "Could not check for updates: {detail}",
				"settings.star.ask": "Star this repo ⭐",
				"settings.star.issueAsk": "Found a bug?",
				"settings.star.issue": "Open an issue ↗",
				"settings.plugin.action": "Check",
				"settings.plugin.checking": "Checking…",
				"settings.plugin.current": "Plugin is up to date ({version})",
				"settings.plugin.pillAria": "Check the plugin for updates",
				"settings.plugin.pillCurrent": "Up to date · v{version}",
				"settings.plugin.pillUpdate": "v{from} → v{to}",
				"settings.plugin.pillFailed": "Check failed",
				"settings.plugin.available": "Plugin {from} → {to}: click the version pill to update, then restart once",
				"settings.plugin.failed": "Could not check the plugin for updates: {detail}",
				"settings.plugin.pillConfirm": "Confirm update to v{to}",
				"settings.plugin.pillRestart": "Restart · v{version}",
				"settings.plugin.pillUpdating": "Updating…",
				"settings.plugin.pillRestarting": "Restarting…",
				"settings.plugin.confirmHint": "Click again to install {to}",
				"settings.plugin.confirmNote": "Click the version pill again to install {from} → {to}, then restart once",
				"settings.plugin.confirmNo": "Cancel",
				"settings.plugin.updating": "Installing {version}…",
				"settings.plugin.installed": "Plugin {version} is installed; restart DSH to load it",
				"settings.plugin.restartNow": "Restart now",
				"settings.plugin.restarting": "Restarting DSH…",
				"settings.plugin.restartHint": "Click to restart DSH and load the new version",
				"settings.plugin.updateFailed": "Could not update the plugin: {detail}",
				"settings.plugin.restartFailed": "Could not restart: {detail}",
				"fact.version": "Version",
				"fact.node": "Node",
				"fact.port": "Port",
				"fact.pid": "PID",
				"fact.uptime": "Uptime",
				"fact.profile": "Profile",
				"uptime.hm": "{h}h {m}m",
				"uptime.ms": "{m}m {s}s",
				"uptime.s": "{s}s",
				"schedule.later": "Restart later",
				"schedule.pick": "Restart after?",
				"schedule.min": "in {n} min",
				"schedule.hour": "in 1 hour",
				"schedule.cancel": "Cancel scheduled restart",
				"schedule.armed": "Restart armed for {time}",
				"schedule.cancelled": "scheduled restart cancelled: work was still running",
				"schedule.cancelDone": "scheduled restart cancelled",
				"schedule.custom": "Custom minutes",
				"schedule.apply": "Set",
				"schedule.customInvalid": "Enter a number of minutes from 1 to 60",
				"schedule.recurring": "Recurring restart",
				"recurring.name": "Restart every day or every week",
				"recurring.desc": "Restart the service at a fixed time. The plan lives on the host, so it survives restarts; it is skipped while work is still running.",
				"recurring.daily": "Every day",
				"recurring.weekly": "Every week",
				"recurring.at": "Time",
				"recurring.apply": "Apply",
				"recurring.clear": "Clear plan",
				"recurring.saved": "Set: {when}",
				"recurring.cleared": "The recurring restart was cleared",
				"recurring.next": "Next {time}",
				"recurring.failed": "Could not set it: {detail}",
				"recurring.invalid": "Enter a 24-hour time such as 03:30",
				"weekday.sun": "Sun",
				"weekday.mon": "Mon",
				"weekday.tue": "Tue",
				"weekday.wed": "Wed",
				"weekday.thu": "Thu",
				"weekday.fri": "Fri",
				"weekday.sat": "Sat",
				"bundle.action": "Export bundle",
				"bundle.exporting": "Packing…",
				"bundle.saved": "Saved {name} ({size})",
				"bundle.unsupported": "This browser cannot download files; the bundle is on the host at {path}",
				"bundle.failed": "Could not export: {detail}",
				"log.title": "Logs",
				"log.open": "View log",
				"log.openAll": "Log files",
				"log.desc": "Harness startup logs and recent restart logs",
				"log.empty": "No log files to show",
				"log.loading": "Reading…",
				"log.failed": "Could not read it: {detail}",
				"log.truncated": "showing the last {size}",
				"log.refresh": "Refresh",
				"log.copy": "Copy",
				"log.copied": "Copied {chars} characters",
				"log.copyFailed": "Could not copy: {detail}",
				"log.back": "Back to list",
				"log.source.harness": "Harness",
				"log.source.restart": "Restart",
				"selfCheck.title": "Self check",
				"selfCheck.open": "Run self check",
				"selfCheck.again": "Check again",
				"selfCheck.running": "Checking…",
				"selfCheck.failed": "Self check failed: {detail}",
				"selfCheck.summary.ok": "Everything is in order",
				"selfCheck.summary.issues": "{fail} failed, {warn} to look at",
				"selfCheck.status.pass": "OK",
				"selfCheck.status.warn": "Warn",
				"selfCheck.status.fail": "Fail",
				"selfCheck.node": "Node version",
				"selfCheck.node-binary": "node binary",
				"selfCheck.helper": "Restart helper",
				"selfCheck.state-dir": "State directory",
				"selfCheck.logs-dir": "Harness logs",
				"selfCheck.port": "Listening port",
				"selfCheck.history": "Restart history",
				"selfCheck.prefs": "Update prefs",
				"selfCheck.disk": "Disk space",
				"selfCheck.files": "{n} file(s)",
				"selfCheck.records": "{n} record(s)",
				"selfCheck.free": "{size} free",
				"selfCheck.err.missing": "missing",
				"selfCheck.err.too-old": "older than the required v{minimum}",
				"selfCheck.err.range": "outside the required version range ({minimum})",
				"selfCheck.err.no-origin": "no advertised address",
				"selfCheck.err.corrupt": "corrupt file, defaults are in use",
				"selfCheck.err.no-space": "not enough space for an update",
				"selfCheck.err.low-space": "space is low",
				"selfCheck.err.unsupported": "not supported on this platform",
				"selfCheck.err.unreadable": "size cannot be read",
				"selfCheck.err.unparsable": "unreadable version",
				"selfCheck.err.failed": "probe failed",
				"history.title": "History",
				"history.open": "View history",
				"history.loading": "Reading…",
				"history.empty": "No restarts recorded yet",
				"history.failed": "Could not read: {detail}",
				"history.filter.all": "All",
				"history.filter.ok": "Succeeded",
				"history.filter.failed": "Failed",
				"history.filter.cancelled": "Cancelled",
				"history.summary": "{total} total · {failed} failed · {avg} average",
				"history.summary.none": "{total} total",
				"history.action.restart": "Restart",
				"history.action.stop": "Stop",
				"history.due": "due {time}",
				"history.outcome.relaunched": "Succeeded",
				"history.outcome.stopped": "Stopped",
				"history.outcome.failed": "Failed",
				"history.outcome.cancelled": "Cancelled",
				"history.outcome.unknown": "Unknown",
				"history.outcome.pending": "In progress",
				"history.trigger.manual": "manual",
				"history.trigger.watchdog": "watchdog",
				"history.trigger.schedule": "scheduled",
				"history.copy": "Copy JSON",
				"history.copied": "Copied {n} record(s)",
				"history.copyFailed": "Copy failed: {detail}",
				"history.seconds": "{n}s",
				"pluginCompat.title": "Plugin compatibility",
				"pluginCompat.open": "Check compatibility",
				"pluginCompat.desc": "List every installed plugin and its declared range for the target version",
				"pluginCompat.target": "Target version",
				"pluginCompat.choice.host": "Running {version}",
				"pluginCompat.choice.latest": "Latest {version}",
				"pluginCompat.choice.custom": "Custom version…",
				"pluginCompat.check": "Check",
				"pluginCompat.checking": "Checking…",
				"pluginCompat.onlyIncompatible": "Incompatible only",
				"pluginCompat.summary": "{n} plugins, {bad} incompatible, {unreadable} unreadable",
				"pluginCompat.invalidVersion": "Invalid target version: {version} — use a full version like 0.3.0",
				"pluginCompat.versionUnknown": "The running dsh version could not be read; enter a target version",
				"pluginCompat.loading": "Reading plugin compatibility…",
				"pluginCompat.failed": "Compatibility check failed: {detail}",
				"pluginCompat.empty": "No plugins match the current filter",
				"pluginCompat.version.unknown": "unknown version",
				"pluginCompat.disabled": "disabled",
				"pluginCompat.requirements.none": "no declared range",
				"pluginCompat.requirements.many": "{n} dependencies",
				"pluginCompat.requirements.more": "{n} more groups",
				"pluginCompat.status.ok": "compatible",
				"pluginCompat.status.incompatible": "incompatible",
				"pluginCompat.status.undeclared": "undeclared",
				"pluginCompat.undeclaredRange": "no version requirement declared (compatible with every version)",
				"pluginCompat.rollback": "Roll back",
				"pluginCompat.rollbackPlanning": "Looking for an older release that still fits…",
				"pluginCompat.rollbackNone": "No release of this plugin accepts the running dsh, so it cannot be rolled back",
				"pluginCompat.rollbackCurrent": "The installed release is already the newest one that accepts this dsh, so nothing needs rolling back",
				"pluginCompat.rollbackConfirm": "Roll {name} back from {from} to {version}?",
				"pluginCompat.rollbackApply": "Confirm",
				"pluginCompat.rollbackCancel": "Cancel",
				"pluginCompat.rollbackApplying": "Rolling back…",
				"pluginCompat.rollbackDone": "Rolled back to {version}; restart dsh to load it",
				"pluginCompat.rollbackFailed": "Rollback failed: {detail}",
				"pluginCompat.reasonUnpublished": "this plugin is not published on the registry in use",
				"pluginCompat.reasonRegistry": "the versions on npm could not be read (network or registry unavailable)",
				"pluginCompat.reasonTimeout": "npm was too slow, so the lookup stopped; try again later or check the network",
				"pluginCompat.reasonVersionUnknown": "the running dsh version could not be read",
				"pluginCompat.reasonInvalidVersion": "the target version is not valid",
				"pluginCompat.reasonInvalidName": "the plugin name is not valid",
			"pluginCompat.alt.action": "Find a replacement",
			"pluginCompat.alt.all": "Find replacements for {n} plugin(s)",
			"pluginCompat.alt.loading": "Searching the registry for similar plugins…",
			"pluginCompat.alt.searching": "Searching…",
			"pluginCompat.alt.failed": "Replacement search failed: {detail}",
			"pluginCompat.alt.none": "No plugin that is both similar and compatible with {version} was found; search the plugin market for \"{query}\" instead",
			"pluginCompat.alt.degraded.noQuery": "this plugin has no keywords and no usable name, so there is nothing to search for",
			"pluginCompat.alt.degraded.registry": "npm search is unavailable ({code}); only installed plugins were compared",
			"pluginCompat.alt.header": "Suggested replacements (target {version})",
			"pluginCompat.alt.searched": "compared {n} search results",
			"pluginCompat.alt.installed": "installed",
			"pluginCompat.alt.compatible": "fits {version}",
			"pluginCompat.alt.pinned": "latest does not fit; install {version}",
			"pluginCompat.alt.undeclared": "no declared range; treated as compatible",
			"pluginCompat.alt.copy": "Copy install command",
			"pluginCompat.alt.copied": "Copied: {command}",
			"pluginCompat.alt.copyFailed": "Copy failed; copy manually: {command}",
			"pluginCompat.alt.reasonKeyword": "keywords {words}",
			"pluginCompat.alt.reasonName": "similar name",
			"pluginCompat.alt.reasonDesc": "similar description",
			"pluginCompat.alt.open": "Open",
				"notes.title": "Release notes",
				"notes.open": "View release notes",
				"notes.loading": "Loading…",
				"notes.failed": "The release notes could not be read: {detail}",
				"notes.empty": "No version to show",
				"notes.noBody": "This release has no body",
				"notes.rateLimited": "GitHub has used up its anonymous request budget; try again later",
				"notes.refresh": "Refresh",
				"notes.onlyNewer": "Only versions newer than this one",
				"notes.noNewer": "This is the newest version",
				"notes.current": "current",
				"notes.latest": "latest",
				"notes.prerelease": "prerelease",
				"notes.stable": "stable",
				"notes.published": "published {date}",
				"notes.compare": "Full diff",
				"notes.source": "View on GitHub",
				"notes.lang.zh": "中文",
				"notes.lang.en": "English",
				"notes.summary": "{n} versions",
				"pluginCompat.status.unreadable": "unreadable",
				"pluginVersion.plan": "Plan versions",
				"pluginVersion.planning": "Planning…",
				"pluginVersion.title": "Version plan",
				"pluginVersion.verdict.safe": "Every plugin accepts that target",
				"pluginVersion.verdict.actionable": "{n} plugin(s) can move to a compatible version",
				"pluginVersion.verdict.blocked": "{n} plugin(s) have no compatible version and would fail to load",
				"pluginVersion.verdict.partial": "Some plugins could not be judged; see the list",
				"pluginVersion.status.ok": "no change",
				"pluginVersion.status.undeclared": "undeclared",
				"pluginVersion.status.rollback": "roll back",
				"pluginVersion.status.upgrade": "upgrade",
				"pluginVersion.status.blocked": "no compatible version",
				"pluginVersion.status.unpublished": "not published",
				"pluginVersion.status.unknown": "lookup failed",
				"pluginVersion.status.unreadable": "unreadable",
				"pluginVersion.installed": "now {version}",
				"pluginVersion.best": "suggested {version}",
				"pluginVersion.latest": "latest {version}",
				"pluginVersion.deprecated": "deprecated",
				"pluginVersion.pick": "target version for {name}",
				"pluginVersion.switch": "Switch",
				"pluginVersion.confirm": "Move {name} to {version}? This writes to the profile and only takes effect after a dsh restart.",
				"pluginVersion.confirmYes": "Switch it",
				"pluginVersion.confirmNo": "Cancel",
				"pluginVersion.applying": "Switching…",
				"pluginVersion.applied": "Switched to {version}; takes effect after a dsh restart",
				"pluginVersion.applyFailed": "Switch failed: {detail}",
				"pluginVersion.hostOutdated": "The panel host is still running older code — click Restart service, then try again",
				"pluginVersion.incompatible": "That version does not accept this dsh: {detail}",
				"pluginVersion.confirmRequired": "The switch was not confirmed, so nothing changed",
				"pluginVersion.none": "No published release accepts this dsh version",
				"pluginVersion.afterUpgrade": "This release only works once dsh reaches the target, so switching now would be refused",
				"pluginVersion.now": "{version} installs now",
				"pluginVersion.empty": "Every plugin accepts that target",
				"pluginVersion.restartHint": "Versions changed; restart dsh to load them",
				"pluginVersion.noManager": "This host does not expose the plugin manager, so no plan can be built",
				"pluginVersion.failed": "Building the version plan failed: {detail}",
				"pluginVersion.loading": "Looking up the published versions of each plugin…",
				"update.channel": "Update channel",
				"update.channelDesc": "which npm tag the update check asks for",
				"update.pin": "Pin a version",
				"update.pinDesc": "when set, only this exact version is compared",
				"update.pinApply": "Apply",
				"update.pinClear": "Clear",
				"update.pinActive": "pinned to {version}",
				"update.pinInvalid": "that is not a version",
				"update.saved": "Saved",
				"update.saveFailed": "Could not save: {detail}",
				"rollback.action": "Roll back to {version}",
				"rollback.confirm": "Confirm rollback to {version}",
				"rollback.desc": "the previous version was {version}; install it and restart",
				"rollback.started": "rolling back to {version}; it applies after the restart",
				"rollback.failed": "could not roll back: {detail}"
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
		const RPC_TIMEOUT_DEFAULT_MS = 20000;
		/**
		 * Per-endpoint budgets, sized to what the host itself allows. A timeout
		 * shorter than the host's own worst case aborts a request the host would
		 * still finish, so the panel reports a failure that never happened (and a
		 * retry loads the registry twice).
		 *
		 *   check-update / check-plugin-update   npm view, 90s host timeout
		 *   plugin-self-update / -version-apply  install, 180s host timeout
		 *   harness-notes                        9s fetch + 18s child fallback
		 *   plugin-alternatives                  a search plus packument reads
		 *   plugin-version-plan                  20s packument budget + npm walk
		 *   plugin-version-resolve               packument plus the npm walk
		 */
		const RPC_TIMEOUT_MS = {
			"check-update": 100000,
			"check-plugin-update": 100000,
			"plugin-self-update": 210000,
			"plugin-version-apply": 210000,
			"harness-notes": 60000,
			"plugin-alternatives": 150000,
			"plugin-version-plan": 180000,
			"plugin-version-resolve": 150000
		};

		/** Loopback-only unary RPC: {type, rpcId, method, payload} -> {type, rpcId, result}. */
		async function rpc(method, payload) {
			const rpcId = typeof crypto !== "undefined" && crypto.randomUUID
				? crypto.randomUUID()
				: String(Date.now()) + "-" + Math.random().toString(36).slice(2);
			const init = {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					type: "client-request",
					rpcId: rpcId,
					method: method,
					payload: payload === undefined ? {} : payload
				})
			};
			// A half-dead host must not leave the panel stuck in a busy state forever.
			// Every endpoint whose host path can legitimately take longer has its own
			// budget above; everything else is local and fast. An old WebView without
			// AbortSignal.timeout keeps the old behaviour.
			try {
				if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
					init.signal = AbortSignal.timeout(RPC_TIMEOUT_MS[method] || RPC_TIMEOUT_DEFAULT_MS);
				}
			} catch (error) {
				/* no timeout support */
			}
			const response = await fetch(ENDPOINT + "/" + method, init);
			if (response.status === 404) {
				// The host's RPC seam answers 404 for an endpoint it does not know.
				// Return it as a shaped result, not a throw, so every caller's
				// "host is running older code" branch still applies.
				return {
					ok: false,
					error: {
						code: "unknown-endpoint",
						message: "the host does not serve /dsh-service-panel/" + method + "; it may be running older code",
						details: {}
					}
				};
			}
			if (!response.ok) throw new Error("HTTP " + response.status);
			const full = await response.json();
			if (!full || !full.result) throw new Error("empty response");
			return full.result;
		}

		/** The browser clipboard, or null when this page has none (old WebView). */
		function clipboardApi() {
			try {
				if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") return navigator.clipboard;
				if (typeof window !== "undefined" && window.navigator && window.navigator.clipboard && typeof window.navigator.clipboard.writeText === "function") return window.navigator.clipboard;
			} catch {
				/* inaccessible clipboard */
			}
			return null;
		}

		/**
		 * Copy text. The async clipboard is tried first, then a hidden textarea:
		 * writeText() rejects when the window is not focused, which is exactly the
		 * state of a desktop app after a dialog steals focus, and losing the copy
		 * there would look like the button does nothing.
		 */
		function writeClipboard(text) {
			const clip = clipboardApi();
			if (clip === null) return legacyCopy(text);
			return clip.writeText(text).catch(function () { return legacyCopy(text); });
		}

		function legacyCopy(text) {
			return new Promise(function (resolve, reject) {
				let area = null;
				try {
					if (typeof document === "undefined" || typeof document.createElement !== "function" || !document.body || typeof document.body.appendChild !== "function") {
						reject(new Error("clipboard unavailable"));
						return;
					}
					area = document.createElement("textarea");
					area.value = text;
					area.setAttribute("readonly", "");
					area.style.position = "fixed";
					area.style.top = "-1000px";
					area.style.opacity = "0";
					document.body.appendChild(area);
					if (typeof area.select === "function") area.select();
					const copied = typeof document.execCommand === "function" && document.execCommand("copy");
					document.body.removeChild(area);
					area = null;
					if (!copied) {
						reject(new Error("the browser refused the copy"));
						return;
					}
					resolve();
				} catch (error) {
					if (area !== null && document && document.body && typeof document.body.removeChild === "function") {
						try { document.body.removeChild(area); } catch { /* already gone */ }
					}
					reject(error);
				}
			});
		}
		//#endregion
		/**
		 * Hand a base64 payload to the browser as a download. Returns false when this
		 * page cannot download (no Blob, no object URL, no DOM), so the caller points
		 * at the copy the host already wrote instead of failing silently.
		 */
		function saveBase64File(name, base64) {
		try {
		if (typeof base64 !== "string" || base64 === "") return false;
		if (typeof atob !== "function" || typeof Blob !== "function") return false;
		if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
		if (typeof document === "undefined" || typeof document.createElement !== "function") return false;
		if (!document.body || typeof document.body.appendChild !== "function") return false;
		const binary = atob(base64);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = name;
		anchor.style.display = "none";
		document.body.appendChild(anchor);
		anchor.click();
		document.body.removeChild(anchor);
		// Revoking the object URL in the same tick can abort a download the
		// browser has only just started; a few seconds of slack keeps the export.
		setTimeout(function () { try { URL.revokeObjectURL(url); } catch (ignored) { /* already gone */ } }, 5000);
		return true;
		} catch (error) {
		return false;
		}
		}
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
			// An element value (inline action buttons) must not become the tooltip:
			// String(reactElement) would paint "[object Object]" on hover.
			const fallback = typeof value === "string" || typeof value === "number" ? value : undefined;
			return h("div", { className: "dsc-row" },
				h("span", { className: "dsc-label" }, label),
				h("span", { className: "dsc-value", title: title === undefined ? fallback : title }, value));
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
		 * Clock for a list that can span days: today shows only the time, an
		 * older entry keeps its date, so a three-day-old record is not read as
		 * something that just happened.
		 */
		function stampText(value) {
			const at = Date.parse(value);
			if (!Number.isFinite(at)) return "-";
			const date = new Date(at);
			const pad = function (part) {
				return part < 10 ? "0" + part : String(part);
			};
			const now = new Date();
			const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
			if (sameDay) return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
			return pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
		}

		/** Byte count as MB / GB, the two units a user can act on. */
		function bytesText(value) {
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "-";
			const mb = value / (1024 * 1024);
			if (mb >= 1024) return Math.round((mb / 1024) * 10) / 10 + " GB";
			return (mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10) + " MB";
		}

		/** Byte count for a log file: a small log must not read as "0 MB". */
		function logBytesText(value) {
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "-";
			if (value < 1024) return value + " B";
			if (value < 1024 * 1024) return Math.round((value / 1024) * 10) / 10 + " KB";
			return Math.round((value / (1024 * 1024)) * 10) / 10 + " MB";
		}

		/** CPU percentage with one decimal, or "-" when the host did not report it. */
		function percentText(value) {
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "-";
			return Math.round(value * 10) / 10 + "%";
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
		function PowerIcon(props) {
			// Without a size the stylesheet drives the glyph (corner button, chips);
			// a host that asks for an explicit size (a sidebar tab icon) gets one.
			const size = props && typeof props.size === "number" && props.size > 0 ? props.size : undefined;
			return h("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" },
				h("path", { d: "M12 3v9" }),
				h("path", { d: "M6.6 6.6a7.5 7.5 0 1 0 10.8 0" }));
		}

		/** Minus glyph: the collapse affordance, drawn rather than typed so it stays crisp. */
		function MinusIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" },
				h("path", { d: "M5 12h14" }));
		}

		/** Restart glyph: a circular arrow, the same idea as the action it names. */
		function RestartIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" },
				h("path", { d: "M3.5 12a8.5 8.5 0 1 1 2.9 6.4" }),
				h("path", { d: "M3 18.5V13h5.5" }));
		}

		/** Stop glyph: a rounded square. */
		function StopIcon() {
			return h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinejoin: "round" },
				h("rect", { x: 5, y: 5, width: 14, height: 14, rx: 3 }));
		}

		/** The glyph each preference name stands for. */
		const ICONS = { power: PowerIcon, restart: RestartIcon, stop: StopIcon };

		/**
		 * Log browser for the two folders the host is willing to read.
		 *
		 * The host hands out ids, never paths: the list comes from list-logs and a
		 * body from read-log by id, except for a restart log already recorded in
		 * history, whose path the host re-checks before opening it. Nothing here can
		 * name a file of its own, so the viewer cannot read outside those folders.
		 */
		function LogViewer(props) {
			const [list, setList] = react.useState([]);
			const [log, setLog] = react.useState(null);
			const [phase, setPhase] = react.useState("loading");
			const [message, setMessage] = react.useState(null);
			const [copyNote, setCopyNote] = react.useState(null);
			const [, bumpLang] = react.useState(0);
			const focus = props && typeof props.focus === "string" ? props.focus : null;
			// Guards the deferred open below against a slow list response.
			const focusSeqRef = react.useRef(0);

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

			function fail(detail) {
				setPhase("failed");
				setMessage(detail === undefined || detail === null || detail === "" ? "-" : String(detail));
			}

			function loadList(after) {
				setPhase("loading");
				setMessage(null);
				setCopyNote(null);
				rpc("list-logs", {}).then(function (result) {
					if (!result || result.ok !== true) {
						fail(result && result.error ? result.error.message : null);
						return;
					}
					setList(Array.isArray(result.logs) ? result.logs : []);
					if (typeof after === "function") after();
					else setPhase("list");
				}).catch(function (error) {
					fail(error && error.message ? error.message : String(error));
				});
			}

			function openLog(payload) {
				// Any explicit open outranks a focus callback still in flight.
				focusSeqRef.current += 1;
				setPhase("reading");
				setMessage(null);
				setCopyNote(null);
				rpc("read-log", payload).then(function (result) {
					if (!result || result.ok !== true || !result.log) {
						fail(result && result.error ? result.error.message : null);
						return;
					}
					setLog(result.log);
					setPhase("log");
				}).catch(function (error) {
					fail(error && error.message ? error.message : String(error));
				});
			}

			// One load per focus target; a restart log from history is opened
			// straight away so the panel can land on the interesting file.
			react.useEffect(function () {
				const seq = ++focusSeqRef.current;
				loadList(focus === null ? null : function () {
					if (seq !== focusSeqRef.current) return;
					openLog({ path: focus });
				});
			}, [focus]);

			const head = h("div", { className: "dsc-log-head" },
				h("span", { className: "dsc-log-title" }, t("log.title")),
				h("div", { className: "dsc-log-tools" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase === "loading" || phase === "reading",
						onClick: function () {
							// While reading a file the refresh button reloads that file;
							// dropping back to the list would hide the thing being watched.
							if (phase === "log" && log !== null && typeof log.id === "string") openLog({ id: log.id });
							else loadList();
						}
					}, t("log.refresh")),
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase !== "log" || log === null,
						onClick: function () {
							if (log === null) return;
							const text = typeof log.text === "string" ? log.text : "";
							writeClipboard(text).then(function () {
								setCopyNote({ ok: true, key: "log.copied", params: { chars: text.length } });
							}).catch(function (error) {
								setCopyNote({ ok: false, key: "log.copyFailed", params: { detail: error && error.message ? error.message : String(error) } });
							});
						}
					}, t("log.copy")),
					props && typeof props.onClose === "function"
						? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: props.onClose }, t("panel.collapse"))
						: null));

			let body;
			if (phase === "failed") {
				body = h("div", { className: "dsc-log-note dsc-warn" }, t("log.failed", { detail: message }));
			} else if (phase === "loading" || phase === "reading") {
				body = h("div", { className: "dsc-log-note" }, t("log.loading"));
			} else if (phase === "log" && log !== null) {
				body = [
					h("div", { className: "dsc-log-tools", key: "tools" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							onClick: function () { setLog(null); setPhase("list"); }
						}, t("log.back")),
						h("span", { className: "dsc-log-meta" },
							log.truncated ? t("log.truncated", { size: logBytesText(log.shownBytes) }) : logBytesText(log.bytes))),
					h("pre", { className: "dsc-log-body", key: "body" }, typeof log.text === "string" && log.text !== "" ? log.text : "-"),
					copyNote === null
						? null
						: h("div", { className: "dsc-log-note" + (copyNote.ok ? " dsc-accent" : " dsc-warn"), key: "copy" }, t(copyNote.key, copyNote.params))
				];
			} else {
				body = list.length === 0
					? h("div", { className: "dsc-log-note" }, t("log.empty"))
					: h("div", { className: "dsc-log-list" }, list.map(function (item) {
						return h("button", {
							type: "button",
							className: "dsc-log-item",
							key: item.id,
							title: item.name,
							onClick: function () { openLog({ id: item.id }); }
						},
							h("span", { className: "dsc-log-source" }, t("log.source." + (item.source === "restart" ? "restart" : "harness"))),
							h("span", { className: "dsc-log-name" }, item.name),
							h("span", { className: "dsc-log-meta" }, logBytesText(item.bytes) + " · " + clockText(item.modifiedAt)));
					}));
			}

			return h("div", { className: "dsc-log" }, head, body);
		}

		/** File name of a path, for the narrow value column of a check. */
		function baseName(path) {
			if (typeof path !== "string" || path === "") return "-";
			const parts = path.split(/[\\/]/).filter(function (part) { return part !== ""; });
			return parts.length === 0 ? path : parts[parts.length - 1];
		}

		/**
		 * Self check: the host probes what the panel needs at runtime and this
		 * renders the answer as a list. Nothing here can repair anything, so the
		 * wording stays factual: what was checked, and what it found.
		 */
		function SelfCheck(props) {
			const [report, setReport] = react.useState(null);
			const [phase, setPhase] = react.useState("loading");
			const [message, setMessage] = react.useState(null);
			const [, bumpLang] = react.useState(0);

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

			function load() {
				setPhase("loading");
				setMessage(null);
				rpc("self-check").then(function (result) {
					if (!result || result.ok !== true || !Array.isArray(result.checks)) {
						setPhase("failed");
						setMessage(result && result.error ? result.error.message : null);
						return;
					}
					setReport(result);
					setPhase("report");
				}).catch(function (error) {
					setPhase("failed");
					setMessage(error && error.message ? error.message : String(error));
				});
			}

			// One probe per mount: a StrictMode double mount must not run the checks
			// twice, and a re-render must not throw the finished report away.
			const started = react.useRef(false);
			react.useEffect(function () {
				if (started.current) return;
				started.current = true;
				load();
			}, []);

			/** The error code as a sentence, or the raw code when unknown. */
			function hintOf(check) {
				if (typeof check.error !== "string" || check.error === "") return null;
				const key = "selfCheck.err." + check.error;
				const text = t(key, { minimum: check.minimum });
				return text === key ? check.error : text;
			}

			function valueOf(check) {
				if (check.id === "disk") {
					return typeof check.bytes === "number" ? t("selfCheck.free", { size: bytesText(check.bytes) }) : "-";
				}
				if (check.id === "logs-dir" && typeof check.count === "number") {
					return t("selfCheck.files", { n: check.count });
				}
				if (check.id === "helper" && typeof check.detail === "string" && check.detail !== "") {
					return baseName(check.detail);
				}
				if (check.id === "history" && typeof check.count === "number") {
					return t("selfCheck.records", { n: check.count });
				}
				if (typeof check.detail === "string" && check.detail !== "") return check.detail;
				return "-";
			}

			const head = h("div", { className: "dsc-log-head" },
				h("span", { className: "dsc-log-title" }, t("selfCheck.title")),
				h("div", { className: "dsc-log-tools" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase === "loading",
						onClick: function () { load(); }
					}, phase === "loading" ? t("selfCheck.running") : t("selfCheck.again")),
					props && typeof props.onClose === "function"
						? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: props.onClose }, t("panel.collapse"))
						: null));

			let body;
			if (phase === "failed") {
				body = h("div", { className: "dsc-log-note dsc-warn" }, t("selfCheck.failed", { detail: message === null ? "-" : message }));
			} else if (phase === "loading") {
				body = h("div", { className: "dsc-log-note" }, t("selfCheck.running"));
			} else {
				const summary = report !== null && report.summary ? report.summary : { pass: 0, warn: 0, fail: 0 };
				const line = summary.fail === 0 && summary.warn === 0
					? t("selfCheck.summary.ok")
					: t("selfCheck.summary.issues", { fail: summary.fail, warn: summary.warn });
				body = [
					h("div", { className: "dsc-log-note", key: "summary" }, line),
					h("div", { className: "dsc-check-list", key: "list" }, (report.checks || []).map(function (check) {
						const hint = hintOf(check);
						const status = t("selfCheck.status." + check.status);
						return h("div", { className: "dsc-check", key: check.id, "data-status": check.status },
							// The dot carries the colour; the label carries the meaning for
							// anyone who cannot see it, and for a tooltip on hover.
							h("span", { className: "dsc-check-dot", "data-status": check.status, title: status, "aria-label": status }),
							h("span", { className: "dsc-check-name" }, t("selfCheck." + check.id)),
							h("span", { className: "dsc-check-value", title: typeof check.detail === "string" ? check.detail : undefined }, valueOf(check)),
							hint === null ? null : h("span", { className: "dsc-check-hint" }, hint));
					}))
				];
			}

			return h("div", { className: "dsc-log" }, head, body);
		}

		function historyOutcome(t, entry) {
			const name = entry.outcome === null || entry.outcome === undefined ? "pending" : entry.outcome;
			const key = "history.outcome." + name;
			const text = t(key);
			return text === key ? name : text;
		}

		function durationText(t, ms) {
			if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
			return t("history.seconds", { n: Math.max(1, Math.round(ms / 1000)) });
		}

		/**
		 * Restart history as a list: newest first, one outcome filter at a time.
		 * The host does the filtering and paging, so the browser never has to hold
		 * more than the page it shows, and "copy JSON" exports exactly that page.
		 */
		function HistoryView(props) {
			const [page, setPage] = react.useState(null);
			const [filter, setFilter] = react.useState("all");
			const [phase, setPhase] = react.useState("loading");
			const [message, setMessage] = react.useState(null);
			const [copyNote, setCopyNote] = react.useState(null);
			const [, bumpLang] = react.useState(0);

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

			function fail(detail) {
				setPhase("failed");
				setMessage(detail === undefined || detail === null || detail === "" ? "-" : String(detail));
			}

			function load(next) {
				const target = typeof next === "string" ? next : filter;
				setFilter(target);
				setPhase("loading");
				setMessage(null);
				const payload = target === "all" ? { limit: 50 } : { limit: 50, outcome: target };
				rpc("list-history", payload).then(function (result) {
					if (!result || result.ok !== true || !Array.isArray(result.entries)) {
						fail(result && result.error ? result.error.message : null);
						return;
					}
					setPage(result);
					setPhase("list");
				}).catch(function (error) {
					fail(error && error.message ? error.message : String(error));
				});
			}

			// One page per mount; the filter chips drive every later load, so a
			// re-render must not silently reset the list back to "all".
			const started = react.useRef(false);
			react.useEffect(function () {
				if (started.current) return;
				started.current = true;
				load("all");
			}, []);

			function copy() {
				const entries = page !== null && Array.isArray(page.entries) ? page.entries : [];
				writeClipboard(JSON.stringify({ exportedAt: new Date().toISOString(), entries: entries }, null, 2)).then(function () {
					setCopyNote({ ok: true, key: "history.copied", params: { n: entries.length } });
				}).catch(function (error) {
					setCopyNote({ ok: false, key: "history.copyFailed", params: { detail: error && error.message ? error.message : String(error) } });
				});
			}

			const filters = ["all", "ok", "failed", "cancelled"];
			const head = h("div", { className: "dsc-log-head" },
				h("span", { className: "dsc-log-title" }, t("history.title")),
				h("div", { className: "dsc-log-tools" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase !== "list",
						onClick: function () { copy(); }
					}, t("history.copy")),
					props && typeof props.onClose === "function"
						? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: props.onClose }, t("panel.collapse"))
						: null));

			const chips = h("div", { className: "dsc-chips" }, filters.map(function (name) {
				return h("button", {
					type: "button",
					className: "dsc-chip",
					key: name,
					"data-active": filter === name ? "true" : "false",
					disabled: phase === "loading",
					onClick: function () { load(name); }
				}, t("history.filter." + name));
			}));

			let body;
			if (phase === "failed") {
				body = h("div", { className: "dsc-log-note dsc-warn" }, t("history.failed", { detail: message }));
			} else if (phase === "loading") {
				body = h("div", { className: "dsc-log-note" }, t("history.loading"));
			} else {
				const stats = page !== null && page.stats ? page.stats : { total: 0, failed: 0, averageMs: null };
				const average = durationText(t, stats.averageMs);
				const line = average === null
					? t("history.summary.none", { total: stats.total || 0 })
					: t("history.summary", { total: stats.total || 0, failed: stats.failed || 0, avg: average });
				const entries = page !== null && Array.isArray(page.entries) ? page.entries : [];
				body = [
					h("div", { className: "dsc-log-note", key: "summary" }, line),
					entries.length === 0
						? h("div", { className: "dsc-log-note", key: "empty" }, t("history.empty"))
						: h("div", { className: "dsc-hist-list", key: "list" }, entries.map(function (entry) {
							const state = entry.outcome === null || entry.outcome === undefined ? "pending" : entry.outcome;
							const action = entry.action === "stop" ? t("history.action.stop") : t("history.action.restart");
							const triggerKey = "history.trigger." + (entry.trigger === undefined || entry.trigger === null ? "manual" : entry.trigger);
							const trigger = t(triggerKey);
							// An unrecognised trigger keeps its own name instead of dropping a
							// hard-coded English word into the middle of a Chinese row.
							const triggerText = trigger === triggerKey
								? (typeof entry.trigger === "string" && entry.trigger !== "" ? entry.trigger : "manual")
								: trigger;
							const version = typeof entry.update === "string" && entry.update !== ""
								? (typeof entry.fromVersion === "string" && entry.fromVersion !== "" ? entry.fromVersion + " → " + entry.update : entry.update)
								: (typeof entry.version === "string" && entry.version !== "" ? entry.version : "-");
							const duration = durationText(t, entry.durationMs);
							// A timer-fired entry keeps the time it was due, so a 03:00
							// recurring restart reads as scheduled, not spontaneous.
							const due = typeof entry.dueAt === "string" && entry.dueAt !== "" && Number.isFinite(Date.parse(entry.dueAt))
								? t("history.due", { time: stampText(entry.dueAt) })
								: null;
							return h("div", { className: "dsc-hist", key: entry.id, "data-state": state },
								h("span", { className: "dsc-hist-time" }, stampText(entry.at)),
								h("span", { className: "dsc-hist-main" },
									h("span", { className: "dsc-hist-title" }, action + " · " + triggerText),
									h("span", { className: "dsc-hist-meta" }, version + (duration === null ? "" : " · " + duration) + (due === null ? "" : " · " + due))),
								h("span", { className: "dsc-hist-state", "data-state": state }, historyOutcome(t, entry)));
						})),
					copyNote === null
						? null
						: h("div", { className: "dsc-log-note" + (copyNote.ok ? " dsc-accent" : " dsc-warn"), key: "copy" }, t(copyNote.key, copyNote.params))
				];
			}

			return h("div", { className: "dsc-log" }, head, chips, body);
		}

		/**
		 * Plugin compatibility report as an inline section. Unlike the update gate,
		 * this is a read-only inventory: every installed plugin stays visible, with
		 * the declared DSH range and a status pill so an incompatible one cannot hide.
		 */
		function PluginCompatibilityView(props) {
			const initialVersion = props && typeof props.version === "string" ? props.version : "";
			const [report, setReport] = react.useState(null);
			const [phase, setPhase] = react.useState("loading");
			const [message, setMessage] = react.useState(null);
			const [targetDraft, setTargetDraft] = react.useState(initialVersion);
			// The target is normally one of two real versions; a free-text box is only
			// needed for an arbitrary release, so it stays behind "custom".
			const [customMode, setCustomMode] = react.useState(initialVersion === "");
			const [onlyIncompatible, setOnlyIncompatible] = react.useState(false);
			const [rollback, setRollback] = react.useState({});
			const [, bumpLang] = react.useState(0);
			const started = react.useRef(false);
			const loadSeq = react.useRef(0);
			const [plan, setPlan] = react.useState(null);
			const [planPhase, setPlanPhase] = react.useState("idle");
			const [planMessage, setPlanMessage] = react.useState(null);
			const [picks, setPicks] = react.useState({});
			const [confirming, setConfirming] = react.useState(null);
			const [applying, setApplying] = react.useState(null);
			const [applied, setApplied] = react.useState({});
			const planSeq = react.useRef(0);
			// Replacement suggestions, per plugin name. Kept out of the report so a
			// slow registry lookup never blocks the inventory itself.
			const [alts, setAlts] = react.useState({});
			const [altCopied, setAltCopied] = react.useState(null);
			const altToken = react.useRef({});
			const altBatch = react.useRef({ running: false, seq: 0 });
			const [altBatchOn, setAltBatchOn] = react.useState(false);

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

			function load(explicit) {
				const seq = ++loadSeq.current;
				const version = (typeof explicit === "string" ? explicit : targetDraft).trim();
				setPhase("loading");
				setMessage(null);
				// A new report invalidates every suggestion from the previous target.
				Object.keys(altToken.current).forEach(function (key) {
					altToken.current[key] = (altToken.current[key] || 0) + 1;
				});
				altBatch.current.seq += 1;
				altBatch.current.running = false;
				setAlts({});
				setAltCopied(null);
				setAltBatchOn(false);
				rpc("plugin-compat-report", version === "" ? {} : { version: version }).then(function (result) {
					if (seq !== loadSeq.current) return;
					if (!result || result.ok !== true || !result.report || typeof result.report !== "object") {
						setPhase("failed");
						// Known host rejections get a translated explanation; anything else
						// keeps the host message so an unexpected failure stays diagnosable.
						const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
						if (code === "invalid-version") {
							setMessage(t("pluginCompat.invalidVersion", { version: version === "" ? "-" : version }));
						} else if (code === "version-unknown") {
							setMessage(t("pluginCompat.versionUnknown"));
						} else {
							setMessage(result && result.error && typeof result.error.message === "string" && result.error.message !== ""
								? result.error.message
								: "-");
						}
						return;
					}
					const next = result.report;
					const suggested = typeof next.target === "string" && next.target !== ""
						? next.target
						: (typeof next.hostVersion === "string" ? next.hostVersion : "");
					if (suggested !== "") setTargetDraft(suggested);
					setReport(next);
					setPhase("ready");
				}).catch(function (error) {
					if (seq !== loadSeq.current) return;
					setPhase("failed");
					setMessage(error && error.message ? error.message : String(error));
				});
			}

			// The server computes the counts once, at plan time. After a switch the
			// rows change, so they are recomputed here to keep the verdict honest.
			function derivePlan(plugins) {
				const summary = { ok: 0, undeclared: 0, rollback: 0, upgrade: 0, blocked: 0, unpublished: 0, unknown: 0, unreadable: 0 };
				const live = { blocked: 0, rollback: 0, upgrade: 0, unknown: 0, unpublished: 0, unreadable: 0 };
				for (let index = 0; index < plugins.length; index += 1) {
					const plugin = plugins[index];
					const status = plugin && typeof plugin.status === "string" ? plugin.status : "unknown";
					if (summary[status] === undefined) summary[status] = 0;
					summary[status] += 1;
					if (!plugin || plugin.enabled === false) continue;
					if (live[status] !== undefined) live[status] += 1;
				}
				let verdict = "safe";
				if (live.blocked > 0) verdict = "blocked";
				else if (live.rollback + live.upgrade > 0) verdict = "actionable";
				else if (live.unknown + live.unpublished + live.unreadable > 0) verdict = "partial";
				return { summary: summary, verdict: verdict };
			}

			function planStatusLabel(status) {
				const key = "pluginVersion.status." + status;
				const text = t(key);
				return text === key ? status : text;
			}

			function compatibleOptions(plugin) {
				const list = plugin && Array.isArray(plugin.versions) ? plugin.versions : [];
				const out = [];
				for (let index = 0; index < list.length; index += 1) {
					const item = list[index];
					if (!item || item.compatible !== true || typeof item.version !== "string" || item.version === "") continue;
					// A rehearsal can suggest a release that the running host would
					// refuse to load; offering it would guarantee a failed switch.
					if (item.hostCompatible === false) continue;
					out.push(item);
					if (out.length >= 30) break;
				}
				return out;
			}

			function loadPlan() {
				const seq = ++planSeq.current;
				const version = targetDraft.trim();
				setPlanPhase("loading");
				setPlanMessage(null);
				rpc("plugin-version-plan", version === "" ? {} : { version: version }).then(function (result) {
					if (seq !== planSeq.current) return;
					if (!result || result.ok !== true || !result.plan || typeof result.plan !== "object") {
						setPlanPhase("failed");
						const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
						if (code === "invalid-version") {
							setPlanMessage(t("pluginCompat.invalidVersion", { version: version === "" ? "-" : version }));
						} else if (code === "version-unknown") {
							setPlanMessage(t("pluginCompat.versionUnknown"));
						} else if (code === "not-found" || code === "unknown-endpoint") {
							setPlanMessage(t("pluginVersion.hostOutdated"));
						} else if (code === "plugin-manager-unavailable") {
							setPlanMessage(t("pluginVersion.noManager"));
						} else {
							setPlanMessage(result && result.error && typeof result.error.message === "string" && result.error.message !== "" ? result.error.message : "-");
						}
						return;
					}
					const next = result.plan;
					const defaults = {};
					const rows = Array.isArray(next.plugins) ? next.plugins : [];
					for (let index = 0; index < rows.length; index += 1) {
						const plugin = rows[index];
						if (!plugin || typeof plugin.name !== "string" || plugin.name === "") continue;
						// Prefer what can be installed on the running host; a rehearsal may
						// name a target-only release that no install could reach yet.
						const preferred = typeof plugin.hostBest === "string" && plugin.hostBest !== "" ? plugin.hostBest : plugin.best;
						if (typeof preferred === "string" && preferred !== "") defaults[plugin.name] = preferred;
					}
					setPicks(defaults);
					setApplied({});
					setConfirming(null);
					const derived = derivePlan(rows);
					setPlan(Object.assign({}, next, { summary: derived.summary, verdict: derived.verdict }));
					setPlanPhase("ready");
				}).catch(function (error) {
					if (seq !== planSeq.current) return;
					setPlanPhase("failed");
					setPlanMessage(error && error.message ? error.message : String(error));
				});
			}

			function applyVersion(name, version) {
				setApplying(name);
				setConfirming(null);
				setApplied(function (prev) {
					const next = Object.assign({}, prev);
					delete next[name];
					return next;
				});
				rpc("plugin-version-apply", { name: name, version: version, confirm: true }).then(function (result) {
					setApplying(null);
					if (!result || result.ok !== true) {
						const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
						const detail = result && result.error && typeof result.error.message === "string" && result.error.message !== "" ? result.error.message : "-";
						const key = code === "incompatible" ? "pluginVersion.incompatible" : code === "confirmation-required" ? "pluginVersion.confirmRequired" : code === "not-found" || code === "unknown-endpoint" ? "pluginVersion.hostOutdated" : "pluginVersion.applyFailed";
						setApplied(function (prev) {
							const next = Object.assign({}, prev);
							next[name] = { ok: false, message: t(key, { detail: detail }) };
							return next;
						});
						return;
					}
					const action = result.action && typeof result.action === "object" ? result.action : {};
					const installed = typeof action.installed === "string" && action.installed !== "" ? action.installed : version;
					setApplied(function (prev) {
						const next = Object.assign({}, prev);
						next[name] = { ok: true, message: t("pluginVersion.applied", { version: installed }) };
						return next;
					});
					setPlan(function (prev) {
						if (!prev || !Array.isArray(prev.plugins)) return prev;
						const plugins = prev.plugins.map(function (plugin) {
							if (!plugin || plugin.name !== name) return plugin;
							const status = action.status === "incompatible" ? "blocked" : "ok";
							return Object.assign({}, plugin, { installed: installed, status: status, best: null, versions: [] });
						});
						const derived = derivePlan(plugins);
						return Object.assign({}, prev, { plugins: plugins, summary: derived.summary, verdict: derived.verdict });
					});
				}).catch(function (error) {
					setApplying(null);
					setApplied(function (prev) {
						const next = Object.assign({}, prev);
						next[name] = { ok: false, message: t("pluginVersion.applyFailed", { detail: error && error.message ? error.message : String(error) }) };
						return next;
					});
				});
			}

			function planRow(plugin, index) {
				const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
				const status = plugin && typeof plugin.status === "string" ? plugin.status : "unknown";
				const installed = plugin && typeof plugin.installed === "string" && plugin.installed !== "" ? plugin.installed : null;
				const best = plugin && typeof plugin.best === "string" && plugin.best !== "" ? plugin.best : null;
				const hostBest = plugin && typeof plugin.hostBest === "string" && plugin.hostBest !== "" ? plugin.hostBest : null;
				const pick = picks[name] || hostBest || best || "";
				const outcome = applied[name];
				const busy = applying === name;
				const options = compatibleOptions(plugin);
				const bits = [];
				if (installed !== null) bits.push(t("pluginVersion.installed", { version: installed }));
				if (best !== null && best !== installed) bits.push(t("pluginVersion.best", { version: best }));
				if (hostBest !== null && hostBest !== best && hostBest !== installed) bits.push(t("pluginVersion.now", { version: hostBest }));
				if (plugin && typeof plugin.latest === "string" && plugin.latest !== "" && plugin.latest !== best && plugin.latest !== installed) {
					bits.push(t("pluginVersion.latest", { version: plugin.latest }));
				}
				if (plugin && plugin.bestDeprecated === true) bits.push(t("pluginVersion.deprecated"));
				const actionable = status === "rollback" || status === "upgrade";
				const row = [
					h("span", { className: "dsc-hist-main", key: "main" },
						h("span", { className: "dsc-hist-title" }, name || "-"),
						h("span", { className: "dsc-hist-meta" }, bits.length === 0 ? t("pluginCompat.requirements.none") : bits.join(" · "))),
					h("span", { className: "dsc-chip", key: "chip", "data-state": status }, planStatusLabel(status))
				];
				if (actionable && options.length > 0) {
					row.push(h("select", {
						key: "pick",
						className: "dsc-plan-ver",
						value: pick,
						"aria-label": t("pluginVersion.pick", { name: name }),
						onChange: function (event) {
							const value = event && event.target ? String(event.target.value) : "";
							setPicks(function (prev) {
								const next = Object.assign({}, prev);
								next[name] = value;
								return next;
							});
						}
					}, options.map(function (item) {
						return h("option", { key: item.version, value: item.version }, item.version + (item.deprecated === true ? " · deprecated" : ""));
					})));
					row.push(h("button", {
						key: "go",
						type: "button",
						className: "dsc-chip",
						disabled: busy || pick === "",
						onClick: function () {
							if (pick === "") return;
							setConfirming({ name: name, version: pick });
						}
					}, busy ? t("pluginVersion.applying") : t("pluginVersion.switch")));
				}
				const extras = [];
				if (outcome) {
					extras.push(h("div", { key: "out", className: "dsc-plan-note" + (outcome.ok ? " dsc-accent" : " dsc-warn") }, outcome.message));
				}
				if (confirming && confirming.name === name) {
					extras.push(h("div", { key: "confirm", className: "dsc-plan-confirm" },
						h("span", { key: "ask" }, t("pluginVersion.confirm", { name: name, version: confirming.version })),
						h("button", { key: "yes", type: "button", className: "dsc-chip", disabled: busy, onClick: function () { applyVersion(name, confirming.version); } }, t("pluginVersion.confirmYes")),
						h("button", { key: "no", type: "button", className: "dsc-chip", onClick: function () { setConfirming(null); } }, t("pluginVersion.confirmNo"))));
				}
				if (status === "blocked") {
					extras.push(h("div", { key: "blocked", className: "dsc-plan-note dsc-warn" }, t("pluginVersion.none")));
				} else if (actionable && options.length === 0) {
					extras.push(h("div", { key: "later", className: "dsc-plan-note" }, t("pluginVersion.afterUpgrade")));
				}
				return h("div", { key: name + "-plan-" + index },
					h("div", { className: "dsc-hist" }, row),
					extras);
			}

			function buildPlanBlock() {
				const rows = plan && Array.isArray(plan.plugins) ? plan.plugins : [];
				const summary = plan && plan.summary && typeof plan.summary === "object" ? plan.summary : {};
				const verdict = plan && typeof plan.verdict === "string" && plan.verdict !== "" ? plan.verdict : "partial";
				const actionable = (typeof summary.rollback === "number" ? summary.rollback : 0) + (typeof summary.upgrade === "number" ? summary.upgrade : 0);
				const verdictKey = "pluginVersion.verdict." + verdict;
				const verdictText = t(verdictKey, { n: actionable });
				const shown = rows.filter(function (plugin) {
					const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
					if (name !== "" && applied[name]) return true;
					const status = plugin && typeof plugin.status === "string" ? plugin.status : "unknown";
					return status !== "ok" && status !== "undeclared";
				});
				const changed = Object.keys(applied).some(function (name) { return applied[name] && applied[name].ok === true; });
				const head = h("div", { className: "dsc-log-head", key: "head" },
					h("span", { className: "dsc-log-title" }, t("pluginVersion.title")),
					h("div", { className: "dsc-log-tools" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: planPhase === "loading",
							onClick: function () { loadPlan(); }
						}, planPhase === "loading" ? t("pluginVersion.planning") : t("pluginVersion.plan"))));
				const children = [head];
				if (planPhase === "failed") {
					children.push(h("div", { className: "dsc-log-note dsc-warn", key: "failed" }, t("pluginVersion.failed", { detail: planMessage === null ? "-" : planMessage })));
				} else if (planPhase === "loading") {
					children.push(h("div", { className: "dsc-log-note", key: "loading" }, t("pluginVersion.loading")));
				} else if (planPhase === "ready") {
					children.push(h("div", { className: "dsc-log-note", key: "verdict" }, verdictText === verdictKey ? t("pluginVersion.verdict.partial") : verdictText));
					children.push(shown.length === 0
						? h("div", { className: "dsc-log-note", key: "empty" }, t("pluginVersion.empty"))
						: h("div", { className: "dsc-check-list", key: "list" }, shown.map(planRow)));
					if (changed) children.push(h("div", { className: "dsc-plan-note dsc-accent", key: "restart" }, t("pluginVersion.restartHint")));
				}
				return h("div", { className: "dsc-plan", key: "plan" }, children);
			}
			// The settings react stub runs every effect on every render. Without this
			// guard a state change would start a fresh load and reset the phase to
			// loading, so the finished list could never be seen or filtered.
			react.useEffect(function () {
				if (started.current) return;
				started.current = true;
				load();
			}, []);

			function statusLabel(status) {
				const key = "pluginCompat.status." + status;
				const text = t(key);
				return text === key ? status : text;
			}

			function requirementsText(plugin) {
				// An empty declaration cannot reject any runtime, so it counts as
				// compatible with every version rather than as an unknown.
				if (plugin && plugin.declared === false) return t("pluginCompat.undeclaredRange");
				const req = plugin && plugin.requirements;
				if (!req || typeof req !== "object") return t("pluginCompat.requirements.none");
				const parts = Object.keys(req).map(function (name) {
					return name + ": " + String(req[name]);
				});
				return parts.length === 0 ? t("pluginCompat.requirements.none") : parts.join(" · ");
			}

			function rollbackPatch(name, next) {
				setRollback(function (prev) {
					const copy = Object.assign({}, prev);
					if (next === null) delete copy[name];
					else copy[name] = next;
					return copy;
				});
			}

			// Why a lookup found nothing, in the reader's language. The host answers
			// with a code; the raw message is only a last resort.
			function rollbackReason(result) {
				const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
				if (code === "unpublished") return t("pluginCompat.reasonUnpublished");
				if (code === "registry-error") return t("pluginCompat.reasonRegistry");
				if (code === "registry-timeout") return t("pluginCompat.reasonTimeout");
				if (code === "version-unknown") return t("pluginCompat.reasonVersionUnknown");
				if (code === "invalid-version") return t("pluginCompat.reasonInvalidVersion");
				if (code === "invalid-name") return t("pluginCompat.reasonInvalidName");
				return result && result.error && typeof result.error.message === "string" ? result.error.message : "-";
			}

			// One click from the incompatible row: the host asks npm which release of
			// this very plugin still accepts the running dsh, then the row offers to
			// switch to it. Asking the host directly keeps this working even when the
			// whole plan cannot be built.
			function startRollback(plugin) {
				const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
				if (name === "") return;
				rollbackPatch(name, { phase: "planning" });
				const asked = hostVersion === "" ? { name: name } : { name: name, version: hostVersion };
				rpc("plugin-version-resolve", asked).then(function (result) {
					const found = result && result.ok === true && result.resolution && typeof result.resolution.version === "string"
						? result.resolution.version
						: "";
					const current = plugin && typeof plugin.version === "string" ? plugin.version : "";
					if (found !== "" && found !== current) {
						rollbackPatch(name, { phase: "confirm", version: found });
						return;
					}
					// The only release that accepts this host is the one already installed,
					// so a rollback would change nothing.
					if (found !== "") {
						rollbackPatch(name, { phase: "current" });
						return;
					}
					const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
					if (code === "unknown-endpoint") rollbackPatch(name, { phase: "hostOutdated" });
					else if (code === "not-found") rollbackPatch(name, { phase: "none" });
					else rollbackPatch(name, { phase: "failed", detail: rollbackReason(result) });
				}).catch(function (error) {
					rollbackPatch(name, { phase: "failed", detail: error && error.message ? error.message : "-" });
				});
			}

			function confirmRollback(plugin) {
				const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
				const current = name === "" ? null : rollback[name];
				const version = current && typeof current.version === "string" ? current.version : "";
				if (name === "" || version === "") return;
				rollbackPatch(name, { phase: "applying", version: version });
				rpc("plugin-version-apply", { name: name, version: version, confirm: true }).then(function (result) {
					if (!result || result.ok !== true) {
						const detail = result && result.error && typeof result.error.message === "string" ? result.error.message : "-";
						rollbackPatch(name, { phase: "failed", version: version, detail: detail });
						return;
					}
					rollbackPatch(name, { phase: "done", version: version });
					// Re-read the inventory so the row shows what is on disk now.
					load();
				}).catch(function (error) {
					rollbackPatch(name, { phase: "failed", version: version, detail: error && error.message ? error.message : "-" });
				});
			}

			function rollbackNote(plugin) {
				const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
				const state = name === "" ? null : rollback[name];
				if (!state || typeof state !== "object") return null;
				const version = typeof state.version === "string" ? state.version : "";
				if (state.phase === "planning") return h("div", { className: "dsc-log-note" }, t("pluginCompat.rollbackPlanning"));
				if (state.phase === "none") return h("div", { className: "dsc-log-note dsc-warn" }, t("pluginCompat.rollbackNone"));
				if (state.phase === "hostOutdated") return h("div", { className: "dsc-log-note dsc-warn" }, t("pluginVersion.hostOutdated"));
				if (state.phase === "current") return h("div", { className: "dsc-log-note" }, t("pluginCompat.rollbackCurrent"));
				if (state.phase === "applying") return h("div", { className: "dsc-log-note" }, t("pluginCompat.rollbackApplying"));
				if (state.phase === "done") return h("div", { className: "dsc-log-note" }, t("pluginCompat.rollbackDone", { version: version }));
				if (state.phase === "failed") return h("div", { className: "dsc-log-note dsc-warn" }, t("pluginCompat.rollbackFailed", { detail: state.detail ? state.detail : "-" }));
				if (state.phase !== "confirm") return null;
				return h("div", { className: "dsc-log-note" },
					h("span", null, t("pluginCompat.rollbackConfirm", {
						name: name,
						from: plugin && typeof plugin.version === "string" ? plugin.version : "-",
						version: version
					}) + " "),
					h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: function () { confirmRollback(plugin); } }, t("pluginCompat.rollbackApply")),
					h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: function () { rollbackPatch(name, null); } }, t("pluginCompat.rollbackCancel")));
			}
			/**
			 * Ask the host for stand-ins for one or more broken plugins. The
			 * per-name token makes a late answer harmless: a second click may
			 * overtake the first, and only the newest answer for that name lands.
			 */
			function loadAlternatives(names) {
				const wanted = (Array.isArray(names) ? names : []).filter(function (name) {
					return typeof name === "string" && name !== "";
				});
				const version = report && typeof report.target === "string" && report.target !== "" ? report.target : targetDraft.trim();
				if (wanted.length === 0 || version === "") return Promise.resolve();
				const tokens = {};
				// Bump tokens before touching state: a state updater can run during
				// render (twice under StrictMode), and a fast failure must not settle
				// before its token exists.
				wanted.forEach(function (name) {
					altToken.current[name] = (altToken.current[name] || 0) + 1;
					tokens[name] = altToken.current[name];
				});
				setAlts(function (prev) {
					const next = {};
					Object.keys(prev).forEach(function (key) { next[key] = prev[key]; });
					wanted.forEach(function (name) {
						next[name] = { phase: "loading", version: version };
					});
					return next;
				});
				setAltCopied(null);
				function settle(build) {
					setAlts(function (prev) {
						const next = {};
						Object.keys(prev).forEach(function (key) { next[key] = prev[key]; });
						wanted.forEach(function (name) {
							if (altToken.current[name] !== tokens[name]) return;
							next[name] = build(name);
						});
						return next;
					});
				}
				return rpc("plugin-alternatives", { version: version, plugins: wanted }).then(function (result) {
					if (!result || result.ok !== true || !result.alternatives || typeof result.alternatives !== "object") {
						const detail = result && result.error && typeof result.error.message === "string" && result.error.message !== ""
							? result.error.message
							: "-";
						settle(function () { return { phase: "failed", detail: detail, version: version }; });
						return;
					}
					const list = Array.isArray(result.alternatives.plugins) ? result.alternatives.plugins : [];
					const profile = typeof result.alternatives.profile === "string" ? result.alternatives.profile : null;
					settle(function (name) {
						const found = list.find(function (item) { return item && item.name === name; });
						if (!found) return { phase: "ready", version: version, items: [], searched: 0, degraded: null, query: "", profile: profile };
						return {
							phase: "ready",
							version: typeof found.target === "string" && found.target !== "" ? found.target : version,
							items: Array.isArray(found.suggestions) ? found.suggestions : [],
							searched: typeof found.searched === "number" ? found.searched : 0,
							degraded: typeof found.degraded === "string" ? found.degraded : null,
							query: typeof found.query === "string" ? found.query : "",
							profile: profile
						};
					});
				}).catch(function (error) {
					settle(function () {
						return { phase: "failed", detail: error && error.message ? error.message : "-", version: version };
					});
				});
			}

			/**
			 * The batch button walks the list one plugin at a time: a single call
			 * would hold every row hostage to the slowest search, and each search is
			 * a registry request plus a handful of manifest reads.
			 */
			function loadAllAlternatives(names) {
				const list = (Array.isArray(names) ? names : []).filter(function (name) {
					return typeof name === "string" && name !== "";
				});
				if (list.length === 0 || altBatch.current.running) return;
				altBatch.current.running = true;
				setAltBatchOn(true);
				const seq = altBatch.current.seq;
				let index = 0;
				const step = function () {
					if (seq !== altBatch.current.seq) return;
					if (index >= list.length) {
						altBatch.current.running = false;
						setAltBatchOn(false);
						return;
					}
					const name = list[index];
					index += 1;
					loadAlternatives([name]).then(step, step);
				};
				step();
			}

			function altReasonText(reason) {
				if (!reason || typeof reason !== "object") return "";
				if (reason.kind === "keyword") return t("pluginCompat.alt.reasonKeyword", { words: (Array.isArray(reason.values) ? reason.values : []).join(" / ") });
				if (reason.kind === "name") return t("pluginCompat.alt.reasonName");
				if (reason.kind === "description") return t("pluginCompat.alt.reasonDesc");
				return "";
			}

			/** The profile name is only known when the host could read it. */
			function altInstallCommand(item, state) {
				if (!item || typeof item.name !== "string" || item.name === "") return "";
				const profile = state && typeof state.profile === "string" ? state.profile : "";
				const suffix = typeof item.version === "string" && item.version !== "" ? "@" + item.version : "";
				return "dsh plugin" + (profile === "" ? "" : " --profile " + profile) + " add " + item.name + suffix;
			}

			function copyAltCommand(item, state, pluginName) {
				const command = altInstallCommand(item, state);
				if (command === "") return;
				const plugin = typeof pluginName === "string" ? pluginName : "";
				writeClipboard(command).then(function () {
					setAltCopied({ plugin: plugin, text: t("pluginCompat.alt.copied", { command: command }), failed: false });
				}).catch(function () {
					setAltCopied({ plugin: plugin, text: t("pluginCompat.alt.copyFailed", { command: command }), failed: true });
				});
			}

			function altDegradedText(code) {
				if (code === "no-query") return t("pluginCompat.alt.degraded.noQuery");
				return t("pluginCompat.alt.degraded.registry", { code: code });
			}

			function alternativesNote(plugin) {
				const name = plugin && typeof plugin.name === "string" ? plugin.name : "";
				const state = name === "" ? null : alts[name];
				if (!state || typeof state !== "object") return null;
				if (state.phase === "loading") {
					return h("div", { className: "dsc-alt", key: "alt" },
						h("span", { className: "dsc-alt-note" }, t("pluginCompat.alt.loading")));
				}
				if (state.phase === "failed") {
					return h("div", { className: "dsc-alt", key: "alt" },
						h("span", { className: "dsc-alt-note dsc-warn" }, t("pluginCompat.alt.failed", { detail: state.detail || "-" })));
				}
				const version = typeof state.version === "string" ? state.version : "";
				const items = Array.isArray(state.items) ? state.items : [];
				const head = h("span", { className: "dsc-alt-head" },
					t("pluginCompat.alt.header", { version: version })
					+ (state.searched > 0 ? " · " + t("pluginCompat.alt.searched", { n: state.searched }) : ""));
				const degraded = state.degraded === null || state.degraded === undefined
					? null
					: h("span", { className: "dsc-alt-note dsc-warn" }, altDegradedText(state.degraded));
				if (items.length === 0) {
					const query = typeof state.query === "string" && state.query !== "" ? state.query : name;
					return h("div", { className: "dsc-alt", key: "alt" }, head, degraded,
						h("span", { className: "dsc-alt-note" }, t("pluginCompat.alt.none", { version: version, query: query })));
				}
				return h("div", { className: "dsc-alt", key: "alt" },
					head,
					degraded,
					items.map(function (item) {
						const chips = [];
						if (item && item.installed === true) {
							chips.push(h("span", { className: "dsc-chip", "data-state": "ok", key: "state-installed" }, t("pluginCompat.alt.installed")));
						} else {
							if (item && item.pinned === true) {
								chips.push(h("span", { className: "dsc-chip", "data-state": "pending", key: "state-pinned" }, t("pluginCompat.alt.pinned", { version: item.version })));
							}
							if (item && item.undeclared === true) {
								chips.push(h("span", { className: "dsc-chip", "data-state": "undeclared", key: "state-undeclared" }, t("pluginCompat.alt.undeclared")));
							}
							if (item && item.pinned !== true && item.undeclared !== true) {
								chips.push(h("span", { className: "dsc-chip", "data-state": "ok", key: "state-compatible" }, t("pluginCompat.alt.compatible", { version: version })));
							}
						}
						const label = chips;
						const actions = item && item.installed === true
							? null
							: h("span", { className: "dsc-alt-actions", key: "actions" },
								h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost",
									onClick: function () { copyAltCommand(item, state, name); }
								}, t("pluginCompat.alt.copy")),
								item && typeof item.href === "string" && item.href !== ""
									? h("a", {
										className: "dsc-btn dsc-btn-ghost",
										href: item.href,
										target: "_blank",
										rel: "noreferrer noopener"
									}, t("pluginCompat.alt.open"))
									: null);
						return h("div", { className: "dsc-alt-item", key: "alt-" + (item && item.name ? item.name : "-") },
							h("span", { className: "dsc-alt-name" }, item && item.name ? item.name : "-"),
							h("span", { className: "dsc-alt-ver" }, item && item.version ? "v" + item.version : ""),
							label,
							actions,
							item && typeof item.description === "string" && item.description !== ""
								? h("span", { className: "dsc-alt-desc", title: item.description }, item.description)
								: null,
							h("span", { className: "dsc-alt-why" },
								(Array.isArray(item && item.reasons) ? item.reasons : [])
									.map(altReasonText)
									.filter(function (text) { return text !== ""; })
									.map(function (text, index) { return h("span", { key: "why-" + index }, text); })));
					}),
					altCopied !== null && altCopied.plugin === name
						? h("span", { className: "dsc-alt-note " + (altCopied.failed ? "dsc-warn" : "dsc-accent") }, altCopied.text)
						: null);
			}

			// Named before the header, which offers the batch action.
			const incompatibleNames = report && Array.isArray(report.plugins)
				? report.plugins
					.filter(function (plugin) { return plugin && plugin.status === "incompatible"; })
					.map(function (plugin) { return plugin.name; })
					.filter(function (name) { return typeof name === "string" && name !== ""; })
				: [];

			const altBatchBusy = altBatchOn;
			const head = h("div", { className: "dsc-log-head" },
				h("span", { className: "dsc-log-title" }, t("pluginCompat.title")),
				h("div", { className: "dsc-log-tools" },
					incompatibleNames.length === 0
						? null
						: h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: altBatchBusy,
							onClick: function () { loadAllAlternatives(incompatibleNames); }
						}, altBatchBusy
							? t("pluginCompat.alt.searching")
							: t("pluginCompat.alt.all", { n: incompatibleNames.length })),
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase === "loading",
						onClick: function () { load(); }
					}, phase === "loading" ? t("pluginCompat.checking") : t("pluginCompat.check")),
					props && typeof props.onClose === "function"
						? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: props.onClose }, t("panel.collapse"))
						: null));

			const hostVersion = props && typeof props.version === "string" ? props.version : "";
			const latestVersion = props && typeof props.latest === "string" && props.latest !== "" ? props.latest : null;
			const targetOptions = [];
			if (hostVersion !== "") targetOptions.push(h("option", { key: "host", value: hostVersion }, t("pluginCompat.choice.host", { version: hostVersion })));
			if (latestVersion !== null && latestVersion !== hostVersion) targetOptions.push(h("option", { key: "latest", value: latestVersion }, t("pluginCompat.choice.latest", { version: latestVersion })));
			targetOptions.push(h("option", { key: "custom", value: "__custom__" }, t("pluginCompat.choice.custom")));
			const choice = customMode || targetDraft === "" ? "__custom__" : targetDraft;
			const controls = h("div", { className: "dsc-pin" },
				h("select", {
					className: "dsc-pin-select",
					value: choice,
					"aria-label": t("pluginCompat.target"),
					onChange: function (event) {
						const value = event && event.target ? String(event.target.value) : "";
						if (value === "__custom__") {
							setCustomMode(true);
							return;
						}
						setCustomMode(false);
						setTargetDraft(value);
						load(value);
					}
				}, targetOptions),
				choice !== "__custom__" ? null : h("input", {
					type: "text",
					className: "dsc-pin-input",
					value: targetDraft,
					placeholder: "x.y.z",
					"aria-label": t("pluginCompat.target"),
					onChange: function (event) { setTargetDraft(event && event.target ? String(event.target.value) : ""); }
				}),
				h("button", {
					type: "button",
					className: "dsc-toggle",
					"data-on": onlyIncompatible ? "true" : "false",
					"aria-label": t("pluginCompat.onlyIncompatible"),
					onClick: function () { setOnlyIncompatible(!onlyIncompatible); }
				}, t("pluginCompat.onlyIncompatible")));

			const planBlock = buildPlanBlock();
			let body;
			if (phase === "failed") {
				body = h("div", { className: "dsc-log-note dsc-warn" }, t("pluginCompat.failed", { detail: message === null ? "-" : message }));
			} else if (phase === "loading") {
				body = h("div", { className: "dsc-log-note" }, t("pluginCompat.loading"));
			} else {
				const plugins = report && Array.isArray(report.plugins) ? report.plugins.slice() : [];
				const rank = { "incompatible": 0, "unreadable": 1, "undeclared": 2, "ok": 3 };
				plugins.sort(function (a, b) {
					const left = rank[a && a.status] === undefined ? 4 : rank[a.status];
					const right = rank[b && b.status] === undefined ? 4 : rank[b.status];
					return left - right;
				});
				const unreadable = plugins.filter(function (plugin) { return plugin && plugin.status === "unreadable"; }).length;
				const bad = plugins.filter(function (plugin) { return plugin && plugin.status === "incompatible"; }).length;
				// Count every row, not only the readable ones: "checked N, of which M
				// unreadable" reads as if the unreadable rows were inside N.
				const total = report && typeof report.total === "number" && report.total >= plugins.length
					? report.total
					: plugins.length;
				const shown = onlyIncompatible
					? plugins.filter(function (plugin) { return plugin && plugin.status === "incompatible"; })
					: plugins;
				body = [
					h("div", { className: "dsc-log-note", key: "summary" }, t("pluginCompat.summary", {
						n: total,
						bad: bad,
						unreadable: unreadable
					})),
					shown.length === 0
						? h("div", { className: "dsc-log-note", key: "empty" }, t("pluginCompat.empty"))
						: h("div", { className: "dsc-check-list", key: "list" }, shown.map(function (plugin, index) {
							const status = plugin && typeof plugin.status === "string" ? plugin.status : "unreadable";
							const label = statusLabel(status);
							const version = plugin && typeof plugin.version === "string" && plugin.version !== ""
								? plugin.version
								: t("pluginCompat.version.unknown");
							const meta = version + (plugin && plugin.enabled === false ? " · " + t("pluginCompat.disabled") : "")
								+ " · " + requirementsText(plugin);
							const canRollback = status === "incompatible"
								&& !(plugin && plugin.enabled === false)
								&& !(plugin && plugin.name === "dsh-service-panel")
								&& hostVersion !== "";
return h("div", { className: "dsc-hist-group", key: (plugin.name || "plugin") + "-" + index },
								h("div", { className: "dsc-hist" },
									h("span", { className: "dsc-hist-main" },
										h("span", { className: "dsc-hist-title" }, plugin.name || "-"),
										h("span", { className: "dsc-hist-meta" }, meta)),
									h("span", { className: "dsc-chip", "data-state": status, title: label }, label),
									status === "incompatible"
										? h("button", {
											type: "button",
											className: "dsc-btn dsc-btn-ghost",
											disabled: altBatchOn || (alts[plugin.name] && alts[plugin.name].phase === "loading"),
											onClick: function () { loadAlternatives([plugin.name]); }
										}, altBatchOn || (alts[plugin.name] && alts[plugin.name].phase === "loading")
											? t("pluginCompat.alt.searching")
											: t("pluginCompat.alt.action"))
										: null,
									canRollback
										? h("button", {
											type: "button",
											className: "dsc-btn dsc-btn-ghost",
											onClick: function () { startRollback(plugin); }
										}, t("pluginCompat.rollback"))
										: null),
								rollbackNote(plugin),
								alternativesNote(plugin));
						}))
				];
			}

			return h("div", { className: "dsc-log" }, head, controls, body, planBlock);
		}

		function ServiceControlPanel(props) {
			// Embedded mode renders the same card inside a host pane (the
			// dsh-better-sidebar tab): always open, no corner button, no collapse.
			const embedded = props && props.embedded === true;
			const tabVisible = props ? props.visible : undefined;
			const [open, setOpen] = react.useState(embedded);
			const [status, setStatus] = react.useState(null);
			const [phase, setPhase] = react.useState("idle");
			const [message, setMessage] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [checking, setChecking] = react.useState(false);
			const [updateInfo, setUpdateInfo] = react.useState(null);
			const [compat, setCompat] = react.useState(null);
			const autoChecked = react.useRef(false);
			const [, bumpLang] = react.useState(0);
			const [closing, setClosing] = react.useState(null);
			const [left, setLeft] = react.useState(0);
			const [logPath, setLogPath] = react.useState(null);
			const [closeBlocked, setCloseBlocked] = react.useState(false);
			const [logOpen, setLogOpen] = react.useState(false);
			const [selfCheckOpen, setSelfCheckOpen] = react.useState(false);
			const [historyOpen, setHistoryOpen] = react.useState(false);
			const [pluginCompatOpen, setPluginCompatOpen] = react.useState(false);
			const [notesOpen, setNotesOpen] = react.useState(false);
			const [scheduleOpen, setScheduleOpen] = react.useState(false);
			const [scheduleCustom, setScheduleCustom] = react.useState("");
			const closingRef = react.useRef(null);
			const closeAttemptedRef = react.useRef(false);
			// Requests can overlap: keep only the newest answer for each surface, and
			// do not let a background check rewrite whatever screen the user is on.
			const checkSeqRef = react.useRef(0);
			const checkBusyRef = react.useRef(false);
			const checkPendingRef = react.useRef(false);
			const compatSeqRef = react.useRef(0);
			const compatBusyRef = react.useRef(false);
			const statusSeqRef = react.useRef(0);
			const statusFailuresRef = react.useRef(0);
			const phaseRef = react.useRef(phase);
			phaseRef.current = phase;
			const entryRef = react.useRef(null);
			const cardRef = react.useRef(null);
			const wasOpenRef = react.useRef(false);
			const [prefs, setPrefs] = react.useState(readPrefs());
			const [petReady, setPetReady] = react.useState(false);
			// True once the first registration attempt has answered. Until then the
			// corner button stays hidden for a page that has a pet, so "open from the
			// pet only" does not flash the button on every load.
			const [petAttempted, setPetAttempted] = react.useState(false);
			// The cross-tab listener is installed once, so it must read the live
			// preference instead of the one captured by its first render.
			const prefsRef = react.useRef(prefs);
			prefsRef.current = prefs;
			// The pet poll loop outlives any single render, so quick actions dispatch
			// through a ref that always holds the latest guard / busy state.
			const petActionRef = react.useRef(null);
			const petClearedRef = react.useRef(false);
			const themeAccent = useThemeAccent();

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

			// Preferences live in the browser, so the panel re-reads them whenever
			// the settings page writes a new value.
			react.useEffect(function () {
				function sync(next) {
					setPrefs(next);
				}
				prefsListeners.add(sync);
				// Another tab writes the same localStorage key: the storage event
				// fires here (never in the writing tab), so follow it without a reload.
				function onStorage(event) {
					if (event && event.key !== null && event.key !== PREFS_KEY) return;
					sync(readPrefs());
				}
				// A suspended tab (or one that missed the storage event) must not keep
				// an old petOnly: re-read whenever this page becomes the active one.
				function onActive() {
					sync(readPrefs());
				}
				const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
				if (canListen) {
					window.addEventListener("storage", onStorage);
					window.addEventListener("focus", onActive);
				}
				return function () {
					prefsListeners.delete(sync);
					if (canListen) {
						window.removeEventListener("storage", onStorage);
						window.removeEventListener("focus", onActive);
					}
				};
			}, []);

			// A theme plugin can be switched at runtime, so the accent is re-read
			// whenever the body or the root element is repainted.

			const lang = detectLang();
			const t = function (key, params) {
				return translate(lang, key, params);
			};

			// One dependency for the registration effect: changing any selected item
			// must re-register, while unrelated preferences must not.
			const petItemKey = PET_MENU_ITEMS.filter(function (name) {
				return prefs.petMenuItems[name] === true;
			}).join(",");

			// dsh-pet's menu lives in the host process; register it once and only
			// re-register when the host has forgotten us (a DSH restart or a
			// cleared registry). Re-posting every few seconds would wipe pending
			// click latches and wake every /state waiter.
			react.useEffect(function () {
				const labels = [];
				for (const name of PET_MENU_ITEMS) {
					if (prefs.petMenuItems[name] === true) labels.push(t(PET_MENU_LABELS[name]));
				}
				if (embedded) {
					setPetReady(false);
					return undefined;
				}
				// A profile without dsh-pet has no pet route: asking for one would only
				// log a failed POST (the host answers 405) on every page load.
				if (!petInstalledOnPage(props)) {
					setPetReady(false);
					return undefined;
				}
				if (!prefs.petMenu || labels.length === 0) {
					setPetReady(false);
					if (!petClearedRef.current) {
						petClearedRef.current = true;
						clearPetMenu();
					}
					return undefined;
				}
				petClearedRef.current = false;
				let stopped = false;
				let retry = null;
				let pollStarted = false;
				let abort = null;
				let failures = 0;
				let registering = false;
				let lastRegisterAt = 0;
				let httpMode = false;
				let localUnknown = 0;
				function dispatchPet(label, petId) {
					if (petActionRef.current) petActionRef.current(label, petId);
				}
				function dispatchEvents(events) {
					const clicks = clickedPetLabels(events);
					for (let i = 0; i < clicks.length; i += 1) dispatchPet(clicks[i].label, clicks[i].petId);
				}
				function schedule() {
					if (stopped) return;
					if (retry !== null) clearTimeout(retry);
					const wait = failures === 0
						? PET_RETRY_MS
						: Math.min(PET_RETRY_MAX_MS, PET_RETRY_MS * Math.pow(2, Math.min(failures, 4)));
					retry = setTimeout(register, wait);
				}
				function requestReregister() {
					// A pending retry already owns the next attempt; its backoff must not
					// be bypassed by a poll that merely saw the route missing.
					if (stopped || registering || retry !== null) return;
					const now = Date.now();
					if (now - lastRegisterAt < PET_REREGISTER_MS) return;
					register();
				}
				async function register() {
					if (stopped || registering) return;
					registering = true;
					lastRegisterAt = Date.now();
					const ok = await registerPetMenu(labels);
					registering = false;
					if (stopped) return;
					setPetAttempted(true);
					failures = ok ? 0 : failures + 1;
					setPetReady(ok);
					if (ok) {
						if (retry !== null) { clearTimeout(retry); retry = null; }
						petClearedRef.current = false;
						if (!pollStarted) {
							pollStarted = true;
							abort = typeof AbortController === "function" ? new AbortController() : null;
							pollLoop();
						}
					} else {
						schedule();
					}
				}
				async function pollLoop() {
					while (!stopped) {
						if (!httpMode) {
							const api = petApiFrom(props);
							if (api !== null) {
								let result = null;
								try {
									result = await Promise.resolve(api.menuEvents(PET_OWNER));
								} catch (error) {
									result = null;
								}
								if (stopped) return;
								if (result && result.ok === true && result.events) {
									localUnknown = 0;
									dispatchEvents(result.events);
								} else {
									localUnknown += 1;
									// The page-level mirror can lag or be absent (a page with no
									// pet overlay). Fall back to the host event route instead
									// of polling a mirror that never learns this owner.
									if (localUnknown >= 3) httpMode = true;
								}
								if (stopped) return;
								await new Promise(function (resolve) { setTimeout(resolve, PET_LOCAL_POLL_MS); });
								continue;
							}
							httpMode = true;
						}
						let result = null;
						const req = typeof AbortController === "function" ? new AbortController() : null;
						let timer = null;
						let onAbort = null;
						if (req !== null) {
							timer = setTimeout(function () { req.abort(); }, PET_MENU_WAIT_MS + 2000);
							if (abort !== null) {
								if (abort.signal.aborted === true) req.abort();
								else {
									onAbort = function () { req.abort(); };
									abort.signal.addEventListener("abort", onAbort);
								}
							}
						}
						try {
							const init = req !== null ? { signal: req.signal } : (abort !== null ? { signal: abort.signal } : undefined);
							const response = await fetch(PET_EVENTS_PATH + "?owner=" + encodeURIComponent(PET_OWNER) + "&wait=" + PET_MENU_WAIT_MS, init);
							if (response && response.ok === true) {
								try {
									result = await response.json();
								} catch (error) {
									// A 200 that is not JSON is the app's page fallback: the pet
									// route is gone, which the owner check below reports.
									result = { ok: false, reason: "unknown-owner" };
								}
							} else if (response && response.status === 404) {
								result = { ok: false, reason: "unknown-owner" };
							}
						} catch (error) {
							result = null;
						} finally {
							if (timer !== null) clearTimeout(timer);
							if (onAbort !== null) abort.signal.removeEventListener("abort", onAbort);
						}
						if (stopped) return;
						if (result && result.ok === true && result.events) {
							dispatchEvents(result.events);
						} else if (result && result.ok === false && result.reason === "unknown-owner") {
							requestReregister();
						}
						await new Promise(function (resolve) { setTimeout(resolve, PET_POLL_MS); });
					}
				}
				register();
				return function () {
					stopped = true;
					if (retry !== null) clearTimeout(retry);
					if (abort !== null) abort.abort();
				};
			}, [prefs.petMenu, petItemKey, lang]);

			react.useEffect(function () {
				let cancelled = false;
				// One dropped poll is usually a restart overlap, not a dead host: keep
				// showing the last good snapshot until two consecutive failures say the
				// service really is gone.
				function failed() {
					statusFailuresRef.current += 1;
					if (statusFailuresRef.current >= 2) setStatus(null);
				}
				async function load() {
					const seq = ++statusSeqRef.current;
					try {
						const result = await rpc("status");
						if (cancelled || seq !== statusSeqRef.current) return;
						if (result && result.ok === true) {
							statusFailuresRef.current = 0;
							setStatus(result.status);
						} else {
							failed();
						}
					} catch {
						if (!cancelled && seq === statusSeqRef.current) failed();
					}
				}
				function hidden() {
					try {
						return typeof document !== "undefined" && document.hidden === true;
					} catch (error) {
						return false;
					}
				}
				// An embedded tab that is not the active one pauses like a background
				// page: the host pane tells us through props.visible.
				function paused() {
					if (embedded && tabVisible === false) return true;
					return hidden();
				}
				// A background tab must not keep polling the host; it refreshes once
				// when it becomes visible again. The listener lives on window (the
				// event bubbles there) so no document-level listener is added.
				function poll() {
					if (!paused()) load();
				}
				function onVisible() {
					if (!paused()) load();
				}
				if (!paused()) load();
				const timer = setInterval(poll, open ? 5000 : 10000);
				if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
					window.addEventListener("visibilitychange", onVisible);
				}
				return function () {
					cancelled = true;
					statusSeqRef.current += 1;
					clearInterval(timer);
					if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
						window.removeEventListener("visibilitychange", onVisible);
					}
				};
			}, [open, tabVisible]);

			// The page dies with the host, so it counts down and then tries to close
			// itself. A scripted close is only guaranteed for scripted opens; when the
			// browser refuses, the dead card below offers a manual close instead.
			// One interval per countdown, never one per tick: depending on left tore it
			// down and rebuilt it every second, which let the countdown drift. The derived
			// flag also tears it down once the countdown reaches zero.
			const counting = closing !== null && left > 0;
			react.useEffect(function () {
				if (!counting) return undefined;
				const timer = setInterval(function () {
					setLeft(function (value) { return value > 0 ? value - 1 : 0; });
				}, 1000);
				return function () {
					clearInterval(timer);
				};
			}, [closing, counting]);

			react.useEffect(function () {
				if (closing === null || closing.action !== "restart" || left > 0) return;
				if (!closeAttemptedRef.current) {
					closeAttemptedRef.current = true;
					closeSelf();
				}
				setPhase("dead");
			}, [closing, left]);

			// Every other open tab learns that the host is going away, not just this one.
			react.useEffect(function () {
				if (typeof BroadcastChannel === "undefined") return undefined;
				let channel = null;
				try {
					channel = new BroadcastChannel(CLOSING_CHANNEL);
				} catch (error) {
					return undefined;
				}
				channel.onmessage = function (event) {
					const data = event && event.data;
					if (data === null || typeof data !== "object" || data.type !== "closing") return;
					beginClosing(data.action === "stop" ? "stop" : "restart", { peer: true });
				};
				return function () {
					try {
						channel.close();
					} catch (error) {
						// Closing an already closed channel is not an error worth reporting.
					}
				};
			}, []);

			/**
			 * Sit beside the update pill instead of on top of it: measure the
			 * neighbouring overlay entry (dsh-auto-update owns the corner) and align
			 * to its baseline, falling back to the plain corner when it is absent.
			 */
			const [anchor, setAnchor] = react.useState(null);
			const anchorRef = react.useRef(null);

			react.useEffect(function () {
				if (embedded) return undefined;
				if (typeof document === "undefined" || typeof window === "undefined") return undefined;
				let scheduled = null;
				function measure() {
					const selectors = [".dau-pill", ".dau-root"];
					let right = 12;
					let bottom = 12;
					let found = false;
					for (const selector of selectors) {
						const neighbour = document.querySelector(selector);
						if (neighbour === null) continue;
						const rect = neighbour.getBoundingClientRect();
						if (!rect || rect.width <= 0 || rect.height <= 0) continue;

						found = true;
						right = Math.max(right, Math.round(window.innerWidth - rect.left + 8));
						bottom = Math.max(bottom, Math.round(window.innerHeight - rect.bottom));
					}
					const next = found ? { right: right, bottom: bottom } : null;
					const previous = anchorRef.current;
					if (next === null ? previous === null : previous !== null && previous.right === next.right && previous.bottom === next.bottom) return;
					anchorRef.current = next;
					setAnchor(next);
				}
				function scheduleMeasure() {
					if (scheduled !== null) return;
					scheduled = setTimeout(function () {
						scheduled = null;
						measure();
					}, 120);
				}
				measure();
				const retries = [setTimeout(measure, 500), setTimeout(measure, 1800)];
				window.addEventListener("resize", measure);
				/** The overlay entry this panel sits beside, or null when absent. */
				function neighbourNode() {
					for (const selector of [".dau-pill", ".dau-root"]) {
						const found = document.querySelector(selector);
						if (found !== null) return found;
					}
					return null;
				}
				/**
				 * The app repaints constantly (streaming answers, hover styles), and
				 * measuring on every repaint forces a layout read for nothing. Only a
				 * change to the neighbour itself can move this button: its appearance,
				 * its replacement, or content moving inside it.
				 */
				let knownNeighbour = neighbourNode();
				function onMutations(records) {
					const current = neighbourNode();
					if (current !== knownNeighbour) {
						knownNeighbour = current;
						scheduleMeasure();
						return;
					}
					if (knownNeighbour === null) return;
					const container = knownNeighbour.parentElement || null;
					for (const record of records) {
						const target = record && record.target;
						if (!target) continue;
						if (target === knownNeighbour || target === container) {
							scheduleMeasure();
							return;
						}
						try {
							if (typeof knownNeighbour.contains === "function" && knownNeighbour.contains(target)) {
								scheduleMeasure();
								return;
							}
						} catch (error) {
							// A detached node says nothing about the neighbour.
						}
					}
				}
				let observer = null;
				try {
					if (typeof MutationObserver === "function" && document.body) {
						observer = new MutationObserver(onMutations);
						observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-corner"] });
					}
				} catch (error) {
					observer = null;
				}
				return function () {
					retries.forEach(clearTimeout);
					if (scheduled !== null) clearTimeout(scheduled);
					if (observer !== null) observer.disconnect();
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
				if (embedded || !open) return undefined;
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

			// Move focus into the dialog on open and hand it back to the launcher on
			// close, so keyboard users are never dropped into the page body.
			react.useEffect(function () {
				if (embedded) return undefined;
				if (open) {
					wasOpenRef.current = true;
					const timer = setTimeout(function () {
						if (cardRef.current && typeof cardRef.current.focus === "function") cardRef.current.focus();
					}, 0);
					return function () { clearTimeout(timer); };
				}
				if (!wasOpenRef.current) return undefined;
				wasOpenRef.current = false;
				const timer = setTimeout(function () {
					if (entryRef.current && typeof entryRef.current.focus === "function") entryRef.current.focus();
				}, 0);
				return function () { clearTimeout(timer); };
			}, [open]);

			/** The accent the corner button paints with, or null to keep the theme's. */
			function accentStyle() {
				return accentStyleFor(prefs, themeAccent);
			}

			function rootProps() {
				const accent = accentStyle();
				if (embedded) {
					return accent === null
						? { className: "dsc-root dsc-root-embedded" }
						: { className: "dsc-root dsc-root-embedded", style: accent };
				}
				if (anchor === null) return accent === null ? { className: "dsc-root" } : { className: "dsc-root", style: accent };
				const style = accent === null ? {} : Object.assign({}, accent);
				style.right = anchor.right + "px";
				style.bottom = anchor.bottom + "px";
				return { className: "dsc-root", style: style };
			}

			/** Ask the host (which shells out to npm) whether a newer harness exists. */
			async function check(silent) {
				// Rendered state cannot stop two calls in the same tick, and the pet
				// menu does exactly that; the ref closes that window.
				if (checkBusyRef.current) {
					// Remember the intent instead of dropping it: the first open's silent
					// check must not swallow the visible one behind it.
					if (!silent) checkPendingRef.current = true;
					return;
				}
				checkBusyRef.current = true;
				const seq = ++checkSeqRef.current;
				setChecking(true);
				setCompat(null);
				if (!silent) setMessage(null);
				try {
					const result = await rpc("check-update");
					if (seq !== checkSeqRef.current) return;
					if (result && result.ok) {
						setUpdateInfo(result.update);
						// A background check must never move the user out of a confirmation
						// or a closing countdown; it only refreshes the update information.
						if (!silent && phaseRef.current === "idle") {
							setMessage(result.update.updateAvailable
								? t("msg.found", { from: result.update.installed, to: result.update.latest })
								: t("msg.current", { version: result.update.latest }));
						}
					} else if (!silent && phaseRef.current === "idle") {
						setMessage(t("msg.checkFailed", {
							detail: result && result.error && result.error.message ? result.error.message : t("msg.unknown")
						}));
					}
				} catch (error) {
					if (seq === checkSeqRef.current && !silent && phaseRef.current === "idle") {
						setMessage(t("msg.checkFailed", { detail: error && error.message ? error.message : String(error) }));
					}
				} finally {
					checkBusyRef.current = false;
					if (seq === checkSeqRef.current) setChecking(false);
					if (checkPendingRef.current) {
						checkPendingRef.current = false;
						check(false);
					}
				}
			}

			/** Ask the host which installed plugins reject the version we are about to install. */
			async function checkCompatibility() {
				if (compatBusyRef.current) return;
				compatBusyRef.current = true;
				const seq = ++compatSeqRef.current;
				setCompat(null);
				setMessage(null);
				// Keep the ref current without waiting for a render: the promise can
				// settle before React has painted the intermediate state.
				phaseRef.current = "checking-compat";
				setPhase("checking-compat");
				try {
					const result = await rpc("check-plugin-compat", { version: updateInfo && updateInfo.latest });
					if (seq !== compatSeqRef.current) return;
					if (result && result.ok && result.compatibility) {
						setCompat(result.compatibility);
					} else {
						setCompat({ error: result && result.error ? result.error : { message: t("msg.unknown") } });
					}
				} catch (error) {
					if (seq === compatSeqRef.current) {
						setCompat({ error: { message: error && error.message ? error.message : String(error) } });
					}
				} finally {
					if (seq === compatSeqRef.current) {
						compatBusyRef.current = false;
						if (phaseRef.current === "checking-compat") setPhase("confirm-update");
					}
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

			/** Pull a fresh snapshot after an action that changed a timer row. */
			function refreshStatus() {
				const seq = ++statusSeqRef.current;
				rpc("status").then(function (fresh) {
					if (seq === statusSeqRef.current && fresh && fresh.ok === true) {
						statusFailuresRef.current = 0;
						setStatus(fresh.status);
					}
				}).catch(function () {
					// The next poll reconciles the row; the action itself succeeded.
				});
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
							refreshStatus();
						} else if (method === "restart") {
							setMessage(payload && payload.update
								? t("msg.updateRestartStarted", { version: payload.update })
								: t("msg.restartStarted"));
							setLogPath(result.log === undefined || result.log === null ? null : String(result.log));
							beginClosing("restart");
						} else if (result.scheduled) {
							// A scheduled stop keeps the host alive for now, so the page must not
							// pretend to be going away: only an immediate stop ends it.
							setMessage(result.waitForIdle
								? t("msg.stopWhenIdle")
								: t("msg.stopScheduled", { when: clockText(result.dueAt) }));
						} else {
							setMessage(t("msg.stopped"));
							beginClosing("stop");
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

			/** Tell the other open tabs that this host is going away. */
			function announceClosing(action) {
				broadcastClosing(action);
			}

			/** Start the "this page is going away" countdown once per host shutdown. */
			function beginClosing(action, options) {
				if (closingRef.current !== null) return;
				const peer = Boolean(options && options.peer);
				const next = { action: action === "stop" ? "stop" : "restart", peer: peer };
				closingRef.current = next;
				closeAttemptedRef.current = false;
				setClosing(next);
				if (next.action === "stop") {
					// A stop is not followed by a fresh page, so there is nothing to count
					// down to: the panel states the fact and leaves closing to the user.
					setPhase("dead");
				} else {
					setLeft(prefsRef.current.closeSeconds);
					setPhase("closing");
				}
				if (!peer) announceClosing(next.action);
			}

			function stayOpen() {
				closingRef.current = null;
				setClosing(null);
				setLeft(0);
				setCloseBlocked(false);
				setPhase("idle");
			}

			/**
			 * Ask the browser to close the tab. Only a tab opened by script may be
			 * closed this way, so a refusal is reported instead of being swallowed.
			 */
			function closeSelf() {
				try {
					if (typeof window !== "undefined" && typeof window.close === "function") window.close();
				} catch (error) {
					// The browser owns this decision; the note below covers a refusal.
				}
				setTimeout(function () {
					setCloseBlocked(true);
				}, 400);
			}

			// macOS uses Cmd where Windows and Linux use Ctrl for closing a tab; the
			// host reports its platform in status, so the hint names the right key.
			const closeShortcut = status && status.platform === "darwin" ? "Cmd+W" : "Ctrl+W";

			function closingNote() {
				if (phase !== "closing") return null;
				const action = closing && closing.action === "stop" ? "stop" : "restart";
				const key = closing && closing.peer
					? "msg.peerClosing"
					: action === "stop" ? "msg.closingStop" : "msg.closingRestart";
				return [
					h("div", { className: "dsc-note dsc-warn dsc-countdown", key: "closing" }, t(key, { n: left })),
					closeBlocked ? h("div", { className: "dsc-note", key: "close-blocked" }, t("msg.closeBlocked", { shortcut: closeShortcut })) : null
				];
			}

			function closingActions() {
				return h("div", { className: "dsc-actions" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-primary",
						title: t("hint.closeTab", { shortcut: closeShortcut }),
						onClick: function () { closeSelf(); }
					}, t("action.closeTab")),
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						onClick: function () { stayOpen(); }
					}, t("action.stayOpen")));
			}

			/** The page outlived the host: say so and offer the only remaining action. */
			function deadCard() {
				const stopped = closing !== null && closing.action === "stop";
				return h("div", rootProps(),
					h("div", { className: "dsc-card dsc-dead", "data-embedded": embedded ? "true" : "false" },
						h("div", { className: "dsc-head" },
							h("span", { className: "dsc-dot", "data-state": "offline" }),
							h("span", { className: "dsc-title" }, t(stopped ? "dead.stopTitle" : "dead.restartTitle"))),
						h("div", { className: "dsc-note" }, t(stopped ? "dead.stopText" : "dead.restartText")),
						logPath === null || stopped
							? null
							: h("div", { className: "dsc-note dsc-path", title: logPath }, t("dead.log", { path: logPath })),
						closeBlocked ? h("div", { className: "dsc-note dsc-warn" }, t("msg.closeBlocked", { shortcut: closeShortcut })) : null,
						h("div", { className: "dsc-actions" },
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-primary",
								title: t("hint.closeTab", { shortcut: closeShortcut }),
								onClick: function () { closeSelf(); }
							}, t("action.closeTab")))));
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
			const scheduledRestart = status && status.scheduledRestart ? status.scheduledRestart : null;
			// The recurring plan lives on the host; an older host answers without it.
			const recurring = status && status.recurring && typeof status.recurring === "object" ? status.recurring : null;
			const lastScheduled = status && status.lastScheduledRestart ? status.lastScheduledRestart : null;
			// A stop that was cancelled by live work at its due time, so a countdown
			// that vanished without a trace is explained instead of looking ignored.
			const lastStop = status && status.lastStop ? status.lastStop : null;
			const stopDeferred = lastStop !== null && lastStop.outcome === "deferred"
				&& Number.isFinite(Date.parse(lastStop.at)) && Date.now() - Date.parse(lastStop.at) < 10 * 60 * 1000;
			// An accepted restart or stop is already on its way out, usually because
			// another tab asked for it; a second request would only be refused. This
			// page's own request is excluded: it owns the closing/ pending phase.
			const hostPending = closing === null && phase !== "pending" && status !== null
				&& (status.pending === "restart" || status.pending === "stop")
				? status.pending
				: null;
			// Only an interruption explains itself as a warning; a cancellation the
			// user asked for is acknowledged in the message line instead. A new plan
			// also makes the old notice irrelevant.
			const scheduledCancelled = lastScheduled !== null && lastScheduled.outcome === "cancelled"
				&& lastScheduled.reason !== "user"
				&& scheduledRestart === null
				&& Number.isFinite(Date.parse(lastScheduled.at)) && Date.now() - Date.parse(lastScheduled.at) < 10 * 60 * 1000;
			// The host defaults to the safety gate; only an explicit false lifts it.
			const safetyOn = !(status && status.safety && status.safety.enabled === false);
			const guarded = safetyOn && activeCount > 0;
			// An armed restart inside the warning window earns a banner with a
			// postpone button; the countdown ticks once a second only while active.
			const [warnTick, setWarnTick] = react.useState(0);
			const warningDue = scheduledRestart !== null && scheduledRestart.dueAt
				? scheduledRestart.dueAt
				: recurring !== null && recurring.armed && recurring.nextAt ? recurring.nextAt : null;
			const warningMs = warningDue === null ? NaN : Date.parse(warningDue) - Date.now();
			// A due time more than a poll behind is stale, not imminent: the host
			// fires on time, so an old timestamp must not pin the banner forever.
			const warningActive = Number.isFinite(warningMs) && warningMs <= WARNING_WINDOW_MS && warningMs >= -5000;
			const warning = warningActive ? { ms: Math.max(0, warningMs), recurring: scheduledRestart === null } : null;
			react.useEffect(function () {
				if (warningDue === null) return undefined;
				const due = Date.parse(warningDue);
				if (!Number.isFinite(due) || due - Date.now() < -5000) return undefined;
				const wait = due - Date.now() - WARNING_WINDOW_MS;
				if (wait > 0) {
					// Outside the window: one timeout flips the render into it.
					const timer = setTimeout(function () { setWarnTick(function (v) { return v + 1; }); }, wait);
					return function () { clearTimeout(timer); };
				}
				const id = setInterval(function () { setWarnTick(function (v) { return v + 1; }); }, 1000);
				return function () { clearInterval(id); };
			}, [warningDue, warningActive]);

			// One bubble per restart result: the first status carrying a fresh
			// terminal entry speaks it, and localStorage keeps other tabs quiet.
			const petSaidRef = react.useRef(false);
			const petSayingRef = react.useRef(false);
			react.useEffect(function () {
				if (embedded || petSaidRef.current || petSayingRef.current || !prefs.petMenu || petItemKey === "" || !petReady || status === null) return;
				const entry = status.history && status.history.lastRestart ? status.history.lastRestart : null;
				if (entry === null || typeof entry.id !== "string") return;
				const at = Date.parse(entry.at);
				const age = Date.now() - at;
				if (!Number.isFinite(at) || age > PET_SAY_FRESH_MS || age < -5000) return;
				const duration = durationText(entry.durationMs);
				const text = entry.outcome === "relaunched"
					? (duration === null ? t("pet.sayRestartedPlain") : t("pet.sayRestarted", { duration: duration }))
					: entry.outcome === "failed" ? t("pet.sayRestartFailed") : null;
				if (text === null) return;
				let said = null;
				try { if (typeof localStorage !== "undefined") said = localStorage.getItem(PET_SAY_KEY); } catch (error) { /* optional */ }
				if (said === entry.id) return;
				petSayingRef.current = true;
				petSay(text, petApiFrom(props)).then(function (result) {
					petSayingRef.current = false;
					if (result && result.ok === true) {
						petSaidRef.current = true;
						try { if (typeof localStorage !== "undefined") localStorage.setItem(PET_SAY_KEY, entry.id); } catch (error) { /* optional */ }
					} else if (result && result.permanent === true) {
						petSaidRef.current = true;
					}
				}).catch(function () {
					// A rejected call is retryable, exactly like a transient refusal.
					petSayingRef.current = false;
				});
			}, [status, prefs.petMenu, petItemKey, lang, petReady]);
			const dotState = phase === "pending" || hostPending !== null
				? "pending"
				: !online
					? "offline"
					: guarded
						? "busy"
						: hasUpdate ? "update" : "online";

			/** Arm a restart for later; the host refuses when one is already pending. */
			function scheduleRestart(delayMs) {
				setBusy(true);
				setMessage(null);
				rpc("schedule-restart", { delayMs: delayMs, returnTo: currentView() }).then(function (result) {
					setBusy(false);
					setScheduleOpen(false);
					if (!result || result.ok !== true) {
						setMessage(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
						return;
					}
					setMessage(t("schedule.armed", { time: clockText(result.dueAt) }));
				}).catch(function (error) {
					setBusy(false);
					setMessage(error && error.message ? error.message : String(error));
				});
			}

			function cancelSchedule() {
				setBusy(true);
				setMessage(null);
				rpc("cancel-schedule", {}).then(function (result) {
					setBusy(false);
					if (!result || result.ok !== true) {
						setMessage(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
						return;
					}
					setMessage(t("schedule.cancelDone"));
					// Refresh at once: waiting for the next poll leaves a cancelled row
					// on screen long enough to look like the click did nothing.
					refreshStatus();
				}).catch(function (error) {
					setBusy(false);
					setMessage(error && error.message ? error.message : String(error));
				});
			}

			/** Push the armed restart ten minutes later, then refresh the row at once. */
			function postponeRestart() {
				setBusy(true);
				setMessage(null);
				rpc("postpone-restart", { delayMs: POSTPONE_MS }).then(function (result) {
					setBusy(false);
					if (!result || result.ok !== true) {
						setMessage(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
						return;
					}
					const at = result.dueAt || result.nextAt;
					setMessage(t("msg.postponed", { time: at ? clockText(at) : "" }));
					// Same immediate refresh as cancelSchedule: an in-flight poll must
					// not restore the old due time over the postponed one.
					refreshStatus();
				}).catch(function (error) {
					setBusy(false);
					setMessage(error && error.message ? error.message : String(error));
				});
			}

			function openCard() {
				setOpen(true);
				// First open runs one background check so the panel can show the state
				// without the user pressing anything; a failure stays silent there.
				if (!autoChecked.current) {
					autoChecked.current = true;
					check(true);
				}
			}

			/**
			 * A pet menu click is the first step, never the action itself: destructive
			 * items arm the same inline confirmation the panel buttons use, so the
			 * safety gate and the second click stay in one place.
			 */
			function petQuickAction(label, petId) {
				if (typeof petId === "string" && petId !== "") {
					try { if (typeof localStorage !== "undefined") localStorage.setItem(PET_LAST_KEY, petId); } catch (error) { /* optional */ }
				}
				openCard();
				// A dead host, a closing countdown or a running action owns the phase.
				if (phase === "dead" || phase === "closing" || busy || phase === "pending" || phase === "checking-compat") return;
				if (label === t("pet.restart")) {
					setMessage(null);
					setPhase(guarded ? "blocked-restart" : "confirm-restart");
				} else if (label === t("pet.stop")) {
					setMessage(null);
					setPhase(guarded ? "blocked-stop" : "confirm-stop");
				} else if (label === t("pet.update")) {
					check(false);
				}
				// The plain "service control" item (or an unknown label) just opens.
			}
			petActionRef.current = petQuickAction;

			if (!open) {
				// petOnly is the user's intent, but hiding the corner button is only safe
				// while the pet menu is really registered. A failed registration (a full
				// registry, a broken pet version) must leave a way into the panel, so the
				// button comes back; the first attempt counts as pending to avoid a blink.
				const petClientPresent = petApiFrom(props) !== null;
				const petOwnsEntry = petReady || (!petAttempted && petClientPresent);
				if (prefs.petOnly && prefs.petMenu && petOwnsEntry) return null;
				const tipTitle = online
					? t("tip.running", { port: status.port === null ? "-" : status.port })
					: t("tip.offline");
				const tipSub = guarded
					? t("tip.busy", { n: activeCount })
					: hasUpdate
						? t("tip.update", { version: updateInfo.latest })
						: t("tip.expand");
				// An armed timer is the most actionable fact about the service: it
				// earns its own tooltip line instead of hiding inside the card.
				const tipTimer = warning !== null
					? (warning.ms > 0 ? t("tip.restartSoon", { n: Math.ceil(warning.ms / 1000) }) : t("warn.restartSoonNow"))
					: scheduledRestart !== null
						? t("tip.scheduledRestart", { time: clockText(scheduledRestart.dueAt) })
						: scheduled !== null
							? (scheduled.dueAt === null || scheduled.dueAt === undefined ? t("tip.scheduledStopIdle") : t("tip.scheduledStop", { time: clockText(scheduled.dueAt) }))
							: null;
				return h("div", rootProps(),
					h("div", { className: "dsc-entry" },
						h("button", {
							type: "button",
							className: "dsc-icon",
							"data-custom": prefs.icon === "custom" && prefs.customIcon !== "" ? "true" : "false",
							ref: entryRef,
							"aria-label": t("panel.aria"),
							"aria-haspopup": "dialog",
							"aria-expanded": "false",
							onClick: openCard
						},
							prefs.icon === "custom" && prefs.customIcon !== ""
								? h("img", { className: "dsc-icon-img", src: prefs.customIcon, alt: "", draggable: false })
								: h(ICONS[prefs.icon] || PowerIcon),
							h("span", { className: "dsc-badge", "data-state": dotState })),
						h("span", { className: "dsc-tip" },
							h("span", { className: "dsc-tip-line" }, tipTitle),
							h("span", { className: "dsc-tip-line dsc-tip-dim" }, tipSub),
							tipTimer === null ? null : h("span", { className: "dsc-tip-line dsc-tip-dim" }, tipTimer))));
			}

			if (phase === "dead") return deadCard();

			const confirmRestart = phase === "confirm-restart";
			const confirmStop = phase === "confirm-stop";
			const confirmUpdate = phase === "confirm-update";
			const blockedRestart = phase === "blocked-restart";
			const blockedStop = phase === "blocked-stop";
			const locked = busy || phase === "pending" || hostPending !== null;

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

			/** Open the harness log folder, the suggestion a repeated failure earns. */
			function openLogFolder() {
				if (busy) return;
				setBusy(true);
				setMessage(null);
				rpc("open-logs").then(function (result) {
					setBusy(false);
					if (result && result.ok === true) {
						setMessage(t("settings.logs.opened"));
						return;
					}
					setMessage(t("settings.logs.failed", {
						detail: result && result.error && result.error.message ? result.error.message : t("msg.unknown")
					}));
				}).catch(function (error) {
					setBusy(false);
					setMessage(t("settings.logs.failed", { detail: error && error.message ? error.message : String(error) }));
				});
			}

			function diagnosisNote() {
				if (diagnosis === null) return null;
				const code = typeof diagnosis.code === "string" ? diagnosis.code : "restart-failed";
				const key = "diag." + code.replace(/-([a-z])/g, function (match, letter) {
					return letter.toUpperCase();
				});
				// A host newer than this panel can report a code this dictionary does
				// not know yet; its own sentence beats printing a raw key.
				const translated = t(key);
				const sentence = translated !== key
					? translated
					: typeof diagnosis.message === "string" && diagnosis.message !== ""
						? diagnosis.message
						: t("diag.restartFailed");
				const streak = history && history.failureStreak >= 2
					? t("msg.failureStreak", { n: history.failureStreak }) + " · "
					: "";
				// The same two actions the host suggests for a failure, one click away.
				const actions = [];
				if (lastRestart !== null && typeof lastRestart.log === "string" && lastRestart.log !== "") {
					actions.push(h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						key: "diag-log",
						disabled: locked,
						onClick: function () { setLogOpen(true); setSelfCheckOpen(false); setHistoryOpen(false); setPluginCompatOpen(false); }
					}, t("log.open")));
				}
				if (history !== null && typeof history.failureStreak === "number" && history.failureStreak >= 2) {
					actions.push(h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						key: "diag-logs",
						disabled: locked,
						onClick: openLogFolder
					}, t("settings.logs.action")));
				}
				return h("div", { className: "dsc-note dsc-warn" },
					streak + sentence,
					actions.length === 0 ? null : h("div", { className: "dsc-actions" }, actions));
			}

			function outcomeText(entry) {
				if (entry === null) return "-";
				const outcome = entry.outcome === null || entry.outcome === undefined ? "pending" : entry.outcome;
				return t("outcome." + (DICT[lang]["outcome." + outcome] === undefined ? "unknown" : outcome));
			}

			function durationText(value) {
				if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
				if (value < 1000) return t("lastRestart.unit.ms", { n: Math.round(value) });
				if (value < 60000) return t("lastRestart.unit.s", { n: (value / 1000).toFixed(1) });
				const total = Math.round(value / 1000);
				return t("lastRestart.unit.min", { m: Math.floor(total / 60), s: total % 60 });
			}

			function lastRestartText(entry) {
				const parts = [outcomeText(entry)];
				const duration = entry === null ? null : durationText(entry.durationMs);
				if (duration !== null) parts.push(t("lastRestart.duration", { value: duration }));
				const trigger = entry !== null && entry.trigger === "watchdog"
					? t("lastRestart.trigger.watchdog")
					: entry !== null && entry.trigger === "schedule"
						? t("lastRestart.trigger.schedule")
						: entry !== null && entry.trigger === "manual" ? t("lastRestart.trigger.manual") : null;
				if (trigger !== null) parts.push(trigger);
				return parts.join(" · ");
			}

			/** Collapse the declared ranges into a line, grouping identical ones. */
			function requirementText(requirements) {
				if (!requirements || typeof requirements !== "object") return "";
				const groups = new Map();
				Object.keys(requirements).forEach(function (key) {
					const label = key === "engines.dsh" ? "engines.dsh" : key.replace("peerDependencies.", "");
					const range = String(requirements[key]);
					const bucket = groups.get(range);
					if (bucket) bucket.push(label);
					else groups.set(range, [label]);
				});
				const parts = [];
				groups.forEach(function (labels, range) {
					if (parts.length >= 3) return;
					const head = labels.length <= 2 ? labels.join(", ") : t("pluginCompat.requirements.many", { n: labels.length });
					parts.push(head + " " + range);
				});
				if (groups.size > parts.length) parts.push(t("pluginCompat.requirements.more", { n: groups.size - parts.length }));
				return parts.join(" · ");
			}

			/** The pre-update compatibility verdict, including the "could not check" case. */
			function compatNote() {
				if (compat === null) return null;
				if (compat.error) {
					return h("div", { className: "dsc-note dsc-warn" },
						t("msg.compatFailed", { detail: compat.error.message || t("msg.unknown") }));
				}
				const plugins = Array.isArray(compat.plugins) ? compat.plugins : [];
				if (plugins.length === 0) {
					if (compat.checked === 0 && compat.total > 0) {
						return h("div", { className: "dsc-note dsc-warn" }, t("msg.compatUnreadable"));
					}
					const skipped = compat.skipped > 0 ? " " + t("msg.compatSkipped", { n: compat.skipped }) : "";
					return h("div", { className: "dsc-note" },
						t("msg.compatOk", { count: compat.checked, version: compat.target }) + skipped);
				}
				return h("div", { className: "dsc-compat" },
					h("div", { className: "dsc-note dsc-warn" },
						t("msg.compatWarning", { count: plugins.length, version: compat.target })),
					h("div", { className: "dsc-compat-list" },
						plugins.map(function (plugin, index) {
							const suffix = plugin.enabled === false ? " · " + t("compat.disabled") : "";
							return h("div", { className: "dsc-compat-item", key: "compat-" + index },
								h("span", { className: "dsc-compat-name", title: plugin.name },
									plugin.name + (plugin.version ? " @ " + plugin.version : "") + suffix),
								h("span", { className: "dsc-compat-req" }, requirementText(plugin.requirements)));
						})),
					h("div", { className: "dsc-note" }, t("msg.compatHint")),
					compat.skipped > 0
						? h("div", { className: "dsc-note" }, t("msg.compatSkipped", { n: compat.skipped }))
						: null);
			}

			function stopActions() {
				if (scheduled !== null) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { run("cancel-stop", {}, "msg.cancelling"); }
						}, t("action.cancelScheduled")));
				}
				if (confirmStop) {
					return [
						h("div", { className: "dsc-note dsc-warn", key: "stop-note" }, t("msg.confirmStopNote")),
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
					return [
						h("div", { className: "dsc-note dsc-warn", key: "restart-note" }, t("msg.confirmRestartNote")),
						h("div", { className: "dsc-actions", key: "restart-confirm" },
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
							}, t("action.cancel")))
					];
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
				if (phase === "checking-compat") {
					return h("div", { className: "dsc-note" }, t("msg.compatChecking"));
				}
				if (confirmUpdate) {
					const incompatible = compat !== null && !compat.error
						&& Array.isArray(compat.plugins) && compat.plugins.length > 0;
					return [
						compatNote(),
						h("div", { className: "dsc-actions", key: "update-confirm" },
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-primary",
								disabled: locked,
								onClick: function () { restartWith({ update: updateInfo.latest }); }
							}, incompatible ? t("action.updateRestartWarn") : t("action.updateRestart")),
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost",
								disabled: locked,
								onClick: function () { setPhase("idle"); }
							}, t("action.cancel")))
					].filter(Boolean);
				}
				if (scheduledRestart !== null) {
					return h("div", { className: "dsc-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							onClick: function () { cancelSchedule(); }
						}, t("schedule.cancel")));
				}
				return [
					scheduleOpen
						? h("div", { className: "dsc-chips", key: "schedule-chips" }, [5, 15, 30, 60].map(function (minutes) {
							return h("button", {
								type: "button",
								className: "dsc-chip",
								key: minutes,
								disabled: locked,
								onClick: function () { scheduleRestart(minutes * 60 * 1000); }
							}, minutes >= 60 ? t("schedule.hour") : t("schedule.min", { n: minutes }));
						}).concat([
							h("input", {
								type: "number",
								className: "dsc-num",
								key: "schedule-custom",
								min: "1",
								max: "60",
								step: "1",
								placeholder: t("schedule.custom"),
								"aria-label": t("schedule.custom"),
								value: scheduleCustom,
								disabled: locked,
								onChange: function (event) { setScheduleCustom(event && event.target ? event.target.value : ""); }
							}),
							h("button", {
								type: "button",
								className: "dsc-chip-apply",
								key: "schedule-custom-apply",
								disabled: locked,
								onClick: function () {
									const minutes = Number(scheduleCustom);
									if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) {
										setMessage(t("schedule.customInvalid"));
										return;
									}
									scheduleRestart(Math.round(minutes * 60 * 1000));
								}
							}, t("schedule.apply"))
						]))
						: null,
					h("div", { className: "dsc-actions", key: "idle-actions" },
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
						}, t("action.stop")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost",
							disabled: locked,
							title: t("schedule.pick"),
							onClick: function () { setScheduleOpen(!scheduleOpen); }
						}, t("schedule.later")))
				].filter(Boolean);
			}

			return h("div", rootProps(),
				h("div", {
					className: "dsc-card",
					ref: cardRef,
					tabIndex: -1,
					role: embedded ? undefined : "dialog",
					"aria-modal": embedded ? undefined : "true",
					"aria-labelledby": embedded ? undefined : "dsc-panel-title",
					"data-wide": logOpen || selfCheckOpen || historyOpen || pluginCompatOpen || notesOpen ? "true" : "false",
					"data-embedded": embedded ? "true" : "false"
				},
					h("div", { className: "dsc-head" },
						h("span", { className: "dsc-dot", "data-state": dotState }),
						h("span", { className: "dsc-title", id: embedded ? undefined : "dsc-panel-title" }, t("panel.title")),
						embedded ? null : h("button", {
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
					row(t("row.memory"), online && status.resources ? bytesText(status.resources.rssBytes) : "-"),
					row(t("row.cpu"), online && status.resources ? percentText(status.resources.cpuPercent) : "-"),
					row(t("row.version"), online && status.version ? status.version : "-"),
					updateInfo === null ? null : row(t("row.latest"), updateInfo.latest, hasUpdate ? t("row.latest.available") : t("row.latest.current")),
					online && activity !== null
						? row(t("row.activity"), activeCount > 0 ? t("state.active", { n: activeCount }) : t("state.idle"))
						: null,
					scheduled === null
						? null
						: row(t("row.scheduled"), scheduled.dueAt === null ? t("msg.stopWhenIdle") : clockText(scheduled.dueAt)),
					scheduledRestart === null ? null : row(t("schedule.later"), clockText(scheduledRestart.dueAt)),
					recurring !== null && recurring.armed && recurring.nextAt
						? row(t("schedule.recurring"), t("recurring.next", { time: clockText(recurring.nextAt) }))
						: null,
					lastRestart === null ? null : row(t("row.lastRestart"), lastRestartText(lastRestart)),
					row(t("log.title"), h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
						onClick: function () { setLogOpen(true); setSelfCheckOpen(false); setHistoryOpen(false); setPluginCompatOpen(false); setNotesOpen(false); }
					}, t("log.open"))),
					row(t("selfCheck.title"), h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
						onClick: function () { setSelfCheckOpen(true); setLogOpen(false); setHistoryOpen(false); setPluginCompatOpen(false); setNotesOpen(false); }
					}, t("selfCheck.open"))),
					row(t("history.title"), h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
						onClick: function () { setHistoryOpen(true); setLogOpen(false); setSelfCheckOpen(false); setPluginCompatOpen(false); setNotesOpen(false); }
					}, t("history.open"))),
				row(t("pluginCompat.title"), h("button", {
					type: "button",
					className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
					onClick: function () { setPluginCompatOpen(true); setLogOpen(false); setSelfCheckOpen(false); setHistoryOpen(false); setNotesOpen(false); }
				}, t("pluginCompat.open"))),
				row(t("notes.title"), h("button", {
					type: "button",
					className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
					onClick: function () { setNotesOpen(true); setLogOpen(false); setSelfCheckOpen(false); setHistoryOpen(false); setPluginCompatOpen(false); }
				}, t("notes.open"))),
					warning === null || phase === "dead" || phase === "closing" || phase === "pending"
						? null
						: h("div", { className: "dsc-note dsc-warn", key: "restart-warning" },
							h("div", null, warning.ms > 0 ? t("warn.restartSoon", { n: Math.ceil(warning.ms / 1000) }) : t("warn.restartSoonNow")),
							h("div", { className: "dsc-actions" },
								h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost",
									disabled: locked,
									onClick: postponeRestart
								}, t("action.postpone")),
								warning.recurring ? null : h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost",
									disabled: locked,
									onClick: cancelSchedule
								}, t("schedule.cancel")))),
					scheduledCancelled ? h("div", { className: "dsc-note dsc-warn" }, t("schedule.cancelled")) : null,
					stopDeferred ? h("div", { className: "dsc-note dsc-warn" }, t("msg.stopDeferred")) : null,
					hostPending === null ? null : h("div", { className: "dsc-note dsc-warn" }, t("msg.hostPending")),
					guarded ? h("div", { className: "dsc-note dsc-warn" }, t("msg.safetyNote")) : null,
					activeList(),
					diagnosisNote(),
					message === null ? null : h("div", { className: "dsc-note" }, message),
					closingNote(),
					phase === "closing" ? closingActions() : stopActions(),
					// The update bar belongs to the overview. Showing it under a
					// confirmation or a countdown lets a second action race the first.
					phase === "idle"
						? h("div", { className: "dsc-actions" },
							hasUpdate
								? h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost",
									disabled: locked,
									title: t("hint.update", { version: updateInfo.latest }),
									onClick: function () { setMessage(null); setCompat(null); checkCompatibility(); }
								}, t("action.updateTo", { version: updateInfo.latest }))
								: h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost",
									disabled: locked || checking,
									title: t("hint.check"),
									onClick: function () { check(false); }
								}, checking ? t("action.checking") : t("action.check")))
						: null,
					logOpen ? h(LogViewer, {
						focus: lastRestart !== null && typeof lastRestart.log === "string" ? lastRestart.log : null,
						onClose: function () { setLogOpen(false); }
					}) : null,
					selfCheckOpen ? h(SelfCheck, { onClose: function () { setSelfCheckOpen(false); } }) : null,
					historyOpen ? h(HistoryView, { onClose: function () { setHistoryOpen(false); } }) : null,
					pluginCompatOpen ? h(PluginCompatibilityView, {
						version: online && status.version ? status.version : "",
						latest: updateInfo && updateInfo.latest ? updateInfo.latest : "",
						onClose: function () { setPluginCompatOpen(false); }
					}) : null,
					notesOpen ? h(HarnessNotesView, {
						version: online && status.version ? status.version : "",
						latest: updateInfo && updateInfo.latest ? updateInfo.latest : "",
						onClose: function () { setNotesOpen(false); }
					}) : null));
		}
		//#endregion
		//#region settings
		/**
		 * The settings page contributed to the harness Settings dialog.
		 *
		 * Preferences that only shape this panel (countdown, glyph) live in the
		 * browser's localStorage, so they apply without a host round trip. Autostart
		 * is the one preference the host owns: it is read from, and written to, the
		 * single shortcut file the plugin manages.
		 */
		/**
		 * What changed in each published dsh version. GitHub releases are the only
		 * changelog the harness publishes, so the host reads them once and caches
		 * them for ten minutes; this view only picks a version and a language.
		 */
		function HarnessNotesView(props) {
			const [notes, setNotes] = react.useState(null);
			const [phase, setPhase] = react.useState("loading");
			const [message, setMessage] = react.useState("");
			const [selected, setSelected] = react.useState("");
			const [onlyNewer, setOnlyNewer] = react.useState(false);
			const [english, setEnglish] = react.useState(false);
			const [, bumpLang] = react.useState(0);
			const started = react.useRef(false);
			const loadSeq = react.useRef(0);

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

			function load(refresh) {
				const seq = ++loadSeq.current;
				setPhase("loading");
				setMessage("");
				rpc("harness-notes", { refresh: refresh === true, limit: 15 }).then(function (result) {
					if (seq !== loadSeq.current) return;
					if (!result || result.ok !== true || !result.notes) {
						const code = result && result.error && typeof result.error.code === "string" ? result.error.code : "";
						setPhase("failed");
						if (code === "rate-limited") {
							setMessage(t("notes.rateLimited"));
						} else if (code === "unknown-endpoint" || code === "not-found") {
							setMessage(t("pluginVersion.hostOutdated"));
						} else {
							setMessage(result && result.error && typeof result.error.message === "string" && result.error.message !== ""
								? result.error.message
								: "-");
						}
						return;
					}
					const list = Array.isArray(result.notes.releases) ? result.notes.releases : [];
					setNotes(list);
					setSelected(function (current) {
						const kept = list.filter(function (item) { return item && item.version === current; });
						if (kept.length > 0) return current;
						return list.length > 0 && list[0] && typeof list[0].version === "string" ? list[0].version : "";
					});
					setPhase(list.length === 0 ? "empty" : "ready");
				}).catch(function (error) {
					if (seq !== loadSeq.current) return;
					setPhase("failed");
					setMessage(error && error.message ? error.message : "-");
				});
			}

			react.useEffect(function () {
				if (started.current) return;
				started.current = true;
				load(false);
			}, []);

			const hostVersion = props && typeof props.version === "string" ? props.version : "";
			const latestVersion = props && typeof props.latest === "string" && props.latest !== "" ? props.latest : null;
			const list = notes === null ? [] : notes.filter(function (item) { return item && typeof item.version === "string"; });
			const visible = onlyNewer && hostVersion !== ""
				? list.filter(function (item) { return item.newer !== false; })
				: list;
			const current = visible.filter(function (item) { return item.version === selected; })[0] || visible[0] || null;
			const blocks = current === null
				? []
				: (english && Array.isArray(current.en) && current.en.length > 0 ? current.en : (Array.isArray(current.zh) ? current.zh : []));
			const label = function (item) {
				const marks = [];
				if (hostVersion !== "" && item.version === hostVersion) marks.push(t("notes.current"));
				if (latestVersion !== null && item.version === latestVersion) marks.push(t("notes.latest"));
				if (item.prerelease === true) marks.push(t("notes.prerelease"));
				return item.version + (marks.length > 0 ? " · " + marks.join(" · ") : "");
			};
			const head = h("div", { className: "dsc-log-head" },
				h("span", { className: "dsc-log-title" }, t("notes.title")),
				h("div", { className: "dsc-log-tools" },
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost",
						disabled: phase === "loading",
						onClick: function () { load(true); }
					}, phase === "loading" ? t("notes.loading") : t("notes.refresh")),
					props && typeof props.onClose === "function"
						? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost", onClick: props.onClose }, t("panel.collapse"))
						: null));
			const controls = h("div", { className: "dsc-pin" },
				visible.length === 0
					? h("span", { className: "dsc-log-note" }, t("notes.empty"))
					: h("select", {
						className: "dsc-pin-select",
						value: current === null ? "" : current.version,
						"aria-label": t("notes.title"),
						onChange: function (event) {
							setSelected(event && event.target ? String(event.target.value) : "");
						}
					}, visible.map(function (item) {
						return h("option", { key: "notes-" + item.version, value: item.version }, label(item));
					})),
				h("button", {
					type: "button",
					className: "dsc-toggle",
					"data-on": onlyNewer ? "true" : "false",
					"aria-label": t("notes.onlyNewer"),
					onClick: function () { setOnlyNewer(!onlyNewer); }
				}, t("notes.onlyNewer")),
				h("button", {
					type: "button",
					className: "dsc-toggle",
					"data-on": english ? "true" : "false",
					"aria-label": english ? t("notes.lang.zh") : t("notes.lang.en"),
					onClick: function () { setEnglish(!english); }
				}, english ? t("notes.lang.zh") : t("notes.lang.en")));
			let body;
			if (phase === "failed") {
				body = h("div", { className: "dsc-log-note dsc-warn" }, t("notes.failed", { detail: message === "" ? "-" : message }));
			} else if (phase === "loading" && notes === null) {
				body = h("div", { className: "dsc-log-note" }, t("notes.loading"));
			} else if (visible.length === 0) {
				body = h("div", { className: "dsc-log-note" }, onlyNewer ? t("notes.noNewer") : t("notes.empty"));
			} else if (current === null) {
				body = h("div", { className: "dsc-log-note" }, t("notes.empty"));
			} else {
				body = [
					h("div", { className: "dsc-notes-meta", key: "meta" },
						h("span", null, current.prerelease === true ? t("notes.prerelease") : t("notes.stable")),
						typeof current.publishedAt === "string" && current.publishedAt !== ""
							? h("span", null, t("notes.published", { date: current.publishedAt.slice(0, 10) }))
							: null,
						h("span", null, t("notes.summary", { n: visible.length })),
						current.compareUrl ? h("a", { className: "dsc-notes-link", href: current.compareUrl, target: "_blank", rel: "noreferrer" }, t("notes.compare")) : null,
						h("a", { className: "dsc-notes-link", href: current.url, target: "_blank", rel: "noreferrer" }, t("notes.source"))),
					blocks.length === 0
						? h("div", { className: "dsc-log-note", key: "blocks-empty" }, t("notes.noBody"))
						: h("div", { className: "dsc-notes-body", key: "body" }, blocks.map(function (block, index) {
							const text = block && typeof block.text === "string" ? block.text : "";
							if (text === "") return null;
							const kind = block && typeof block.kind === "string" ? block.kind : "text";
							if (kind === "heading") return h("div", { className: "dsc-notes-h", key: "notes-block-" + index }, text);
							if (kind === "subheading") return h("div", { className: "dsc-notes-sub", key: "notes-block-" + index }, text);
							if (kind === "code") return h("pre", { className: "dsc-notes-code", key: "notes-block-" + index }, text);
							if (kind === "item") return h("div", { className: "dsc-notes-item", key: "notes-block-" + index }, "• " + text);
							return h("p", { className: "dsc-notes-p", key: "notes-block-" + index }, text);
						}))
				];
			}
			return h("div", { className: "dsc-log" }, head, controls, body);
		}

		function SettingsSection() {
			const [prefs, setPrefs] = react.useState(readPrefs());
			const [autostart, setAutostart] = react.useState(null);
			const themeAccent = useThemeAccent();
			// A read that has not answered yet is neither on nor off.
			const [loadFailed, setLoadFailed] = react.useState(false);
			const [busy, setBusy] = react.useState(false);
			const [note, setNote] = react.useState(null);
			// The version block reuses the autostart status call: one round trip
			// answers both "does this machine autostart" and "what am I running".
			const [status, setStatus] = react.useState(null);
			const [checking, setChecking] = react.useState(false);
			const [checked, setChecked] = react.useState(null);
			// The same check, one level up: this plugin's own package, not the harness.
			const [pluginChecking, setPluginChecking] = react.useState(false);
			const [pluginChecked, setPluginChecked] = react.useState(null);
			// The pill updates the panel itself: a second click confirms the install,
			// then a restart loads the new build.
			const [pluginConfirm, setPluginConfirm] = react.useState(false);
			const [pluginInstalling, setPluginInstalling] = react.useState(false);
			const [pluginInstalled, setPluginInstalled] = react.useState(null);
			const [pluginRestarting, setPluginRestarting] = react.useState(false);
			const [pluginError, setPluginError] = react.useState(null);
			const [copying, setCopying] = react.useState(false);
			const [copyNote, setCopyNote] = react.useState(null);
			const [openingLogs, setOpeningLogs] = react.useState(false);
			const [logsNote, setLogsNote] = react.useState(null);
			const [viewerOpen, setViewerOpen] = react.useState(false);
			const [checksOpen, setChecksOpen] = react.useState(false);
			const [pluginCompatOpen, setPluginCompatOpen] = react.useState(false);
			const [notesOpen, setNotesOpen] = react.useState(false);
			const [pinDraft, setPinDraft] = react.useState("");
			const [rollbackConfirm, setRollbackConfirm] = react.useState(false);
			const [prefsNote, setPrefsNote] = react.useState(null);
			const [iconNote, setIconNote] = react.useState(null);
			const iconInputRef = react.useRef(null);
			const [recurringAtDraft, setRecurringAtDraft] = react.useState(null);
			const [recurringModeDraft, setRecurringModeDraft] = react.useState(null);
			const [recurringWeekdayDraft, setRecurringWeekdayDraft] = react.useState(null);
			const [recurringNote, setRecurringNote] = react.useState(null);
			const [recurringBusy, setRecurringBusy] = react.useState(false);
			const [bundleBusy, setBundleBusy] = react.useState(false);
			const [bundleNote, setBundleNote] = react.useState(null);
			const [, bumpLang] = react.useState(0);

			react.useEffect(function () {
				function bump() {
					bumpLang(function (value) { return value + 1; });
				}
				langListeners.add(bump);
				return function () {
					langListeners.delete(bump);
				};
			}, []);

			react.useEffect(function () {
				function sync(next) {
					setPrefs(next);
				}
				prefsListeners.add(sync);
				// Cross-tab writes arrive as storage events; mirror them so the
				// settings page and the corner button never disagree for long.
				function onStorage(event) {
					if (event && event.key !== null && event.key !== PREFS_KEY) return;
					sync(readPrefs());
				}
				// A suspended tab (or one that missed the storage event) must not keep
				// an old petOnly: re-read whenever this page becomes the active one.
				function onActive() {
					sync(readPrefs());
				}
				const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
				if (canListen) {
					window.addEventListener("storage", onStorage);
					window.addEventListener("focus", onActive);
				}
				return function () {
					prefsListeners.delete(sync);
					if (canListen) {
						window.removeEventListener("storage", onStorage);
						window.removeEventListener("focus", onActive);
					}
				};
			}, []);

			// Autostart state comes from the host, which knows its own command line.
			// A read that failed must not be rendered as "off": the toggle keeps a third,
			// unknown state and can be retried instead of silently lying about it.
			async function readStatus(cancelled) {
				let lastError = null;
				for (let attempt = 0; attempt < 2; attempt++) {
					try {
						const result = await rpc("status");
						if (cancelled()) return false;
						const live = result && result.ok && result.status ? result.status : null;
						if (live === null) {
							// A refused RPC is not an exception: keep the host's own
							// explanation instead of reporting a bare "null".
							const detail = result && result.error && typeof result.error.message === "string" && result.error.message !== ""
								? result.error.message
								: "the host returned no status";
							lastError = new Error(detail);
						}
						if (live !== null) {
							setStatus(live);
							// An older host answers without the field: report it as unsupported.
							setAutostart(live.autostart === undefined ? { supported: false, enabled: false } : live.autostart);
							setLoadFailed(false);
							if (note !== null && note.key === "settings.readFailed") setNote(null);
							return true;
						}
					} catch (error) {
						lastError = error;
					}
				}
				if (cancelled()) return false;
				setLoadFailed(true);
				setNote({ key: "settings.readFailed", params: { detail: lastError && lastError.message ? lastError.message : "unknown error" } });
				return false;
			}

			react.useEffect(function () {
				let cancelled = false;
				function isCancelled() {
					return cancelled;
				}
				readStatus(isCancelled);
				return function () {
					cancelled = true;
				};
			}, []);

			const lang = detectLang();
			const t = function (key, params) {
				return translate(lang, key, params);
			};

			function writePrefs(patch) {
				setPrefs(savePrefs(patch));
			}

			/** Flip one item; the whole map is written so the merge stays explicit. */
			function togglePetMenuItem(name) {
				const next = Object.assign({}, prefs.petMenuItems);
				next[name] = next[name] !== true;
				writePrefs({ petMenuItems: next });
			}

			function chooseIconFile(event) {
				const target = event && event.target ? event.target : null;
				const file = target && target.files && target.files.length > 0 ? target.files[0] : null;
				if (target) target.value = "";
				readCustomIcon(file, function (result) {
					if (!result.ok) {
						setIconNote({ ok: false, key: result.key });
						return;
					}
					writePrefs({ customIcon: result.dataUrl, icon: "custom" });
					setIconNote({ ok: true, key: "settings.icon.saved" });
				});
			}

			function resetIcon() {
				writePrefs({ customIcon: "", icon: "power" });
				setIconNote({ ok: true, key: "settings.icon.cleared" });
			}

			async function applyAutostart(payload) {
				if (busy) return;
				setBusy(true);
				setNote(null);
				try {
					const result = await rpc("set-autostart", payload);
					if (result && result.ok) {
						setAutostart(result.autostart || null);
					} else {
						setNote({
							key: "settings.autostart.failed",
							params: { detail: result && result.error && result.error.message ? result.error.message : t("msg.unknown") }
						});
					}
				} catch (error) {
					setNote({
						key: "settings.autostart.failed",
						params: { detail: error && error.message ? error.message : String(error) }
					});
				} finally {
					setBusy(false);
				}
			}

			function toggleAutostart() {
				const enabled = !(autostart && autostart.enabled);
				return applyAutostart({ enabled: enabled });
			}

			function toggleBrowser() {
				const openBrowser = !(autostart && autostart.openBrowser !== false);
				return applyAutostart({ enabled: true, openBrowser: openBrowser });
			}

			async function checkVersion() {
				if (checking) return;
				setChecking(true);
				setChecked(null);
				try {
					const result = await rpc("check-update");
					if (result && result.ok && result.update) {
						setChecked({ update: result.update });
					} else {
						setChecked({ failed: result && result.error && result.error.message ? result.error.message : t("msg.unknown") });
					}
				} catch (error) {
					setChecked({ failed: error && error.message ? error.message : String(error) });
				} finally {
					setChecking(false);
				}
			}

			async function checkPluginUpdate() {
				if (pluginChecking || pluginInstalling || pluginRestarting) return;
				setPluginChecking(true);
				setPluginChecked(null);
				setPluginConfirm(false);
				setPluginError(null);
				try {
					const result = await rpc("check-plugin-update");
					if (result && result.ok && result.update) {
						setPluginChecked({ update: result.update });
					} else {
						setPluginChecked({ failed: result && result.error && result.error.message ? result.error.message : t("msg.unknown") });
					}
				} catch (error) {
					setPluginChecked({ failed: error && error.message ? error.message : String(error) });
				} finally {
					setPluginChecking(false);
				}
			}

			async function installPluginUpdate(info) {
				if (pluginInstalling || pluginRestarting) return;
				setPluginInstalling(true);
				setPluginError(null);
				try {
					const result = await rpc("plugin-self-update", { confirm: true });
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					const action = result.action || {};
					const installed = typeof action.installed === "string" && action.installed !== ""
						? action.installed
						: (info && info.latest ? info.latest : "?");
					setPluginInstalled(installed);
					setPluginChecked({ update: { installed: installed, latest: info && info.latest ? info.latest : installed, updateAvailable: false } });
					setPluginConfirm(false);
					setPluginError(null);
				} catch (error) {
					setPluginError({ key: "settings.plugin.updateFailed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					setPluginInstalling(false);
				}
			}

			async function restartForPlugin() {
				if (pluginRestarting) return;
				setPluginRestarting(true);
				setPluginError(null);
				let started = false;
				try {
					const result = await rpc("restart", { returnTo: currentView() });
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					started = true;
					broadcastClosing("restart");
					// The countdown closes the tab; if the browser refuses the scripted
					// close, unlock once the countdown is certainly over.
					const unlock = setTimeout(function () { setPluginRestarting(false); }, (clampSeconds(prefs.closeSeconds) + 3) * 1000);
					if (unlock && typeof unlock.unref === "function") unlock.unref();
				} catch (error) {
					setPluginRestarting(false);
					setPluginError({ key: "settings.plugin.restartFailed", params: { detail: error && error.message ? error.message : String(error) } });
				}
			}

			function onPluginPillClick() {
				if (pluginInstalling || pluginRestarting) return;
				if (pluginInstalled !== null) {
					restartForPlugin();
					return;
				}
				const info = pluginChecked !== null && pluginChecked.update ? pluginChecked.update : null;
				if (info !== null && info.updateAvailable) {
					if (pluginConfirm) {
						installPluginUpdate(info);
					} else {
						setPluginConfirm(true);
						setPluginError(null);
					}
					return;
				}
				checkPluginUpdate();
			}

			async function copyDiagnostics() {
				if (copying) return;
				setCopying(true);
				setCopyNote(null);
				try {
					const result = await rpc("diagnostics");
					if (!result || result.ok !== true || typeof result.text !== "string") {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					await writeClipboard(result.text);
					setCopyNote({ ok: true, chars: result.text.length });
				} catch (error) {
					setCopyNote({ ok: false, detail: error && error.message ? error.message : String(error) });
				} finally {
					setCopying(false);
				}
			}

			async function openLogs() {
				if (openingLogs) return;
				setOpeningLogs(true);
				setLogsNote(null);
				try {
					const result = await rpc("open-logs");
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					setLogsNote({ ok: true });
				} catch (error) {
					setLogsNote({ ok: false, detail: error && error.message ? error.message : String(error) });
				} finally {
					setOpeningLogs(false);
				}
			}

			async function saveHostPrefs(patch) {
				if (busy) return;
				setBusy(true);
				setPrefsNote(null);
				try {
					const result = await rpc("set-prefs", patch);
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					// What a check means depends on the channel, so an old answer is dropped.
					setChecked(null);
					await readStatus(function () { return false; });
					setPrefsNote({ ok: true, key: "update.saved", params: {} });
				} catch (error) {
					setPrefsNote({ ok: false, key: "update.saveFailed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					setBusy(false);
				}
			}

			function applyPin() {
				const value = pinDraft.trim().replace(/^v/, "");
				if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(value)) {
					setPrefsNote({ ok: false, key: "update.pinInvalid", params: {} });
					return;
				}
				saveHostPrefs({ pin: value });
			}

			/**
			 * The recurring restart is host state, not a browser preference: it has to
			 * survive a restart, and only the host can arm a timer for it.
			 */
			async function applyRecurring() {
				if (recurringBusy) return;
				const at = recurringAt === null ? "" : String(recurringAt).trim();
				if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) {
					setRecurringNote({ ok: false, key: "recurring.invalid", params: {} });
					return;
				}
				setRecurringBusy(true);
				setRecurringNote(null);
				try {
					const schedule = recurringMode === "weekly"
						? { mode: "weekly", at: at, weekday: recurringWeekday }
						: { mode: "daily", at: at };
					const result = await rpc("set-schedule", { schedule: schedule });
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : "set-schedule failed");
					}
					const when = typeof result.description === "string" && result.description !== "" ? result.description : at;
					setRecurringNote({ ok: true, key: "recurring.saved", params: { when: when } });
					await readStatus(function () { return false; });
				} catch (error) {
					setRecurringNote({ ok: false, key: "recurring.failed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					setRecurringBusy(false);
				}
			}

			async function clearRecurring() {
				if (recurringBusy) return;
				setRecurringBusy(true);
				setRecurringNote(null);
				try {
					const result = await rpc("set-schedule", { schedule: null });
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : "set-schedule failed");
					}
					setRecurringNote({ ok: true, key: "recurring.cleared", params: {} });
					await readStatus(function () { return false; });
				} catch (error) {
					setRecurringNote({ ok: false, key: "recurring.failed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					setRecurringBusy(false);
				}
			}

			/**
			 * The bundle is written on the host either way; the download is a convenience.
			 * When this page cannot download, the note names the file the host kept.
			 */
			async function exportBundle() {
				if (bundleBusy) return;
				setBundleBusy(true);
				setBundleNote(null);
				try {
					const result = await rpc("export-bundle", {});
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : "export-bundle failed");
					}
					const name = typeof result.filename === "string" && result.filename !== "" ? result.filename : "dsh-service-panel-diagnostics.zip";
					const size = bytesText(typeof result.bytes === "number" ? result.bytes : 0);
					const saved = saveBase64File(name, result.data);
					setBundleNote(saved
						? { ok: true, key: "bundle.saved", params: { name: name, size: size } }
						: { ok: false, key: "bundle.unsupported", params: { path: typeof result.path === "string" ? result.path : name } });
				} catch (error) {
					setBundleNote({ ok: false, key: "bundle.failed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					setBundleBusy(false);
				}
			}
			async function doRollback(version) {
				if (busy) return;
				setBusy(true);
				setPrefsNote(null);
				let started = false;
				try {
					const result = await rpc("rollback", { version: version, returnTo: currentView() });
					if (!result || result.ok !== true) {
						throw new Error(result && result.error && result.error.message ? result.error.message : t("msg.unknown"));
					}
					started = true;
					setRollbackConfirm(false);
					setPrefsNote({ ok: true, key: "rollback.started", params: { version: version } });
					// The overlay lives in a sibling React tree: tell it to show the
					// same countdown every other open tab gets.
					broadcastClosing("restart");
					// That countdown closes the tab, but a browser refusing the scripted
					// close would otherwise leave every control here locked with no hint
					// why. Unlock once the countdown is certainly over.
					setTimeout(function () { setBusy(false); }, (clampSeconds(prefs.closeSeconds) + 3) * 1000);
				} catch (error) {
					setPrefsNote({ ok: false, key: "rollback.failed", params: { detail: error && error.message ? error.message : String(error) } });
				} finally {
					// A started rollback leaves the page dead shortly; keeping the
					// controls locked prevents a second restart racing the first.
					if (!started) setBusy(false);
				}
			}

			// An older host answers without this field: show no version rather than a guess.
			const pluginVersion = status !== null && typeof status.pluginVersion === "string" ? status.pluginVersion : null;
			const logsPath = status !== null && typeof status.logsPath === "string" ? status.logsPath : null;
			// The host owns the update channel and the version pin; an older host
			// answers without them and the rows simply stay hidden.
			const hostPrefs = status !== null && status.prefs !== null && typeof status.prefs === "object" ? status.prefs : null;
			const rollback = status !== null && status.rollback !== null && typeof status.rollback === "object" ? status.rollback : null;
			// The host owns the dist-tag list; the fallback only covers an older host
			// that predates the field, and still avoids a tag npm never published.
			const reportedChannels = status !== null && Array.isArray(status.channels)
				? status.channels.filter(function (name) { return typeof name === "string"; })
				: [];
			const channels = reportedChannels.length > 0 ? reportedChannels : ["latest", "next", "alpha"];
			// The recurring restart lives on the host; an older host answers without it and
			// the row stays hidden instead of claiming there is no plan.
			const recurring = status !== null && status.recurring && typeof status.recurring === "object" ? status.recurring : null;
			const recurringSchedule = recurring !== null && recurring.schedule && typeof recurring.schedule === "object" ? recurring.schedule : null;
			const recurringMode = recurringModeDraft !== null
				? recurringModeDraft
				: recurringSchedule !== null && recurringSchedule.mode === "weekly" ? "weekly" : "daily";
			const recurringAt = recurringAtDraft !== null
				? recurringAtDraft
				: recurringSchedule !== null && typeof recurringSchedule.at === "string" ? recurringSchedule.at : "03:00";
			const recurringWeekday = recurringWeekdayDraft !== null
				? recurringWeekdayDraft
				: recurringSchedule !== null && typeof recurringSchedule.weekday === "number" ? recurringSchedule.weekday : 1;

			const facts = [];
			if (status !== null) {
				if (status.version) facts.push({ key: "fact.version", value: String(status.version) });
				if (status.node) facts.push({ key: "fact.node", value: "v" + status.node });
				if (status.port !== null && status.port !== undefined) facts.push({ key: "fact.port", value: String(status.port) });
				if (status.pid) facts.push({ key: "fact.pid", value: String(status.pid) });
				if (typeof status.uptimeSec === "number") facts.push({ key: "fact.uptime", value: uptimeText(t, status.uptimeSec) });
				if (status.profile) facts.push({ key: "fact.profile", value: String(status.profile) });
			}

			let checkLine = null;
			let checkAccent = false;
			if (checked !== null && checked.failed) {
				checkLine = t("settings.check.failed", { detail: checked.failed });
			} else if (checked !== null && checked.update) {
				const info = checked.update;
				if (info.updateAvailable) {
					checkAccent = true;
					checkLine = t("settings.check.available", { from: info.installed || "?", to: info.latest });
				} else {
					checkLine = t("settings.check.current", { version: info.installed || info.latest });
				}
			}

			// One pill in the header carries the version and doubles as the check,
			// the self-update confirmation and the restart, so the version is always
			// on screen instead of only after a check.
			const pluginBusy = pluginChecking || pluginInstalling || pluginRestarting;
			let pluginLabel = pluginVersion === null ? t("settings.plugin.action") : "v" + pluginVersion;
			let pluginState = "idle";
			let pluginHint = t("settings.plugin.pillAria");
			let pluginNote = null;
			let pluginNoteAccent = false;
			if (pluginInstalling) {
				const info = pluginChecked !== null && pluginChecked.update ? pluginChecked.update : null;
				pluginState = "busy";
				pluginLabel = t("settings.plugin.pillUpdating");
				pluginHint = t("settings.plugin.updating", { version: info && info.latest ? info.latest : "" });
				pluginNote = pluginHint;
				pluginNoteAccent = true;
			} else if (pluginRestarting) {
				pluginState = "busy";
				pluginLabel = t("settings.plugin.pillRestarting");
				pluginHint = t("settings.plugin.restarting");
				pluginNote = pluginHint;
				pluginNoteAccent = true;
			} else if (pluginInstalled !== null) {
				pluginState = "installed";
				pluginLabel = t("settings.plugin.pillRestart", { version: pluginInstalled });
				pluginHint = t("settings.plugin.restartHint");
				pluginNoteAccent = true;
				pluginNote = [
					t("settings.plugin.installed", { version: pluginInstalled }),
					" ",
					h("button", {
						type: "button",
						className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
						disabled: pluginRestarting,
						onClick: function () { restartForPlugin(); }
					}, t("settings.plugin.restartNow"))
				];
			} else if (pluginChecking) {
				pluginState = "busy";
				pluginLabel = t("settings.plugin.checking");
			} else if (pluginChecked !== null && pluginChecked.failed) {
				pluginState = "failed";
				pluginLabel = t("settings.plugin.pillFailed");
				pluginHint = t("settings.plugin.failed", { detail: pluginChecked.failed });
				pluginNote = pluginHint;
			} else if (pluginChecked !== null && pluginChecked.update) {
				const info = pluginChecked.update;
				if (info.updateAvailable) {
					pluginState = "update";
					pluginNoteAccent = true;
					if (pluginConfirm) {
						pluginLabel = t("settings.plugin.pillConfirm", { to: info.latest });
						pluginHint = t("settings.plugin.confirmHint", { to: info.latest });
						pluginNote = [
							t("settings.plugin.confirmNote", { from: info.installed || "?", to: info.latest }),
							" ",
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
								onClick: function () { setPluginConfirm(false); setPluginError(null); }
							}, t("settings.plugin.confirmNo"))
						];
					} else {
						pluginLabel = t("settings.plugin.pillUpdate", { from: info.installed || "?", to: info.latest });
						pluginNote = t("settings.plugin.available", { from: info.installed || "?", to: info.latest });
						pluginHint = pluginNote;
					}
				} else {
					pluginState = "current";
					pluginLabel = t("settings.plugin.pillCurrent", { version: info.installed || info.latest });
					pluginHint = t("settings.plugin.current", { version: info.installed || info.latest });
				}
			}

			// Three states, not two: until the host answers, the switch is unknown and
			// must say so instead of claiming autostart is off.
			const known = autostart !== null;
			const supported = !known || autostart.supported !== false;
			const enabled = Boolean(autostart && autostart.enabled);
			const browserOpen = !(autostart && autostart.openBrowser === false);
			const autostartLabel = !known
				? t(loadFailed ? "settings.autostart.unknown" : "settings.autostart.reading")
				: !supported
				? t("settings.autostart.unsupported")
				: enabled ? t("settings.autostart.on") : t("settings.autostart.off");
			// The description names the exact file the switch writes, and that file
			// differs per platform; the host reports which format it uses.
			const autostartFormat = autostart && typeof autostart.format === "string" ? autostart.format : null;
			const autostartDesc = autostartFormat === "cmd"
				? t("settings.autostart.desc.cmd")
				: autostartFormat === "plist"
					? t("settings.autostart.desc.plist")
					: autostartFormat === "desktop"
						? t("settings.autostart.desc.desktop")
						: t("settings.autostart.desc");

			return h("div", { className: "dsc-settings", style: accentStyleFor(prefs, themeAccent) },
				h("h3", { className: "dsc-set-title" }, t("settings.title")),
				h("p", { className: "dsc-set-sub" }, t("settings.sub")),
				// Two external links and the plugin version, the way the reference
				// plugin heads its settings page.
				h("div", { className: "dsc-star-bar" },
					h("div", { className: "dsc-star-links" },
						h("a", {
							className: "dsc-star-link",
							href: REPO_URL,
							target: "_blank",
							rel: "noreferrer noopener"
						}, t("settings.star.ask")),
						h("span", { className: "dsc-star-dot" }, "·"),
						h("span", null, t("settings.star.issueAsk")),
						h("a", {
							className: "dsc-star-link",
							href: ISSUE_URL,
							target: "_blank",
							rel: "noreferrer noopener"
						}, t("settings.star.issue"))),
					h("button", {
						type: "button",
						className: "dsc-ver-pill",
						"data-state": pluginState,
						"data-busy": pluginBusy ? "true" : "false",
						disabled: pluginBusy,
						title: pluginHint,
						"aria-label": t("settings.plugin.pillAria"),
						onClick: function () { onPluginPillClick(); }
					}, h(RestartIcon), h("span", null, pluginLabel))),
				pluginNote === null
					? null
					: h("div", { className: "dsc-set-note" + (pluginNoteAccent ? " dsc-accent" : "") }, pluginNote),
				pluginError === null
					? null
					: h("div", { className: "dsc-set-note dsc-warn" }, t(pluginError.key, pluginError.params)),
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.autostart.name")),
						h("div", { className: "dsc-set-desc" }, autostartDesc)),
					h("div", { className: "dsc-set-control" },
						h("button", {
							type: "button",
							className: "dsc-toggle",
							"data-on": enabled ? "true" : "false",
							"data-known": known ? "true" : "false",
							disabled: busy || !supported,
							onClick: function () {
								// Never read: retry the read rather than guess a flip from a false value.
								if (known) { toggleAutostart(); return; }
								setLoadFailed(false);
								readStatus(function () { return false; });
							}
						}, autostartLabel))),
				enabled && supported
					? h("div", { className: "dsc-set-row dsc-set-subrow" },
						h("div", { className: "dsc-set-body" },
							h("div", { className: "dsc-set-name" }, t("settings.autostart.browser.name")),
							h("div", { className: "dsc-set-desc" }, t("settings.autostart.browser.desc"))),
						h("div", { className: "dsc-set-control" },
							h("button", {
								type: "button",
								className: "dsc-toggle dsc-toggle-sub",
								"data-role": "autostart-browser",
								"data-on": browserOpen ? "true" : "false",
								disabled: busy,
								onClick: function () { toggleBrowser(); }
							}, browserOpen ? t("settings.autostart.on") : t("settings.autostart.off"))))
					: null,
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.closeSeconds.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.closeSeconds.desc"))),
					h("div", { className: "dsc-set-control" },
						h("input", {
							type: "number",
							className: "dsc-num",
							"aria-label": t("settings.closeSeconds.name"),
							min: 1,
							max: 30,
							value: String(prefs.closeSeconds),
							onChange: function (event) {
								writePrefs({ closeSeconds: clampSeconds(event && event.target ? event.target.value : prefs.closeSeconds) });
							}
						}),
						 h("span", { className: "dsc-set-desc" }, t("settings.closeSeconds.unit")))),
				h("div", { className: "dsc-set-row dsc-set-row-stack" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.icon.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.icon.desc")),
						h("div", { className: "dsc-set-note" }, t("settings.icon.hint")),
						iconNote === null ? null : h("div", { className: "dsc-set-note" + (iconNote.ok ? " dsc-accent" : " dsc-warn") }, t(iconNote.key))),
					h("div", { className: "dsc-set-control dsc-icon-control" },
						h("div", { className: "dsc-chips" },
							ICON_NAMES.map(function (name) {
								const Glyph = ICONS[name] || PowerIcon;
								return h("button", {
									type: "button",
									key: "icon-" + name,
									className: "dsc-chip",
									"data-active": prefs.icon === name ? "true" : "false",
									title: t("icon." + name),
									"aria-label": t("icon." + name),
									onClick: function () { writePrefs({ icon: name }); }
								}, h(Glyph), h("span", null, t("icon." + name)));
							}),
							prefs.customIcon === "" ? null : h("button", {
								type: "button",
								key: "icon-custom",
								className: "dsc-chip dsc-chip-custom",
								"data-active": prefs.icon === "custom" ? "true" : "false",
								title: t("settings.icon.custom"),
								"aria-label": t("settings.icon.custom"),
								onClick: function () { writePrefs({ icon: "custom" }); }
							}, h("img", { className: "dsc-chip-img", src: prefs.customIcon, alt: "", draggable: false }), h("span", null, t("settings.icon.custom")))),
						h("div", { className: "dsc-icon-actions" },
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost dsc-btn-inline dsc-icon-upload",
								onClick: function () { if (iconInputRef.current) iconInputRef.current.click(); }
							}, prefs.customIcon === "" ? t("settings.icon.upload") : t("settings.icon.replace")),
							h("input", {
								type: "file",
								className: "dsc-icon-file",
								accept: "image/png,image/webp,image/jpeg",
								ref: iconInputRef,
								onChange: chooseIconFile
							}),
							prefs.customIcon === "" ? null : h("img", { className: "dsc-icon-preview", src: prefs.customIcon, alt: "", draggable: false }),
							prefs.customIcon === "" ? null : h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost dsc-btn-inline dsc-icon-reset",
								onClick: resetIcon
							}, t("settings.icon.reset"))))),
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.accent.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.accent.desc"))),
					h("div", { className: "dsc-set-control" },
						ACCENT_NAMES.map(function (name) {
							return h("button", {
								type: "button",
								key: "accent-" + name,
								className: "dsc-accent-chip",
								"data-active": prefs.accent === name ? "true" : "false",
								title: t("accent." + name),
								"aria-label": t("accent." + name),
								onClick: function () { writePrefs({ accent: name }); }
							}, h("span", null, t("accent." + name)));
						}),
						// The swatch belongs to the control, next to the chips: as a
						// sibling of the row it floated to the far edge instead.
						prefs.accent === "theme"
							? h("span", {
								className: "dsc-swatch",
								title: themeAccent === null ? t("settings.accent.none") : themeAccent
							},
								h("span", {
									className: "dsc-swatch-dot",
									"data-found": themeAccent === null ? "false" : "true",
									style: themeAccent === null ? undefined : { background: themeAccent }
								}),
								h("span", { className: "dsc-swatch-text" }, themeAccent === null ? t("settings.accent.none") : themeAccent))
							: null)),
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.pet.menu.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.pet.menu.desc")),
						h("div", { className: "dsc-set-note" }, t("settings.pet.menu.hint"))),
					h("div", { className: "dsc-set-control" },
						h("button", {
							type: "button",
							className: "dsc-toggle",
							"data-role": "pet-menu",
							"data-on": prefs.petMenu ? "true" : "false",
							onClick: function () { writePrefs({ petMenu: !prefs.petMenu }); }
						}, prefs.petMenu ? t("settings.autostart.on") : t("settings.autostart.off")))),
				prefs.petMenu
					? h("div", { className: "dsc-set-row dsc-set-subrow dsc-set-row-stack" },
						h("div", { className: "dsc-set-body" },
							h("div", { className: "dsc-set-name" }, t("settings.pet.items.name")),
							h("div", { className: "dsc-set-desc" }, t("settings.pet.items.desc")),
							hasPetMenuItem(prefs.petMenuItems)
								? null
								: h("div", { className: "dsc-set-note dsc-warn" }, t("settings.pet.items.empty"))),
						h("div", { className: "dsc-set-control" },
							h("div", { className: "dsc-chips" }, PET_MENU_ITEMS.map(function (name) {
								const active = prefs.petMenuItems[name] === true;
								return h("button", {
									type: "button",
									key: "pet-item-" + name,
									className: "dsc-chip dsc-pet-item",
									"data-role": "pet-item-" + name,
									"data-active": active ? "true" : "false",
									"aria-pressed": active ? "true" : "false",
									onClick: function () { togglePetMenuItem(name); }
								}, h("span", null, t(PET_MENU_LABELS[name])));
							}))))
					: null,
				prefs.petMenu && hasPetMenuItem(prefs.petMenuItems)
					? h("div", { className: "dsc-set-row dsc-set-subrow" },
						h("div", { className: "dsc-set-body" },
							h("div", { className: "dsc-set-name" }, t("settings.pet.only.name")),
							h("div", { className: "dsc-set-desc" }, t("settings.pet.only.desc"))),
						h("div", { className: "dsc-set-control" },
							h("button", {
								type: "button",
								className: "dsc-toggle dsc-toggle-sub",
								"data-role": "pet-only",
								"data-on": prefs.petOnly ? "true" : "false",
								onClick: function () { writePrefs({ petOnly: !prefs.petOnly }); }
							}, prefs.petOnly ? t("settings.autostart.on") : t("settings.autostart.off"))))
					: null,
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.logs.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.logs.desc")),
						logsPath === null ? null : h("div", { className: "dsc-set-note dsc-path", title: logsPath }, logsPath),
						logsNote === null ? null : h("div", { className: "dsc-set-note" + (logsNote.ok ? " dsc-accent" : " dsc-warn") },
							logsNote.ok ? t("settings.logs.opened") : t("settings.logs.failed", { detail: logsNote.detail }))),
					h("div", { className: "dsc-set-control" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: openingLogs || status === null,
							onClick: function () { openLogs(); }
						}, openingLogs ? t("settings.logs.opening") : t("settings.logs.action")))),
				h("div", { className: "dsc-set-row" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("log.openAll")),
						h("div", { className: "dsc-set-desc" }, t("log.desc"))),
					h("div", { className: "dsc-set-control" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: status === null,
							onClick: function () { setViewerOpen(!viewerOpen); }
						}, t("log.open")))),
				recurring === null ? null : h("div", { className: "dsc-set-row dsc-set-row-stack" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("recurring.name")),
						h("div", { className: "dsc-set-desc" }, t("recurring.desc")),
						recurringSchedule === null ? null : h("div", { className: "dsc-set-note dsc-accent" },
							t("recurring.saved", { when: typeof recurring.description === "string" ? recurring.description : recurringSchedule.at })),
						recurring.armed && recurring.nextAt ? h("div", { className: "dsc-set-note" },
							t("recurring.next", { time: clockText(recurring.nextAt) })) : null,
						recurringNote === null ? null : h("div", { className: "dsc-set-note" + (recurringNote.ok ? " dsc-accent" : " dsc-warn") },
							t(recurringNote.key, recurringNote.params))),
					h("div", { className: "dsc-set-control dsc-recurring" },
						h("div", { className: "dsc-chips" },
							h("button", {
								type: "button",
								className: "dsc-chip",
								"data-active": recurringMode === "daily" ? "true" : "false",
								disabled: recurringBusy,
								onClick: function () { setRecurringModeDraft("daily"); }
							}, t("recurring.daily")),
							h("button", {
								type: "button",
								className: "dsc-chip",
								"data-active": recurringMode === "weekly" ? "true" : "false",
								disabled: recurringBusy,
								onClick: function () { setRecurringModeDraft("weekly"); }
							}, t("recurring.weekly"))),
						recurringMode === "weekly" ? h("div", { className: "dsc-chips" },
							["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map(function (key, day) {
								return h("button", {
									type: "button",
									className: "dsc-chip",
									key: key,
									"data-active": recurringWeekday === day ? "true" : "false",
									disabled: recurringBusy,
									onClick: function () { setRecurringWeekdayDraft(day); }
								}, t("weekday." + key));
							})) : null,
						h("div", { className: "dsc-pin" },
							h("input", {
								type: "time",
								className: "dsc-time",
								value: recurringAt,
								"aria-label": t("recurring.at"),
								onChange: function (event) { setRecurringAtDraft(event && event.target ? String(event.target.value) : ""); }
							}),
							h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
								disabled: recurringBusy || status === null,
								onClick: function () { applyRecurring(); }
							}, t("recurring.apply")),
							recurringSchedule === null ? null : h("button", {
								type: "button",
								className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
								disabled: recurringBusy,
								onClick: function () { clearRecurring(); }
							}, t("recurring.clear"))))),
				// Five actions do not fit beside a sentence: the row stacks, so the
				// description keeps the full width and the buttons wrap underneath.
				h("div", { className: "dsc-set-row dsc-set-row-stack" },
					h("div", { className: "dsc-set-body" },
						h("div", { className: "dsc-set-name" }, t("settings.diagnostics.name")),
						h("div", { className: "dsc-set-desc" }, t("settings.diagnostics.desc")),
						copyNote === null ? null : h("div", { className: "dsc-set-note" + (copyNote.ok ? " dsc-accent" : " dsc-warn") },
							copyNote.ok ? t("settings.diagnostics.copied", { chars: copyNote.chars }) : t("settings.diagnostics.failed", { detail: copyNote.detail })),
						bundleNote === null ? null : h("div", { className: "dsc-set-note" + (bundleNote.ok ? " dsc-accent" : " dsc-warn") },
							t(bundleNote.key, bundleNote.params))),
					h("div", { className: "dsc-set-control dsc-set-actions" },
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: copying || status === null,
							onClick: function () { copyDiagnostics(); }
						}, copying ? t("settings.diagnostics.copying") : t("settings.diagnostics.action")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: status === null,
							onClick: function () { setPluginCompatOpen(false); setNotesOpen(false); setChecksOpen(!checksOpen); }
						}, t("selfCheck.open")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: status === null,
							onClick: function () { setViewerOpen(false); setChecksOpen(false); setNotesOpen(false); setPluginCompatOpen(true); }
						}, t("pluginCompat.open")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: status === null,
							onClick: function () { setViewerOpen(false); setChecksOpen(false); setPluginCompatOpen(false); setNotesOpen(true); }
						}, t("notes.open")),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: bundleBusy || status === null,
							onClick: function () { exportBundle(); }
						}, bundleBusy ? t("bundle.exporting") : t("bundle.action")))),
				h("div", { className: "dsc-set-info" },
					h("div", { className: "dsc-set-info-head" },
						h("div", { className: "dsc-set-info-title" },
							h("div", { className: "dsc-set-name" }, t("settings.version.name")),
							h("div", { className: "dsc-set-desc" }, t("settings.version.desc"))),
						h("button", {
							type: "button",
							className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
							disabled: checking,
							onClick: function () { checkVersion(); }
						}, checking ? t("settings.check.checking") : t("settings.check.action"))),
					facts.length === 0
						? null
						: h("div", { className: "dsc-facts" },
							facts.map(function (fact) {
								return h("span", { className: "dsc-fact", key: fact.key },
									h("span", { className: "dsc-fact-label" }, t(fact.key)),
									h("span", { className: "dsc-fact-value" }, fact.value));
							})),
					checkLine === null
						? null
						: h("div", { className: "dsc-set-note" + (checkAccent ? " dsc-accent" : "") }, checkLine),
					hostPrefs === null
						? null
						: h("div", { className: "dsc-set-row" },
							h("div", { className: "dsc-set-body" },
								h("div", { className: "dsc-set-name" }, t("update.channel")),
								h("div", { className: "dsc-set-desc" }, t("update.channelDesc"))),
							h("div", { className: "dsc-set-control dsc-chips" }, channels.map(function (name) {
								return h("button", {
									type: "button",
									className: "dsc-chip",
									key: name,
									disabled: busy,
									"data-active": hostPrefs.channel === name ? "true" : "false",
									onClick: function () { saveHostPrefs({ channel: name }); }
								}, name);
							}))),
					hostPrefs === null
						? null
						: h("div", { className: "dsc-set-row" },
							h("div", { className: "dsc-set-body" },
								h("div", { className: "dsc-set-name" }, t("update.pin")),
								h("div", { className: "dsc-set-desc" }, t("update.pinDesc")),
								hostPrefs.pin === null || hostPrefs.pin === undefined
									? null
									: h("div", { className: "dsc-set-note dsc-accent" }, t("update.pinActive", { version: hostPrefs.pin }))),
							h("div", { className: "dsc-set-control" },
								h("div", { className: "dsc-pin" },
									h("input", {
										type: "text",
										className: "dsc-pin-input",
										value: pinDraft,
										placeholder: "x.y.z",
										"aria-label": t("update.pin"),
										onChange: function (event) { setPinDraft(event && event.target ? String(event.target.value) : ""); }
									}),
									h("button", {
										type: "button",
										className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
										disabled: busy,
										onClick: function () { applyPin(); }
									}, t("update.pinApply")),
									hostPrefs.pin === null || hostPrefs.pin === undefined
										? null
										: h("button", {
											type: "button",
											className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
											disabled: busy,
											onClick: function () { saveHostPrefs({ pin: null }); }
										}, t("update.pinClear"))))),
					rollback === null || rollback.available !== true
						? null
						: h("div", { className: "dsc-set-row" },
							h("div", { className: "dsc-set-body" },
								h("div", { className: "dsc-set-name" }, t("rollback.action", { version: rollback.version })),
								h("div", { className: "dsc-set-desc" }, t("rollback.desc", { version: rollback.version }))),
							h("div", { className: "dsc-set-control" },
								h("button", {
									type: "button",
									className: "dsc-btn dsc-btn-ghost dsc-btn-inline",
									disabled: busy,
									onClick: function () {
										if (!rollbackConfirm) {
											setRollbackConfirm(true);
											// A stray click must not leave the button armed forever: the
											// confirmation disarms itself if the user does not commit.
											setTimeout(function () { setRollbackConfirm(false); }, 8000);
											return;
										}
										doRollback(rollback.version);
									}
								}, rollbackConfirm ? t("rollback.confirm", { version: rollback.version }) : t("rollback.action", { version: rollback.version })))),
					prefsNote === null
						? null
						: h("div", { className: "dsc-set-note" + (prefsNote.ok ? " dsc-accent" : " dsc-warn") }, t(prefsNote.key, prefsNote.params))),
				viewerOpen ? h(LogViewer, { focus: null, onClose: function () { setViewerOpen(false); } }) : null,
				checksOpen ? h(SelfCheck, { onClose: function () { setChecksOpen(false); } }) : null,
				pluginCompatOpen ? h(PluginCompatibilityView, {
					version: status && status.version ? status.version : "",
					onClose: function () { setPluginCompatOpen(false); }
				}) : null,
				notesOpen ? h(HarnessNotesView, {
					version: status && status.version ? status.version : "",
					onClose: function () { setNotesOpen(false); }
				}) : null,
				note === null ? null : h("div", { className: "dsc-set-note dsc-warn" }, t(note.key, note.params), loadFailed ? h("button", { type: "button", className: "dsc-btn dsc-btn-ghost dsc-btn-inline", onClick: function () { readStatus(function () { return false; }); } }, t("settings.retry")) : null));
		}
		//#endregion
		//#region entry
		const inject = ["slots"];

		/**
		 * Keep the panel language in step with the harness. The locale runtime is
		 * the authoritative source when it is reachable; a MutationObserver on the
		 * lang attribute covers hosts where it is not, and detectLang() is the
		 * final fallback, so none of this is required for the panel to work.
		 *
		 * The subscription goes through a dynamic inject instead of a one-off read:
		 * the locale plugin may load after this one, and the injected fiber then
		 * starts the subscription the moment the service appears (and withdraws it
		 * with the service), so a late locale still reaches the panel.
		 */
		function watchLocale(ctx) {
			try {
				if (typeof ctx.inject === "function") {
					ctx.inject(["locale"], function (inner) {
						try {
							const runtime = inner && (inner.locale || (typeof inner.get === "function" ? inner.get("locale") : null));
							if (!runtime || typeof runtime.subscribe !== "function") return undefined;
							return runtime.subscribe(notifyLangChange);
						} catch (error) {
							return undefined;
						}
					});
				}
			} catch (error) {
				// The locale service is optional.
			}
			try {
				if (typeof document !== "undefined" && typeof MutationObserver === "function" && document.documentElement) {
					const observer = new MutationObserver(function () { notifyLangChange(); });
					observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
					// Dispose with the plugin: a reload otherwise leaves one more
					// observer per apply() call behind, all of them re-rendering the panel.
					if (typeof ctx.effect === "function") {
						ctx.effect(function () { return function () { observer.disconnect(); }; }, "service-panel: lang-attribute");
					}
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
					inject: function () { return { petCtx: ctx }; }
				}, ServiceControlPanel);
			});
			// A page of its own in the harness Settings dialog. The label is a
			// function so the shell asks for it again on every language change.
			ctx.slots.inject("settings.section", function () {
				return ctx.slots.register({
					name: "settings.section",
					id: "service-control",
					order: 60,
					label: function () { return translate(detectLang(), "settings.title"); }
				}, SettingsSection);
			});
			// dsh-better-sidebar (optional): the same card as a side-card tab. The
			// service is an optional dependency, so the registration waits inside a
			// dynamic inject: a harness without the sidebar keeps the corner panel,
			// and cordis disposes the tab when the sidebar goes away.
			try {
				if (typeof ctx.inject === "function") {
					ctx.inject(["betterSidebar"], function (inner) {
						try {
							const sidebar = inner ? inner.betterSidebar : null;
							if (!sidebar || typeof sidebar.registerTab !== "function") return undefined;
							return sidebar.registerTab({
								id: "dsh-service-panel:service",
								title: function () { return translate(detectLang(), "settings.title"); },
								description: function () { return translate(detectLang(), "sidebar.desc"); },
								icon: function (size) { return h(PowerIcon, { size: typeof size === "number" && size > 0 ? size : 16 }); },
								order: 12,
								single: true,
								component: function (props) {
									return h(ServiceControlPanel, Object.assign({}, props, { embedded: true }));
								}
							});
						} catch (error) {
							return undefined;
						}
					});
				}
			} catch (error) {
				// A sidebar that refuses registration must not take the panel down.
			}
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
