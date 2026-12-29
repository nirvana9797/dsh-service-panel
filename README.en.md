# dsh-service-panel

[中文](README.md) · **English**

Adds a service-control icon to the DeepSeek Harness Web UI: **restart** or **stop** the service in one click, and **check for / install harness updates**. A restart first opens a local progress page and jumps back automatically once DSH is ready, so you never sit on a dead tab.
Works on **Windows, macOS and Linux**: autostart at login is written to a Startup shortcut, a LaunchAgent and an XDG autostart entry respectively.
The settings page has a **Star ⭐ · file an issue ↗** link bar at the top, with a pill on the right that always shows the current version, checks for plugin updates when clicked, installs a newer release after a second click, and restarts DSH to load it.
The settings page also offers **one-click diagnostic copy**: version, runtime state, resource usage and recent restart records are assembled into one block of text ready to paste into an issue.
When more material is needed, **Export diagnostics bundle** packs that text together with the self-check, the history and the latest logs into a ZIP (tokens and secrets are redacted).
For raw logs, the panel opens a **log viewer** directly (host startup logs plus recent restart logs, last 128 KB only), and the settings page can **open the log directory**; the panel's "last restart" line states the **result, duration and trigger**.
With autostart enabled you can also decide separately **whether to open the DSH browser page at login**.

A **safety gate** is on by default: while sessions or background jobs are running, restart and stop are **refused outright** (not a dialog that leaves the judgement to you). Stops can be **delayed** or **wait for idle**; every restart is recorded in the history, and failures tell you why.

It also supports **scheduled restarts** — in 5 / 15 / 30 / 60 minutes or a custom 1–60-minute delay, or fixed to a **daily / weekly time** (the plan is persisted, survives restarts, and can be cancelled at any time before it fires) — **rollback to the previous version** (using the old version recorded in the restart history, through the same restart path; if an update installs but the new process never comes up, it **rolls back once automatically**), and **update channels with version pinning** (`latest` / `next` / `alpha`, or pin an exact version). Diagnostics come with **actionable suggestions** — which log to read, open the log directory, roll back, clear the pin — each with the reason it is suggested; the whole set can also be **exported as a ZIP** (tokens redacted).

## UI

In the bottom-right corner, immediately left of the "Check for updates" pill, sits a service-control icon (power by default; you can also upload your own; hover shows status and hints, and it takes no layout space):

- Hover: service state and port; when a newer version exists, "Can update to x.y.z"
- Click: expands the panel showing status / port / PID / uptime / memory / CPU / version / latest version / last restart (result · duration · trigger)
- **Logs**: a "Logs · View logs" row opens the viewer — every entry carries a Host / Restart source tag; clicking one reads one; the body shows only the last 128 KB and says so when truncated, and Copy puts exactly what is on screen on the clipboard; the card widens to 520px at the same time
- **Scheduled restart**: the confirmation area gains a "Schedule restart" option, 5 / 15 / 30 / 60 minutes later, or a custom 1–60-minute delay; once scheduled the row shows the due time and the button becomes "Cancel scheduled restart". With a daily / weekly plan, the panel shows an extra row "Daily or weekly restart · next x"
- **Restart service**: exits the current process and lets a detached helper start dsh again with exactly the same command line; the helper first opens a local "restart progress page", and once DSH prints a new token the page jumps automatically, **back to the page you were on**; the old panel tab tries to close itself when the countdown ends and asks for a manual close only if the browser refuses
- **Stop service**: exits only, no relaunch. Dangerous buttons are not filled solid red; they use the theme's error colour for an outline and a light fill
- **Check for updates**: runs `npm view @deepseek-ai/dsh@latest version` and compares it with the installed version
- **Update to x.y.z** (shown when an update exists): first checks the DSH compatibility range declared by installed plugins; incompatible ones are listed with their version and requirement, and the user chooses "Update anyway and restart" or cancels; after confirmation the old process exits, the helper runs `npm install -g @deepseek-ai/dsh@x.y.z`, then starts the service again

### Safety gate (on by default)

As long as a session is running or a background job has not finished, **restart and stop are refused**, and the panel lists what is running:

- Detection sources: sessions with `status === "running"` in `ctx.agents`, jobs in `running` / `stopping` in `ctx.jobs`
- Both services are **optional dependencies** (read via `ctx.reflect.get`); when the host does not provide them the plugin still loads, it just does not block
- A refusal returns `error.code === "active-work"`, with the list of running sessions / jobs and two ways out
- To force it: **Restart anyway** / **Stop anyway** (`force: true`); that operation is recorded as `forced`
- To turn the gate off: set `safety: false` in the plugin config
- When another tab already had a restart / stop accepted (the host's `pending` is set), this page **locks its buttons and says why** instead of sending a request that is bound to be refused

### Scheduled stop

The confirmation step for stopping has two gentler options besides "Confirm stop":

- **Stop in 30 seconds** (`delayMs: 30000`): acknowledges immediately, the process exits 30 seconds later, leaving room for background jobs to finish and the browser to save state
- **Stop when idle** (`waitForIdle: true`): polls active jobs and exits as soon as they are idle; if jobs are still running after `idleTimeoutMs` (default 5 minutes) it **cancels the stop** and explains why — it never force-kills
- A delayed stop that comes due while work is still running (without `force`) is **cancelled too**, and the panel states why instead of silently skipping it
- While scheduled, the panel shows "Scheduled stop" and the due time; idle mode shows "The service will stop when all jobs finish"; both can be cancelled with "Cancel scheduled stop" (`cancel-stop`)

For `stop`, omit `delayMs` or pass `0` to request no delay. Blank strings, booleans, arrays, `null` and positive values below one millisecond return `invalid-delay` to prevent an accidental immediate stop.

### Scheduled restart

Restarts can be pushed back by tens of minutes, or fixed to a daily / weekly time.

**Delayed restart** (for "let me finish committing this first"):

- Four quick options: 5 / 15 / 30 minutes or 1 hour later; a custom 1–60-minute delay can also be entered, and selecting acknowledges immediately and the panel row shows the due time (`schedule-restart`)
- "Cancel scheduled restart" (`cancel-schedule`) becomes available immediately. You can schedule one delayed restart at a time. A second request returns `already-scheduled`
- These schedules live only in the current process memory: stopping the service, a manual restart or unloading the plugin clears any pending schedule

**Daily / weekly restart** (for "restart at 3am every day"):

- In the settings page choose "Daily" or "Weekly" + weekday, enter `HH:MM` in 24-hour form and click "Apply" (`set-schedule`); a bad format is reported inline and never written to the host
- The plan is stored in `schedule.json` in the state directory and **survives service restarts, app restarts and machine restarts**: the host reads it back at startup and schedules it again (`get-schedule` shows the current plan and the next fire time at any time)
- The panel gains a row "Daily or weekly restart · next x"; the settings page can "Clear plan" at any time
- When it fires, **the next occurrence is scheduled first**, so even if this one is blocked by the safety gate the plan is not lost
- Plans use the host's local time. If a daylight saving transition skips the requested time, only that occurrence is skipped. The next one keeps the original time

Both kinds run exactly the same path as a manual restart: same safety gate, same helper, same history, same "return to the same page", with the due time (`dueAt`) recorded in the history. If sessions or jobs are still running at that moment, **this occurrence is cancelled** and the reason is written on the panel ("Scheduled restart cancelled: jobs were still running when it was due"); it never bypasses the safety gate. To force a restart at the due time, schedule it with `force: true`.

The **restart warning** counts down the last 60 seconds in both the panel and the collapsed tooltip. A one-time restart and a recurring plan can coexist. The countdown and **Postpone 10 min** (`postpone-restart`) both target the earliest occurrence, with the one-time restart taking priority in a tie. Postponing a recurring restart moves only that occurrence. Cancel applies only to the one-time restart.

If another tab has already changed the restart you try to postpone or cancel, the panel explains the change and refreshes the schedule. The newer schedule stays in place.

### Restart history and failure diagnosis

Every restart / stop records one entry (trigger, mode, port, version, duration, result) in `history.json` in the platform's user state directory (Windows `%LOCALAPPDATA%\dsh-service-panel`, macOS `~/Library/Application Support/dsh-service-panel`, Linux `$XDG_STATE_HOME/dsh-service-panel`, default `~/.local/state/dsh-service-panel`), and the next process **settles** the previous entry at startup:

The restart plan carries a full copy of the environment variables; the helper reads them and deletes the file immediately. Plans older than **7 days** are removed; restart logs are also held to a **16 MB total budget**, oldest first, and the host trims them at boot as well. The newest two logs and anything written in the last hour always survive — one of them may still be appended to by a live process.

| Trace in the log | Conclusion | Panel message |
| --- | --- | --- |
| `helper finished` | Completed | Last restart: completed |
| `aborted: [stop-failed]` | The old process did not exit | The old process did not release the port |
| `aborted: [node-missing]` etc. | The launch path changed | The recorded node / entry no longer exists |
| `aborted: [cwd-missing]` | The directory is gone | The recorded working directory no longer exists |
| `update failed` | The update was not installed | Run `npm install` manually, then restart |
| `aborted: [relaunch-failed]` | The new process did not come up | The new version exited before it was ready |
| Log missing / truncated | Cannot tell | The restart left no usable log |

Repeated failures show the count on the panel and log a `logger.warn` at host startup, so it is never "I clicked and nothing happened".

The helper **only writes `helper finished` when the service is actually ready**: if the new process never prints a token, the log keeps `aborted: [relaunch-failed]` and exits non-zero, and that restart is settled as a failure rather than a success. Also, a restart record older than a day no longer waits for `helperPid` — that pid has long been reused — and is settled from the log instead, so it never hangs in "in progress" forever.

### Restart history list

The "History" row on the panel lays the records from `history.json` out as a table, without digging through logs:

- Newest first; each row shows time, action (restart / stop) · trigger (manual / watchdog), version (as `old → new` when it changed), duration and result
- Four filters at the top (All / Succeeded / Failed / Cancelled) are handled by the host (`list-history`); the browser only holds the current page; the summary line gives "total · failures · average seconds"
- "Copy JSON" puts the current page plus `exportedAt` on the clipboard — enough for an issue or an archive
- With many records the list scrolls inside the card (at most 320px or half the screen), so the card never outgrows the viewport: the title bar is pinned to the top of the card and **"Collapse" is always clickable** — 26 records will not push the panel off-screen
- Records from another day carry the date (`12-03 09:12`), so a three-day-old "result unknown · 1 second" is not mistaken for something that just happened
- Timer-fired records carry their **due time** ("due 03:00"), so a 3 AM recurring restart is not mistaken for a manual one
- **"Succeeded" means it actually came up**: a record whose request was accepted (`ok: true`) but which never came up still counts as failed

### Log viewer

The "Logs" row on the panel and "Log file" in the settings page open the same viewer — no need to leave DSH to find files:

- The list merges host startup logs (`startup-*.log` under `DSH_HOME/logs`) and restart logs (`restart-*.log` in the state directory), newest first by mtime, each showing source, file name, size and time
- Copy puts the tail that is on screen on the clipboard verbatim (including the "last 128 KB only" window), so an issue never needs a manual selection
- Clicking one reads one (`read-log`); the host only accepts **ids it handed out**, so the browser cannot pass an arbitrary path — `..`, absolute paths and other directories all return `invalid-log-id`
- The body reads at most the last **128 KB** (`MAX_LOG_BYTES`) and says "only the last 128 KB is shown" when truncated instead of pretending it is the whole file; a missing file is `log-missing`, a read failure `log-read-failed`
- "View logs" next to "Last restart" **jumps straight** to that restart's log instead of showing the list first
- Opened from the panel the card widens to 520px and closes with the panel; opened from the settings page it is embedded under its settings row

### Diagnostics suggestions

Besides human-readable text, `diagnostics` returns a set of `suggestions`, each a **single action the panel itself can perform** plus a reason:

| When | Suggested action |
| --- | --- |
| The last restart has a failure diagnosis | Read that restart's log (`read-log`, with the specific file) |
| Two or more consecutive failures | Open the log directory (`open-logs`) |
| The previous version can be installed again | Roll back (`rollback`, with the version) |
| Updates are pinned to a version | Clear the pin (`clear-pin`) |

The text also gained `scheduledRestart`, `recurring` (daily / weekly plan), `rollback` and `prefs` lines and now ends with the `suggestions` list, so an issue carries the advice with the state.
The panel turns two of them into buttons: "View log" under the diagnosis banner opens that restart's log, and two or more consecutive failures add "Open folder", without a trip to the settings page.

### Self-check

"Run self-check" in the "Diagnostics" row of the settings page and the "Self-check" row on the panel run the same `self-check`: nine probes, each `pass` / `warn` / `fail`, where `fail` means **that feature is unavailable right now**:

| Probe | What it looks at |
| --- | --- |
| Node version / node binary | Whether the host's `engines` is satisfied: dsh 0.3 and later check the exact Node range the host declares (`^24.22.3 || >=26.13.1`), older hosts keep the Node 20 floor; whether `process.execPath` still exists |
| Restart helper | Whether `relaunch-helper.mjs` can be found |
| State directory / host log directory | Whether it is writable (a probe file is really written and deleted), readable, and how many logs there are |
| Listening port | Whether the port is still held by this process, plus the URL to open |
| Restart history / update preferences | A missing file is normal; corrupt is reported as `corrupt` with a note that defaults were restored |
| Disk space | How much is left, and whether an update fits |

Failures come with a plain sentence (`below the required v20`, `outside the required version range (^24.22.3 || >=26.13.1)`, `not enough space for the update`), so there is no guessing from error codes. When the host is older than the panel it does not blank the page either: it says "Self-check failed: unknown method".

### Plugin compatibility check

The "Plugin compatibility" view in Settings lists **every installed plugin**, not just the failures, with its declared DSH version range and status:

- The declared range comes from `engines.dsh` first, otherwise from `@deepseek-ai/dsh*` in `peerDependencies`; a plugin that declares **nothing** counts as compatible with every version (an empty declaration cannot reject any host), and only a manifest that cannot be read is marked "Unreadable" and listed separately.
- Statuses are "Compatible / Incompatible / Unreadable". Checks use the **currently running DSH version** by default; the target version is picked from a list (running / latest / custom), for example a pre-check before upgrading to `0.3.0`; a custom version must be complete, so a shorthand like `0.3` is rejected.
- Incompatible plugins are named explicitly along with the range that actually rejects the target, so an upgrade or rollback immediately shows which plugin is out of step.
- This is **read-only probing**: it never changes, installs or removes plugins, and it never blocks an update; an unreadable manifest does not fail the whole report — that plugin is simply listed on its own.
- Every incompatible row carries a **Roll back** button: one click asks npm directly, by package name, for the newest release that still accepts the running DSH — it does not depend on the version plan, so a plugin the host already refuses to load can still be rolled back. An inline second confirmation runs `pnpm add` right there; when nothing is found the message distinguishes "no release on this registry", "the registry cannot be read" and "no compatible release" instead of installing something older.
- The same row also has **Find a replacement**: when rolling back cannot help (the plugin has no compatible release at all), it searches npm for similar plugins using three similarity signals — **keywords, name and description** — reads each candidate's `engines.dsh` / peer range, and keeps only those that **really accept the target version**. The header button "Find replacements for N plugin(s)" walks the incompatible plugins one at a time and shows each row as soon as its result arrives, without waiting for the slowest one. Search answers are **cached for five minutes** (per registry and query), so clicking the same row twice — or two plugins with the same keywords — does not spend another anonymous search; failures are never cached and can be retried at once.
  - Candidates are ordered by trust: **installed and compatible** similar plugins come first (switching to one is just a menu toggle), then installable npm packages; every candidate states why it was chosen (which keywords it shares / similar name / similar description), so the list can be checked instead of trusted blindly.
  - When `latest` accepts the target it is used; when only an older release fits, it says "latest does not fit; install x.y.z" instead of silently installing something else; deprecated releases are skipped and prereleases only count when the target itself is a prerelease; the install commands are **copy-only** and the user decides whether to install — this feature does not change the profile either.
  - When npm search is unavailable it degrades to comparing installed plugins only and states why instead of failing the whole block; when no similar candidate exists it gives keywords for a manual search.

### Plugin version plan and rollback

The compatibility check answers "who is incompatible"; the version plan answers "so what now". "Plan versions" in the same view turns a target version into a per-plugin decision.

- The target defaults to the **currently running DSH version** — the rollback case, "I am not upgrading, but a plugin has already moved on". Pick a future version (for example `0.3.0`) to rehearse an upgrade and see how many plugins would break before you take it.
- Every plugin is marked "roll back / upgrade / no change / no compatible version / not published / lookup failed / unreadable", with a **suggested version** (the newest published release that still accepts that DSH version) and a picker for the other compatible versions; `latest` and deprecated releases are never the default suggestion.
- Only plugins that **already fail on the target** are looked up on the registry (one abbreviated packument request each), so a fully compatible profile costs no network at all; an unreachable registry degrades that single row instead of failing the whole plan. The registry is read through three layers — the host's own request, a short-lived child process, then the npm CLI candidate by candidate (this last layer has a total time budget, so a slow npm stops with an explanation instead of spinning the button forever) — so a host process without network still produces a plan.
- "Switch" first asks for an **inline second confirmation** (never a dialog); the host then runs `pnpm add <package>@<version> --save-exact` inside the profile and re-reads the version actually installed under `node_modules`, because a pnpm exit code of 0 is not proof. The panel's own package is managed by the update flow and is not switchable here.
- A switch only writes the profile: **restart DSH** to load the new versions. On failure the tail of the pnpm output comes back unchanged, which tells you whether it was the network or a version that does not exist.
- The panel itself (`dsh-service-panel`) updates through the top version pill: after confirmation the host runs `pnpm add dsh-service-panel@<latest> --save-exact` in the profile, re-reads `node_modules` to verify the version and asks for a restart; only registry dependencies are overwritten, the new release must accept the running DSH version, and the old build keeps running until DSH restarts.

### Reading the harness release notes

"Release notes" on the main panel and the button on the right of the Settings "Diagnostics" row open the same read-only view, which answers "what actually changed in this DSH version":

- It reads **GitHub Releases** (the `dsh-v*` tags of `deepseek-ai/deepseek-harness`) and lists them newest first — no local changelog, and no need to upgrade first.
- Every version is marked "current / latest / prerelease" with its publish date, a full-diff link and a link to GitHub; the version is picked from a list, newest by default.
- Bodies keep their structure (headings, bullets, code blocks, links). The Chinese and English halves are stored separately and one click switches between them; **only versions newer than this one** folds away what you have already run.
- Results are cached for ten minutes and "Refresh" forces a re-read; an exhausted anonymous GitHub budget (403 / 429) is stated as such instead of looking like an empty history.
- When the host process cannot fetch, a short-lived child process tries once; only when both fail is the error reported. The whole view is read-only: it changes no setting and triggers no update.
- If the panel reports an unknown endpoint right after an upgrade, the host is still running older code — restart DSH once.

### Diagnostics bundle

"Export bundle" on the right of the "Diagnostics" row packs everything needed for one troubleshooting round into a ZIP (`export-bundle`):

| Entry | Content |
| --- | --- |
| `diagnostics.txt` | The same text as "Copy diagnostics" (with the actionable suggestions) |
| `manifest.json` | Plugin / host / Node / platform / port / PID / export time |
| `self-check.json` | The full result of the nine probes |
| `history.json` | The last 100 restart records (with statistics) |
| `prefs.json` | Update channel and pinned version |
| `logs/*.log` | The 4 most recent logs (host startup + restart), each truncated to its last 128 KB |

**Tokens and secrets are redacted while packing**: `?token=…`, `"token": "…"`, `Authorization: Bearer …` and hex strings of 32+ characters all become `***`, and nothing leaks from the logs either. The ZIP is written by hand with `node:zlib` (no third-party dependency), stored under `bundles/` in the state directory, keeping only the 5 most recent; if the page can download it, it downloads, otherwise (some restricted webviews) it says exactly where the file is on the host.

### Returning to the same page

During a restart the browser half reports the current view (`pathname` + query without the token + hash) with the request, the host writes it into the restart plan, and the helper reopens the same view using **the new token printed by the new process**. The token always comes from the new process and is never reused.

### Restart progress page

Loading the DSH plugin tree takes tens of seconds; waiting on the old tab means staring at a dead page. The helper now starts a tiny progress page on a random local port and opens it in the default browser immediately: the page shows the phases "Stopping the old service / Installing the update / Starting DSH" and the elapsed seconds, and asks the helper for status every 400ms; once the new process prints a token the page jumps to the same view; if the host prints other "dsh web:" lines after the token line, the token is still recognised. The progress page listens on `127.0.0.1` only, has no external dependencies, and closes as soon as the restart ends.

### Minimal privileges

The plugin only touches itself: `process.pid`, `process.execPath`, `process.argv`, and the plan, logs and `settings.json` in its own state directory; it also **reads** the host's startup log directory (`startup-*.log` under `DSH_HOME/logs`) for the viewer, never writes or deletes it, and only accepts ids the host handed out.
It **does not scan the process table, does not enumerate ports, and does not touch any other process**; to stop the old process it acts only on the one PID recorded in the plan — `taskkill /PID <pid> /F` on Windows (no `/T`, because the helper itself is its child), and `SIGKILL` to that same PID on macOS / Linux.

### Rolling back to the previous version

A broken update does not have to wait for a fix: the settings page reads the **most recent entry with an update** from the restart history, takes its `fromVersion`, and offers "Roll back to x.y.z":

- Only shown when a version was actually changed — a missing `fromVersion`, or one equal to the current version (the update did not really change it), is not rollback-able
- The first click only changes the label to "Confirm rollback to x.y.z"; the second one executes; it goes through `rollback` → the same restart path as "update to a version" (`npm install -g @deepseek-ai/dsh@x.y.z` + restart), so the safety gate, the helper, the history and the return to the same page all behave identically
- The rollback itself is recorded in the history with `fromVersion` set to the version before it, so it can be rolled back again if needed

### Automatic rollback when an update does not come up

Installing a new version whose process never comes up is the worst kind of failure: the service is down and nobody knows. The helper now backs out by itself:

- The restart plan for an update carries a `rollback` (the old version); after installing the new version and starting the new process, the helper still decides readiness by "port answers + token printed"
- If it is not ready by `readyTimeoutMs` (default 90 seconds) the helper **rolls back once**: stop the new process → `npm install -g @deepseek-ai/dsh@old` → start again → wait for readiness again
- The progress page gains a phase "The update did not come up, rolling back…"; a successful rollback still jumps to the page for the new token, so the user does not have to rescue anything by hand
- That restart is marked **rolled back** (`rolledBack`) in the history with the code `update-rolled-back`; if the rollback itself fails the code is `rollback-failed` and the text suggests installing the old version manually
- **It rolls back once, never in a loop**: if the old version does not come up either it stops, writes the reason to the helper log, and does not keep installing back and forth

### Update channel and version pinning

The **update channel** decides which npm dist-tag is queried: `latest` (default) / `next` / `alpha`. Whichever is selected, `check-update` queries that tag and the result still goes into the 30-second cache (the cache key includes the channel, so switching channels never returns a stale result). A stored `rc` is treated as `next`: dsh publishes its release candidates under the `next` dist-tag, and npm never had an `rc` tag.

**Pinning a version** is harder: once `x.y.z` is set the plugin **never asks npm at all** and compares that version with the installed one, suggesting an update / rollback when they differ. Good for "this machine stays on this version". A bad format (say `latest`) is reported inline as "invalid version format" and not written; "Clear" empties the pin and follows the channel again.

Both live in `settings.json` in the host state directory (`{version:1,channel,pin}`), written atomically via tmp + rename; a corrupt file falls back to defaults, so one bad JSON never makes the panel unopenable.

### Settings page

The host Settings gains a "Service control" page: a bar at the top with **Star ⭐ · Problems? File an issue ↗** on the left and a pill on the right that **normally shows the plugin's current version** (e.g. `v0.16.0`) and only queries npm when clicked; when a newer version is found it becomes `old → new` and highlights; click it again to confirm the install, after which the pill turns into "Restart · vX" and one click restarts DSH to load it. Below are six preferences (autostart, restart countdown, icon style, icon colour, desktop pet menu, pet-menu only; autostart can also choose whether to open the browser at startup), the log directory, the **log file viewer**, the **daily / weekly restart** and diagnostic tools (copy diagnostics / run self-check / export bundle), then **update channel / version pin / rollback** (shown only when a rollback is available), and at the bottom **runtime info** (current version, Node, port, PID, uptime, config name) and a **Check for updates** button.

| Setting | Stored in | Notes |
| --- | --- | --- |
| **Start automatically at login** | Host | Writes **one** startup entry for the current user, containing the current launch command: `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\dsh-service-panel.cmd` on Windows, `~/Library/LaunchAgents/dev.dsh-service-panel.plist` on macOS, `$XDG_CONFIG_HOME/autostart/dsh-service-panel.desktop` (default `~/.config/autostart`) on Linux. Once on, the sub-switch "Open the browser at startup" decides whether the command ends with `--no-open` — turn it off and login only starts the service without opening the DSH page; turning autostart off deletes the file |
| **Restart page countdown** | Browser | Seconds this page is kept after a successful restart (1–30, default 5); the card then turns into "Service restarted" |
| **Icon style** | Browser | Power / restart / stop built-in glyphs for the bottom-right button, or upload a PNG / WebP / JPEG image (128×128 recommended, up to 512 KB) as a custom icon, with preview and reset; the icon only, no text |
| **Icon colour** | Browser | "Follow theme" uses the harness accent colour; "Follow plugin" borrows the primary colour of the theme plugin (Claude Style and the wallpaper engine are handled), and the row shows the **actual colour value** it got, or "not detected" |
| **Desktop pet menu** | Browser | When dsh-pet is present, registers "Service control", "Restart service", "Stop service" and "Check for updates" in its right-click menu, **each of the four can be turned off in the settings** (all on by default; turning all off registers nothing and clears "Open from the pet menu only"); restart / stop open the panel for a second confirmation instead of running directly; the bottom-right button keeps its fixed position and is not pushed aside by the pet; dsh-pet must be installed and enabled, and a profile without it never probes the pet route |
| **Open from the pet menu only** | Browser | Hides the bottom-right button and opens the panel from the pet's right-click menu instead; it hides **only after the menu is really registered**, so a failed registration (for example a full owner registry) or a pet that disappears at runtime brings the button back instead of locking the user out. Turning the master menu off suspends the choice rather than clearing it — turning it back on restores it |
| **Log directory** | Host | Shows where the host writes logs (`logs` under `DSH_HOME`, default `~/.dsh/logs`) and opens it in the system file manager; the path comes from the host, never built by the browser. On Windows a window opened by a background process hides behind the browser, so the host brings it **to the foreground** (see the "open directory" row below) |
| **Copy diagnostics / Run self-check** | Browser | The first assembles version, runtime state, resource usage, scheduled restarts, rollback and preferences into text on the clipboard, plus a set of **actionable suggestions** (which log to read / open the log directory / roll back / clear the pin); it **excludes the launch command line and environment variables**, so it can go straight into an issue. The second opens the self-check report on the right of the same row |
| **Plugin version / update** | npm | Not in a row below but the pill on the right of the top bar: it always shows the current version and runs `npm view dsh-service-panel@latest version` when clicked, comparing only this plugin's own package; a newer version turns it into `x → y`, a second click confirms and the host runs `add dsh-service-panel@latest --save-exact` with the profile's own package manager (falling back to `pnpm`), verifies the installed version, then turns the pill into "Restart · vX" with a "Restart now" button that restarts DSH to load it; only registry installs are updated (git / local path dependencies are left alone), and a latest release that rejects the running DSH version is refused |
| **Log file** | Host | Opens the log viewer: host startup logs and recent restart logs, body limited to the last 128 KB; the list is id-based and the browser cannot pass a path |
| **Update channel** | Host | One of `latest` / `next` / `alpha`, deciding which dist-tag is queried; stored in `settings.json` in the state directory |
| **Pin version** | Host | Once `x.y.z` is set only that version is considered and npm is not queried; a bad format is reported inline and can be cleared in one click |
| **Roll back to x.y.z** | Host | Only shown when the history has a record of a version change; two-step confirmation, installs the old version and restarts |
| **Daily / weekly restart** | Host | Choose "Daily" or "Weekly" + weekday, enter `HH:MM` and click "Apply"; the plan is stored in `schedule.json` and re-armed after a host restart, and can be cleared in one click |
| **Export bundle** | Host | Packs diagnostics text, self-check, history, preferences and the 4 most recent logs (tokens redacted) into a ZIP; when the page cannot download it, it reports the path on the host |

Runtime info comes from the host's `status` endpoint, the same data as the overlay card; both "check for updates" buttons do a single `npm view` query and change no files — the top pill checks **this plugin** (`dsh-service-panel`), the one in runtime info checks **the host** (`@deepseek-ai/dsh`). Concurrent checks of the same package are merged into one npm call and a successful result is reused for 30 seconds (several tabs or repeated clicks do not each start an npm); failures are not cached and can be retried at any time. Diagnostics and the log directory come from the same data too, and diagnostics are fetched again before copying so a stale state is never pasted.
When a newer version exists it says "New version x → y found" and points to the "Update and restart" button in the overlay card.

- Autostart touches **only that one startup entry file** (`.cmd` / `.plist` / `.desktop`): no registry, no system service, no process scan; whether to open the browser is encoded in the same command (`--no-open`) instead of another config. The Linux XDG entry only works in desktop sessions that support the spec (GNOME / KDE / XFCE …), not in pure CLI / server environments
- The countdown, icon style and desktop pet menu live in `localStorage`, only affecting the current browser, never the host
- A write failure (e.g. a read-only Startup folder) is explained inline in the settings page and the switch keeps its previous state
- The switch has **three states**: "Reading…" before the host answers, "State unknown, click to retry" when the read fails — "not read" is never drawn as "off"

### Pet menu quick actions

With dsh-pet installed and the "Desktop pet menu" preference on, the pet's right-click menu carries four **optional** items (all on by default; each can be turned off under Settings → "Visible items"):

- **Service control**: opens the panel, same as the corner button
- **Restart service / Stop service**: open the panel **straight into the inline two-step confirmation** — the menu click is only step one, the confirm button is step two, so nothing restarts on a single click; with work running they land on the safety-gate view (restart anyway / wait for idle), the same gate the panel buttons use
- **Check for updates**: opens the panel and queries npm right away, with the result shown in the panel

While a restart countdown is running or another action is in flight, a quick action only opens the panel and never interrupts the current flow.

**Result bubble**: after a restart completes (or fails) the pet says "Restart done in 8.2s" / "Restart failed — open the panel to check" (`POST /dsh-pet-7340/broadcast?pet=…&surface=any`). It prefers the pet whose menu you clicked last, then the page snapshot or the configured pets from `/config`; each result is recorded as spoken only after the host accepts it (localStorage dedupes across tabs) and stale results are never announced; when the pet is asleep or busy (dsh-pet answers `sleeping` / `lock-required` / `lock-lost`) the result is not recorded as spoken and is retried on the next status poll. Turning off "Desktop pet menu" (or turning all four items off) unregisters the menu and turns the bubble off with it.

If all four items are off the pet menu is **not registered** (and any existing host registration is removed), "Open from the pet menu only" is cleared automatically, the bottom-right button stays, and the settings page says why.

Turning the "Desktop pet menu" master switch off **suspends and unregisters** the menu on the host: it no longer clears "Open from the pet menu only", so turning the menu back on re-registers the menu and hides the button again as before. When the pet disappears at runtime (its menu route starts answering with the page fallback or 404) the panel re-registers with backoff on the next poll, and a registration that keeps failing brings the corner button back.

### Sidebar tab (dsh-better-sidebar)

With **dsh-better-sidebar** installed, the panel also registers itself as a "Service control" sidebar tab (`dsh-service-panel:service`):

- It is the **same card** the corner button opens: status, restart / stop, update check, logs, history and self-check all work, always expanded
- Works in the dsh-better-sidebar 0.35–0.37 (including dsh 0.4) right sidebar and bottom workbench: it is listed on the right sidebar start page and the bottom workbench start page, and in a short bottom pane the card fits the pane and scrolls internally so the action buttons stay reachable
- Optional dependency: without the sidebar plugin everything stays as it was (corner button only); the tab is disposed when the sidebar goes away
- While the tab is not the active one it **pauses polling** and refreshes once when you switch back
- To hide it, disable the tab in the sidebar's own settings — no configuration of this plugin is needed

### Collapsing the panel

Three ways to collapse the panel back to just the icon:

- Click the **—** (minus) in the top-right corner of the title bar
- Click **anywhere outside** the card (the host page, another plugin's buttons — anything counts)
- Press **Esc**

Clicks inside the card do not collapse it by mistake. Besides status and port, the collapsed tooltip grows a line when a timer is armed — **"Restart scheduled · due time" / "Stop scheduled · due time"** (an idle-waiting stop reads "Stops once all work finishes") — so you know when the service will act without expanding.

Preferences (icon, accent, pet menu, …) live in the browser's localStorage and **sync across open tabs instantly**: a change on the settings page reaches every other tab's corner button without a reload.

### Language

The panel follows the host language and switches between **Chinese / English** automatically, with no configuration:

- Priority: `<html lang>` → `navigator.languages` / `navigator.language` → English fallback
- Switching the language at runtime takes effect **immediately**: the panel subscribes to the host locale runtime and also watches `<html lang>` changes
- It still works without a locale runtime, falling back to reading `<html lang>`

Every dangerous action is confirmed inline, never with a dialog.

## Implementation notes

| Part | File | Notes |
| --- | --- | --- |
| Host half | lib/index.js | Cordis functional plugin. When the host publishes `connection.rpc` the panel mounts on that channel (authentication and the Host / Origin / trustedHosts policy stay with the host, and the panel keeps no HTTP entry point of its own); a host without that seam falls back to its own `/dsh-service-panel` prefix route with the same checks in the handler. Endpoints: status / diagnostics / open-logs / check-update / check-plugin-update / check-plugin-compat / plugin-compat-report / plugin-version-plan / plugin-version-resolve / plugin-version-apply / plugin-alternatives / harness-notes / plugin-self-update / restart / stop / cancel-stop / set-autostart / self-check / list-history / list-logs / read-log / get-prefs / set-prefs / schedule-restart / cancel-schedule / postpone-restart / get-schedule / set-schedule / export-bundle / rollback, all unregistered with the plugin |
| Activity probe | lib/activity.js | Reads `agents` / `jobs` via `ctx.reflect.get`, returns `checked: false` when neither exists and never blocks by mistake |
| History and diagnosis | lib/history.js | Reads and writes `history.json`, settles the previous entry (from the helper's terminal marker), maps failure codes to diagnostics; each record also carries `fromVersion`, which rollback relies on; `queryHistory` handles paging, filtering by result / action and statistics ("succeeded" counts settled results, not accepted requests); restart logs are trimmed by a 7-day and a 16 MB threshold |
| Self-check | lib/self-check.js | Nine read-only probes: Node and `execPath`, the helper file, the state directory (write a probe then delete it), the host log directory, the listening port, the two JSON files, free disk space; each returns `pass` / `warn` / `fail` plus an error code |
| Reveal directory | lib/reveal.js | Opens a folder in the system file manager; on Windows a hidden PowerShell does "open the window + raise it" in one go: it records the existing Explorer windows, opens the target with `explorer.exe`, polls for the **newly appeared** window (a title match is only a fallback, because Explorer sometimes titles a window after its parent directory), then releases the foreground lock with `AttachThreadInput` and calls `SetForegroundWindow` (falling back to a synthetic ALT only if that fails), waiting at most 6 seconds — failing to raise it never changes the "already opened" conclusion. The script prints an `OPENED` marker right after `Start-Process`: if PowerShell is killed during the `Add-Type` compilation (possible on a slow first run), `reveal` falls back to opening the folder directly instead of claiming success |
| Scheduled restart plan | lib/schedule.js | Parses `HH:MM` / weekdays from `schedule.json`, atomic read and write, next fire time; the plan is persisted and rescheduled when the host starts |
| Diagnostics bundle | lib/bundle.js + lib/zip.js | Assembles the entries and **redacts before truncating** (`?token=` / JSON credentials / `Bearer` / hex strings of 32+ characters); logs keep only the last 128 KB; the ZIP is written by hand with `node:zlib`'s `deflateRawSync`, no third-party dependency |
| Log reading | lib/logs.js | Lists host startup logs and restart logs, reads the last 128 KB by id; only accepts ids it handed out and rejects path traversal |
| Update preferences | lib/host-prefs.js | Channel / pinned version in `settings.json` in the state directory: atomic writes, fallback on a corrupt file, explicit error codes for invalid values |
| Restart helper | lib/relaunch-helper.mjs | Runs directly with `process.execPath`, never through a shell; opens the local progress page first, waits for the old process's **listening port to close** (not for the pid to disappear) → `npm install -g` when needed → spawns again with the same command line |
| Progress page | lib/progress-page.mjs | A single page with no external dependencies; served by the helper on a random `127.0.0.1` port; the page jumps by itself once the new process prints a token |
| Browser half | lib/client.js | Registered into `shell.overlay` (bottom-right button) and `settings.section` (settings page), same-origin POST, authenticated by the browser cookie, never touches the token |
| Autostart | lib/autostart.js | Reads and writes only one startup entry for the current user (Windows `.cmd`, macOS `LaunchAgent`, Linux `.desktop`), with the content taken from the real command line of the current process; whether to open the browser is encoded in the same command as `--no-open` |

A few key design decisions:

- **How it exits**: the host does not expose a way to stop the service, so it follows the approach known to work in this repo (dsh-auto-update): reply to the RPC first, then `setTimeout(process.exit, 150)`.
- **Restart detection**: on Windows a terminated process may still be in the process table, so a live pid does not prove the service is up; the helper therefore uses "the port no longer answers" as its only criterion.
- **No `taskkill /T`**: the helper is itself a child of the old process, and a tree kill would take it down too, leaving nobody to restart the service.
- **Updates run after exit**: on Windows a running process locks its files, so npm has to wait for the old process to exit.
- **Refusing is safer than confirming**: while jobs are running it does not "ask again" but **refuses outright** and points at `force`; interrupting really requires a second click on "Restart anyway".
- **A scheduled stop never force-kills**: when waiting for idle times out it **cancels**, rather than killing the process at the due time and losing data.
- **A scheduled restart does not bypass the safety gate either**: if jobs are still running when it is due it cancels and explains why; forcing it requires an explicit `force`.
- **Rollback reuses the restart path**: only the target version changes to the `fromVersion` from the history; the safety gate, helper, history and return to the same page need no second implementation.
- **The plan is persisted before it is scheduled**: daily / weekly restarts go into `schedule.json` and are re-armed when the host starts; when one fires the next occurrence is scheduled first, so a safety-gate refusal never loses the plan.
- **Automatic rollback happens once**: it only backs out when the new process has not printed a token within `readyTimeoutMs`, and the target must come from this restart plan's `fromVersion` — the helper never guesses a version from the history and never installs back and forth.
- **Logs are addressed by id, not by path**: `list-logs` hands out ids and `read-log` only accepts ids; the single exception is the log path of that one restart in the panel, and it must be a `restart-*.log` inside the state directory.

After a restart the process token changes and old cookies stop working, so the helper scans the new process output for `dsh web:` lines, takes the last URL that carries a token, and opens it in the default browser.

The helper log is written to `restart-<time>.log` in the same state directory; when a restart fails, read that file first.

## Installation

This package is a standard dsh bundle: `dsh.bundle.patch` in `package.json` points at the bundled `cordis.patch.yml`, and the installer adds it to the profile's bundle list automatically — **no manual patch edits needed**.

```bash
# From npm (latest)
dsh plugin --profile web add dsh-service-panel

# From a local directory / tarball
dsh plugin --profile web add ./dsh-service-panel-<version>.tgz
```

> **If you get `ERR_PNPM_TARBALL_IO_ERROR: numeric field was not a number`**
>
> This is a sync delay of the Chinese mirror `registry.npmmirror.com`: right after a release the mirror only has the `0.0.0-stage` placeholder version npm creates automatically, whose tarball is a 302 redirect that pnpm cannot parse. Three ways out:
>
> 1. Wait a few minutes and retry (the mirror usually catches up within minutes);
> 2. Pin the version explicitly (e.g. `dsh-service-panel@0.16.0`) so pnpm fetches that version's tarball directly;
> 3. Point at the official registry temporarily: `dsh plugin --profile web add dsh-service-panel@0.16.0 --registry=https://registry.npmjs.org`.

Restart the harness once after installing. `dsh --profile web --dump-config` should show a single `service-panel` entry in the merged config.

## Development and tests

```bash
node tests/run-all.mjs                                  # offline suite (23 suites)
node tests/e2e-live.mjs --port 18099 --token <token>    # end-to-end restart against a real host
```

macOS branches can be verified without a Mac: `darwin-autostart.mjs` runs the real `~/Library/LaunchAgents` write / read / delete flow with `platform="darwin"` (pointing `HOME` / `USERPROFILE` at a temp directory), on Windows and Linux too; on a real Mac that suite additionally runs `plutil -lint` on the plist launchd will read. All 23 suites pass on Linux and Windows; `helper-smoke` / `progress-page-unit` need an environment that allows loopback listening and fail in a restricted sandbox, while the other 21 still run.

| Suite | Coverage |
| --- | --- |
| `client-smoke.mjs` | Collapse/expand rendering, minus icon, click-outside collapse, Chinese/English copy |
| `ui-behavior.mjs` | Esc / touch collapse, two-step confirmation and cancel, uptime, **memory / CPU rows**, offline state, **safety gate blocking and forcing through**, **delayed and idle-waiting stop**, **cancel scheduled stop**, **failure diagnosis and consecutive failures**, **diagnosis suggestion buttons (view log / open folder)**, **a stop cancelled at its due time explains why**, **an action already accepted by another tab locks this panel**, **reporting the current view**, **pre-upgrade plugin incompatibility warning and choice**, button colours, **card staying inside the viewport / title bar always present / history list scrolling internally**, **collapsed tooltip naming an armed timer (restart / stop / idle wait)**, **restart warning banner (countdown, postpone, recurring without cancel)**, **the per-endpoint request timeout budget**, **the locale subscription going through a dynamic inject (a late service still lands, the disposer is returned)**, dictionary key parity |
| `activity-unit.mjs` | Activity probe: running agent / running·stopping job counted, completed and idle not counted, no blocking when the services are missing |
| `history-unit.mjs` | History settling, the diagnostic mapping for every failure code, consecutive failure count, whitelist projection, record cap, **log labels not treated as timestamps**, **in-progress restarts / scheduled stops not settled early**, **later stdout never stretches a restart (settling uses the helper's terminal marker)**, old plan cleanup, **restart logs trimmed by a total byte budget (newest two and anything written in the last hour survive)**, **the rollback candidate outlives the ten-entry projection**, **paging / filtering by result and action / statistics (accepted but failed is not a success) / reading a page does not settle**, **unsettled records older than a day stop waiting for a reused pid** |
| `safety-gate.mjs` | Real child process running the real plugin: restart/stop refused, `force` allowed, delayed stop, idle-waiting stop, idle timeout **cancels** instead of force-killing |
| `helper-smoke.mjs` | Nine restart helper scenarios (clean exit, stubborn process, failed update, **restoring the previous view**, **relative entry path**, **tampered update target skipped**, **automatic rollback when the update is not ready**, **stopping when the rollback does not come up either**, **doing nothing without a rollback target**), **restart progress page and readiness redirect**, **plan file deleted after reading**, failure log for a corrupt plan |
| `progress-page-unit.mjs` | Progress page and local server: page 200 / HTML, status phases and readyUrl, log path, unknown path 404, port released after close |
| `host-smoke.mjs` | HTTP gate: method, body limit (413 without destroying the connection), malformed JSON, 401/403, unknown endpoint, failure paths of both update checks, **plugin compatibility probe before an upgrade**, **resource and log directory fields of status**, **diagnostics endpoint**, **daily / weekly restart read, write and invalid input**, **diagnostics bundle (ZIP header, base64 length, path on disk)**, **the host RPC seam (mounts on `connection.rpc` when present, mounts no second web route, an unknown endpoint still gets a coded failure)** |
| `browser-unit.mjs` | Browser launch command: Windows does not go through cmd.exe, `&` and the token in the URL are preserved; macOS / Linux branches |
| `settings-unit.mjs` | Three-platform autostart file generation and refusal (`.cmd` / `.plist` / `.desktop`), the `set-autostart` endpoint, reading and writing the thirteen settings rows (six preferences + log directory + diagnostics copy + log file + channel + pin + rollback) and their failure messages, **channel switching and pinned version (including no request for an invalid version)**, **two-step rollback confirmation**, **log viewer list / body / back / source tags / copy body**, **history rows with dates across days**, **self-check report (nine probes / summary / re-run / notice when the host does not support it)**, **restart history list (filter / statistics / copy JSON / empty history)**, **autostart three states (reading / unknown retryable / on and off)**, **the sub-switch for opening the browser at startup (`--no-open` added and removed in the command)**, **a helper-injected `--no-open` never disables the login page**, **icons drawing only a glyph, custom icon upload (type / size validation, preview, reset, corner rendering), theme plugin primary colour taking over**, **desktop pet menu (settings row, fixed position, opening from the menu, hiding and restoring the button, quick-action confirmation and safety gate, per-item switches, all-off registers nothing and unregisters the host menu, clears pet-only, the master switch does not clear pet-only, a failed registration brings the corner button back)**, **restart postponement (host endpoint, recurring shifts only this occurrence)**, **pet result bubble (`surface=any`, pet chosen from last click / page snapshot / config, host rejection not recorded as spoken, transient refusal retried, cross-tab dedupe, failures announced, stale silent)**, **Star link, always-visible version pill and clicking it runs a self-check, confirming a panel self-update and prompting for restart (failure notice and retry, restarting state)**, **opening the log directory**, **copying diagnostics to the clipboard**, **daily / weekly restart (daily·weekly switching, weekdays, no request for an invalid time, apply and clear)**, **diagnostics bundle (host path when the page cannot download, failure notice)**, **cross-tab preference sync (storage event, unrelated keys ignored, listener cleanup)**, **better-sidebar tab (registration contract, embedded rendering and scrolling, no collapse control, disposer, polling paused while hidden)** |
| `darwin-autostart.mjs` | Full macOS LaunchAgent flow: path, XML escaping, `--no-open` round trip, a single file, deletion; on a real Mac it also runs `plutil -lint` |
| `plugin-compat-unit.mjs` | DSH compatibility probe for installed plugins: semver ranges (`^` / `~` / `||` / hyphen / prerelease), `engines.dsh` vs `peerDependencies` priority, missing manifest skipped, error paths |
| `plugin-alternatives-unit.mjs` | Replacement suggestions: argument and host validation, no search for a compatible profile, hyphenated names and the broad-term fallback, installed and registry candidates with reasons, deprecated releases skipped and prereleases gated by the target, undeclared candidates flagged, link sanitising, degradation on search / HTTP / packument failure, requested-plugin filtering and limit, **the search cache (a repeat inside the window needs no request, an expired one does)** |
| `plugin-upgrade-unit.mjs` | Version plan and rollback: abbreviated packument reads and caching (404, timeout, failures not cached), version collection and ordering, the eight statuses, `latest` and deprecated releases never suggested, prerelease-host vs stable-host candidate rules, the whole plan (only failing plugins are fetched, verdict and counts, invalid target versions), and the executor (no confirmation / own package / unknown plugin / unknown version / incompatible / install failed / verify failed / success), plus **self-update** (no confirmation / already current / new release incompatible / install failed / verify failed / non-registry dependency / success / concurrent clicks start one installer) |
| `release-notes-unit.mjs` | Release notes: body parsing (headings / bullets / code fences / links / entities / continuations / long-text clamp / block cap), the bilingual split with an "English" heading fallback, tag filtering and non-dsh releases, cache and forced refresh, limit clamping, 403 / 429 and the child-process fallback, an empty list, and the endpoint / view wiring |
| `logs-unit.mjs` | Log listing and reading: both sources, newest-first by mtime, id resolution, path traversal refused, 128 KB truncation dropping a partial line, missing file error code, **the file growing during the read still stays under the cap** |
| `prefs-unit.mjs` | `settings.json`: defaults, fallback on a corrupt file, channel validation, pin validation and clearing, atomic and concurrent writes, error codes |
| `schedule-unit.mjs` | Daily / weekly plans: `HH:MM` parsing and zero padding, mode and weekday validation, next fire time (same day / next day / next week / exactly due), description text, atomic read and write of `schedule.json` and fallback on a corrupt file, clearing |
| `zip-unit.mjs` | Hand-written ZIP: CRC32, deflate, UTF-8 name flag, directory and EOCD, entry name rejection (empty / absolute / `..` / directory), size cap, readable back by `readZipNames` |
| `bundle-unit.mjs` | Diagnostics bundle: redaction of four kinds of credentials (query token / JSON field / `Bearer` / long hex string), log tail truncation dropping a partial line, entry name deduplication, manifest and byte counts consistent, input validation |
| `self-check-unit.mjs` | Nine probes one by one: version too old / unparsable, writable directory (probe cleaned up), log count, port and URL, missing and corrupt JSON, free disk space, consistent summary, no temp files left |
| `reveal-unit.mjs` | Reveal directory: three-platform commands, Windows activation script (backslash normalisation, single-quote doubling, new window detection, title fallback, `AttachThreadInput` + ALT fallback, twenty polls), **the embedded C# actually compiled** (`Add-Type` uses an old compiler where inline `out` declarations fail silently), a stuck / failing / refused raise is not a failure, falling back to a direct open only when PowerShell cannot start, an error only when opening fails |
| `version-unit.mjs` | semver parsing and prerelease comparison |
| `e2e-live.mjs` | Real host: login, status, update check, concurrent restart exclusion, real restart changing the PID |

## License

MIT
