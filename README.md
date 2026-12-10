# dsh-service-panel

**中文** · [English](README.en.md)

> **English** — dsh-service-panel adds a service-control button to the DeepSeek Harness Web UI: one click to restart or stop the service and to check / install harness updates. A restart first opens a local progress page and jumps back to the page you were on once DSH is ready. Works on Windows, macOS and Linux (Startup shortcut / LaunchAgent / XDG autostart). Also included: a safety gate that refuses restarts while sessions or jobs are running, delayed and idle-waiting stops, a restart history with failure diagnosis, a log viewer, a nine-probe self-check, a redacted diagnostics ZIP, scheduled daily / weekly restarts, rollback (automatic once when an update does not come up), and update channels with version pinning.
>
> Full English documentation: **[README.en.md](README.en.md)**

给 DeepSeek Harness Web 面板加一个服务控制图标：一键**重启**、**关闭**服务，并**检查 / 安装 harness 更新**。重启时会先打开一个本地进度页，DSH 就绪后自动跳转，不再盯着失效页面。
支持 **Windows、macOS、Linux**：登录自启动分别写入 Startup 快捷方式、LaunchAgent 与 XDG 自启动项。
设置页顶部带一条 **点个 Star ⭐ · 提 issue ↗** 的外链，右侧是一枚常显当前版本、点一下就检查本插件更新的胶囊。
设置页还提供**一键复制诊断信息**：把版本、运行状态、资源占用和最近的重启记录整理成一段文本，方便贴到 issue 里。
需要更多材料时，「导出诊断包」把这段文本连同自检、历史与最近几份日志打成一个 ZIP（token 与密钥全部打码）。
需要看原始日志时，面板里能直接打开**日志查看器**（宿主启动日志 + 最近的重启日志，只读末尾 128 KB），设置页也能**打开日志目录**；面板上的「上次重启」会写明**结果、用时和触发方式**。
配了登录自启动后，还能单独决定登录时**是否自动打开 DSH 浏览器页面**。

默认带**安全闸**：有会话或后台任务在跑时，重启与关闭会被**直接拒绝**（不是弹窗让你自己判断），
关闭还支持**延迟**与**等空闲**，每次重启都会记进历史，失败时直接告诉你原因。

还支持**定时重启**——5 / 15 / 30 / 60 分钟或自定义 1–60 分钟后，也可以固定成**每天 / 每周几点**（计划落盘，重启后依然有效，到点前随时可取消）、**回滚到上一个版本**（用重启历史里记下的旧版本号，走同一条重启路径；更新装完新进程起不来时**自动回滚一次**）、以及**更新通道与版本锁定**（`latest` / `next` / `rc`，或锁死某个具体版本）。诊断信息附带**可执行的建议**——读哪份日志、打开日志目录、回滚、清除锁定，每条都说明为什么建议它；整套材料还能**导出成 ZIP**（token 已打码）。

## 界面

右下角、紧挨「检查更新」胶囊的左边，是一个电源图标（悬浮显示状态与提示，不占空间）：

- 鼠标悬停：显示服务状态、端口；有新版本时提示「可更新到 x.y.z」
- 点击：展开面板，显示状态 / 端口 / PID / 已运行时长 / 内存 / CPU / 版本 / 最新版本 / 上次重启（结果 · 用时 · 触发方式）
- **日志**：一行「日志 · 查看日志」，点开是查看器——左侧列表分「宿主」「重启」两类，点一条读一条，正文只读末尾 128 KB 并标明被截断；卡片同时加宽到 520px
- **定时重启**：确认区多一个「定时重启」，可选 5 / 15 / 30 / 60 分钟，或输入 1–60 之间的自定义分钟数；排上之后行里显示到点时间，按钮只剩「取消定时重启」。设了每天 / 每周的计划时，面板另有一行「每天或每周定时重启 · 下次 x」
- **重启服务**：退出当前进程，由 detached 助手用完全相同的命令行重新拉起 dsh；助手先打开一个本地「重启进度页」，DSH 打印新 token 后页面自动跳转，并**回到你原来那个页面**；原面板标签页在倒计时结束后会先尝试自动关闭，浏览器拒绝时再提示手动关闭
- **关闭服务**：只退出，不重新拉起。危险操作按钮不铺整块红底，只用主题的错误色做描边与淡色填充
- **检查更新**：执行 `npm view @deepseek-ai/dsh@latest version`，与当前安装版本比对
- **更新到 x.y.z**（有更新时出现）：先检查已安装插件声明的 DSH 兼容范围，若有不兼容的插件会列出版本与要求，由用户选择「仍要更新并重启」或取消；确认后旧进程退出，由助手执行 `npm install -g @deepseek-ai/dsh@x.y.z`，再拉起服务

### 安全检查（默认开启）

只要还有会话在跑或后台任务没收尾，**重启和关闭都会被拒绝**，面板直接把在跑的东西列出来：

- 检测来源：`ctx.agents` 里 `status === "running"` 的会话，`ctx.jobs` 里 `running` / `stopping` 的任务
- 两个服务都是**可选依赖**（走 `ctx.reflect.get` 读取），宿主没提供时插件照常加载，只是不做拦截
- 被拒绝时返回 `error.code === "active-work"`，附带在跑的会话 / 任务清单和两条出路
- 想强行继续：用「**仍然重启** / **仍然关闭**」（即 `force: true`），这次操作会作为 `forced` 记进历史
- 关掉闸门：插件配置写 `safety: false`

### 定时关闭

确认关闭那一步除了「确认关闭」还有两个更温和的选择：

- **30 秒后关闭**（`delayMs: 30000`）：立刻回执，30 秒后进程才退出，留给后台任务收尾和浏览器存状态
- **等空闲后关闭**（`waitForIdle: true`）：轮询活跃任务，一旦空闲立刻退出；超过 `idleTimeoutMs`（默认 5 分钟）还有任务在跑就**取消这次关闭**并说明原因，绝不硬杀
- 定时期间面板显示「定时关闭」和到点时间；等空闲模式显示「任务全部结束后会自动关闭服务」，两种模式都可以「取消定时关闭」（`cancel-stop`）

### 定时重启

重启可以推后几十分钟，也可以固定成「每天 / 每周几点」。

**延时重启**（适合「等我把手上这件事提交完再重启」）：

- 四个快捷选项：5 / 15 / 30 分钟后、1 小时后；也可输入 1–60 之间的自定义分钟数，选中即刻回执，面板行里显示到点时间（`schedule-restart`）
- 排上之后，重启与关闭按钮让位给一个「取消定时重启」（`cancel-schedule`）；同一时刻只允许一个排程，已有排程再点会得到 `already-scheduled`
- 这类排程只活在当前进程内存里：关闭服务、手动重启、插件卸载都会顺手清掉未到点的排程

**每天 / 每周定时重启**（适合「每天凌晨 3 点重启一次」）：

- 设置页里选「每天」或「每周」+ 星期几，填 24 小时制的 `HH:MM`，点「应用」（`set-schedule`）；格式不对就地提示，不会写进宿主
- 计划写在状态目录的 `schedule.json`，**重启服务、关掉再开、机器重启后依然有效**：宿主启动时读回来重新排程（`get-schedule` 随时能看当前计划与下次触发时间）
- 面板上多一行「每天或每周定时重启 · 下次 x」；设置页里可随时「清除计划」
- 到点后**先排下一次**再执行本次，所以即使这次被安全闸挡下，计划也不会丢

两种情况到点走的都是**和手动重启完全同一条路**：同一个安全闸、同一个助手、同一份历史、同样的「回到原页面」，历史里带上到点时间（`dueAt`）。到点时如果还有会话或任务在跑，**取消这一次**并在面板上写明原因（「定时重启已取消：到点时还有任务在运行」），不会越过安全闸硬来；要强行到点重启，排程时带 `force: true`。

### 重启历史与失败诊断

每次重启 / 关闭都记一条（触发方式、模式、端口、版本、耗时、结果），写在当前平台的用户状态目录下（Windows `%LOCALAPPDATA%\dsh-service-panel`、macOS `~/Library/Application Support/dsh-service-panel`、Linux `$XDG_STATE_HOME/dsh-service-panel`，默认 `~/.local/state/dsh-service-panel`）的 `history.json`，新进程启动时**结算**上一条：

重启计划里带着一份完整的环境变量副本，助手读入后立即删除；超过 7 天的旧计划与日志会在下次重启时清理。

| 日志里的痕迹 | 结论 | 面板提示 |
| --- | --- | --- |
| `helper finished` | 已完成 | 上次重启：已完成 |
| `aborted: [stop-failed]` | 旧进程没退 | 旧进程没有释放端口 |
| `aborted: [node-missing]` 等 | 启动路径变了 | 记录的 node / 入口已不存在 |
| `aborted: [cwd-missing]` | 目录没了 | 记录的启动目录已不存在 |
| `update failed` | 更新没装上 | 先手动 `npm install` 再重启 |
| `aborted: [relaunch-failed]` | 新进程没起来 | 新版本没有就绪就退出了 |
| 日志缺失 / 半截 | 无法判断 | 重启没留下可用日志 |

连续失败会在面板上带出次数，宿主启动时也会 `logger.warn` 一条，避免"点了没反应"。

助手**只有在服务真的就绪时才写 `helper finished`**：新进程一直没打印 token 的话，日志里留的是 `aborted: [relaunch-failed]` 并以非零码退出，这条重启会被结算成失败，而不是记成一次成功。另外，一条超过一天还没结算的重启记录不再继续等 `helperPid`——那个 pid 早被别的进程复用了，现在直接按日志结算，避免它永远挂在「进行中」。

### 重启历史列表

面板上的「历史」一行把 `history.json` 里的记录摊成一张表，不用翻日志：

- 最新在前，每行是时间、动作（重启 / 停止）· 触发方式（手动 / 看门狗）、版本（换过版本时写成 `旧 → 新`）、耗时与结果
- 顶部四个过滤（全部 / 成功 / 失败 / 取消）直接交给宿主做（`list-history`），浏览器只持有当前这一页；统计行给出「共几次 · 失败几次 · 平均几秒」
- 「复制 JSON」把当前这一页连同 `exportedAt` 写进剪贴板，贴 issue 或留档都够用
- 记录多的时候列表在卡片里自己滚（最高 320px 或半屏），卡片不会长过屏幕：标题栏固定在卡片顶部，**「收起」永远点得到**——26 条记录也不会把面板顶出视口
- 不是今天的记录会带上日期（`12-03 09:12`），免得把三天前的「结果未知 · 1 秒」当成刚发生的
- **「成功」只算真的起来了**：请求被接受（`ok: true`）但结果没起来的记录仍算失败，免得把失败当成功

### 日志查看器

面板上的「日志」一行和设置页的「日志文件」打开的是同一个查看器，不用离开 DSH 去找文件：

- 列表把宿主启动日志（`DSH_HOME/logs` 下的 `startup-*.log`）与重启日志（状态目录的 `restart-*.log`）按修改时间倒序放在一起，每条显示来源、文件名、大小与时间
- 点一条读一条（`read-log`）；宿主只认**自己给出的 id**，浏览器传不了任意路径——`..`、绝对路径、别的目录一律 `invalid-log-id`
- 正文最多读末尾 **128 KB**（`MAX_LOG_BYTES`），超出时明确写「只显示最后 128 KB」，不假装给了全文；文件不存在 / 读失败分别是 `log-missing` / `log-read-failed`
- 面板「上次重启」旁的「查看日志」会**直接定位**到那次重启的日志，而不是先给列表
- 从面板打开时卡片自动加宽到 520px，收起面板即关闭；从设置页打开时嵌在设置行下方

### 诊断建议

`diagnostics` 除了给人看的文本，还返回一组 `suggestions`，每条都是**这个面板自己能做的一个动作**加一句理由：

| 什么时候 | 建议的动作 |
| --- | --- |
| 上次重启有失败诊断 | 读那次重启的日志（`read-log`，带具体文件） |
| 连续失败 ≥ 2 次 | 打开日志目录（`open-logs`） |
| 上一个版本还能装回去 | 回滚（`rollback`，带版本号） |
| 更新被锁在某个版本 | 清除锁定（`clear-pin`） |

文本本身也补了 `scheduledRestart`、`recurring`（每天 / 每周计划）、`rollback`、`prefs` 几行，贴 issue 时不用再手写这些状态。

### 自检

设置页「诊断信息」行里的「运行自检」与面板上的「自检」一行，跑的是同一个 `self-check`：九项探测，每项只有 `pass` / `warn` / `fail`，`fail` 表示**对应功能现在不可用**：

| 探测 | 看什么 |
| --- | --- |
| Node 版本 / node 可执行文件 | 是否满足 `engines`；`process.execPath` 还在不在 |
| 重启助手 | `relaunch-helper.mjs` 能不能找到 |
| 状态目录 / 宿主日志目录 | 能不能写（真的写一个探针文件再删掉）、能不能读、有几个日志 |
| 监听端口 | 端口是否仍由自己持有，顺带给出访问地址 |
| 重启历史 / 更新偏好 | 文件缺失算正常；损坏给 `corrupt`，并写明已回落默认值 |
| 磁盘空间 | 还剩多少，装不装得下更新 |

失败项直接带一句人话（`低于要求的 v20`、`空间不足，装不下更新` 等），不用再对着错误码猜。宿主比面板旧时也不会白屏，会明说「自检失败：unknown method」。

### 导出诊断包

设置页「诊断信息」行右侧的「导出诊断包」把一次排障需要的东西打成一个 ZIP（`export-bundle`）：

| 条目 | 内容 |
| --- | --- |
| `diagnostics.txt` | 与「复制诊断信息」同一份文本（含可执行建议） |
| `manifest.json` | 插件 / 宿主 / Node / 平台 / 端口 / PID / 导出时间 |
| `self-check.json` | 九项自检的完整结果 |
| `history.json` | 最近 100 条重启记录（含统计） |
| `prefs.json` | 更新通道与锁定版本 |
| `logs/*.log` | 最近 4 份日志（宿主启动日志 + 重启日志），每份只取末尾 128 KB |

**token 与密钥在打包时就打码**：`?token=…`、`"token": "…"`、`Authorization: Bearer …`、32 位以上的十六进制串一律换成 `***`，日志里也不会漏。ZIP 由宿主用 `node:zlib` 手写（没有第三方依赖），写完存在状态目录的 `bundles/` 下并只保留最近 5 份；页面能下载就直接下载，不能下载（某些受限 webview）就明说文件在宿主上的哪个路径。

### 重启后回到原页面

重启时浏览器半会把当前视图（`pathname` + 去掉 token 的 query + hash）随请求上报，宿主写进重启计划，
助手用**新进程打印的新 token** 拼回同一个视图再打开。token 永远来自新进程，不会沿用旧的。

### 重启进度页

DSH 的插件树加载要几十秒，如果直接等旧标签页失效，用户会盯着一个死页面。助手现在先在本机随机端口起一个很小的进度页并立刻用默认浏览器打开：页面显示「关闭旧服务 / 安装更新 / 启动 DSH」阶段和已用时秒数，每 400ms 向助手取一次状态；新进程打印 token 后页面自动跳到同一个视图；宿主若在 token 行之后又打印其它「dsh web:」日志，也会正确识别 token。进度页只监听 `127.0.0.1`，无外部依赖，重启结束即关闭。

### 最小权限

插件只操作自己：`process.pid`、`process.execPath`、`process.argv`，以及自己状态目录下的计划、日志与 `settings.json`；此外**只读**宿主的启动日志目录（`DSH_HOME/logs` 下的 `startup-*.log`）供查看器显示，从不写入、不删除，读取也只接受宿主自己给出的 id。
**不扫描进程表、不枚举端口、不碰任何其它进程**；需要停旧进程时，只对计划里记录的那一个 PID 动手——Windows 上调用
`taskkill /PID <pid> /F`（不加 `/T`，因为助手本身是它的子进程），macOS / Linux 上对同一 PID 发 `SIGKILL`。

### 回滚到上一个版本

更新装坏了不用等修：设置页读重启历史里**最近一次带更新的条目**，取出它的 `fromVersion`，给一个「回滚到 x.y.z」：

- 只在「确实换过版本」时出现——`fromVersion` 缺失、或和当前版本相同（更新没真的改版本）都不算可回滚
- 第一次点只把文案改成「确认回滚到 x.y.z」，再点一次才执行；执行走 `rollback` → 和「更新到某版本」同一条重启路径（`npm install -g @deepseek-ai/dsh@x.y.z` + 重启），因此安全闸、助手、历史、回到原页面全部一致
- 回滚本身也记进历史，`fromVersion` 是回滚前的版本，所以必要时还能再滚回来

### 更新没起来就自动回滚

「装完新版本，新进程却没起来」是最难受的一种失败：服务停着，人还不知道。现在助手会自己退回去：

- 更新时的重启计划里多带一个 `rollback`（旧版本号）；助手装完新版、拉起新进程后，仍然按「端口应答 + 打印 token」判断就绪
- 到 `readyTimeoutMs`（默认 90 秒）还没就绪，助手**只回滚一次**：停掉新起的进程 → `npm install -g @deepseek-ai/dsh@旧版本` → 再拉起 → 重新等就绪
- 进度页多一个阶段「更新没有起来，正在回滚…」；回滚成功照样跳到新 token 的页面，用户不用手动救
- 历史里那条重启会被标记成**已回滚**（`rolledBack`），诊断码是 `update-rolled-back`；回滚本身也失败时是 `rollback-failed`，提示手动装回旧版本
- **只回滚一次，不循环**：旧版本也起不来就停下，把原因写进助手日志，避免在两个版本之间反复安装

### 更新通道与版本锁定

「更新通道」决定检查更新时问 npm 的哪个 dist-tag：`latest`（默认）/ `next` / `rc`。选了哪个，`check-update` 就用哪个标签查，结果照常进 30 秒缓存（缓存 key 带上通道，切通道不会读到旧结果）。

「锁定版本」更硬：填了 `x.y.z` 之后**根本不再问 npm**，直接拿这个版本和当前安装版本比，不同就提示可更新 / 可回滚。适合「这台机器就钉死在某个版本」。格式不对（比如填 `latest`）就地提示「版本号格式不对」，不会写进设置；「清除」把 pin 置空，重新跟随通道。

两项都存在宿主状态目录的 `settings.json`（`{version:1,channel,pin}`），tmp + rename 原子写；文件坏了回落到默认值，不会因为一个坏 JSON 让面板打不开。

### 设置页

宿主 Settings 里会多出一页「服务控制」：顶部一条横栏左边是**点个 Star ⭐ · 遇到问题？提 issue ↗**，右边是一枚胶囊——**平时直接显示本插件当前版本**（如 `v0.15.5`），点它才去 npm 查；查到有新版就地变成 `旧版本 → 新版本` 并高亮。往下是四项偏好设置（登录自启动里还可再选启动时是否打开浏览器）、日志目录、**日志文件查看器**、**每天 / 每周定时重启**与诊断工具（复制诊断信息 / 运行自检 / 导出诊断包），再往下是**更新通道 / 锁定版本 / 回滚**（有可回滚版本时才出现），底部是**运行信息**（当前版本、Node、端口、PID、已运行时长、配置名）与**检查更新**按钮。

| 设置 | 存在哪 | 说明 |
| --- | --- | --- |
| **登录时自动启动** | 宿主 | 勾上后写入当前用户的**一个**启动项，内容就是当前这条启动命令：Windows 为 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\dsh-service-panel.cmd`，macOS 为 `~/Library/LaunchAgents/dev.dsh-service-panel.plist`，Linux 为 `$XDG_CONFIG_HOME/autostart/dsh-service-panel.desktop`（默认 `~/.config/autostart`）。开启后出现的子开关「启动时打开浏览器」决定命令末尾是否带 `--no-open`——关掉它，登录只启动服务、不弹 DSH 页面；关掉自启动即删除该文件 |
| **重启页面倒计时** | 浏览器 | 重启成功后本页保留的秒数（1–30，默认 5），到点卡片转为「服务已重启」 |
| **图标样式** | 浏览器 | 右下角按钮用电源 / 重启 / 停止三种图形之一，只画图标、不带文字 |
| **图标颜色** | 浏览器 | 「跟随主题」用 harness 的强调色；「跟随插件」借用主题插件的主色（已适配 Claude Style 与壁纸引擎），选它时行尾会显示**实际取到的色值**，取不到就写「未检测到」 |
| **日志目录** | 宿主 | 显示宿主写日志的目录（`DSH_HOME` 下的 `logs`，默认 `~/.dsh/logs`），一键用系统文件管理器打开；路径由宿主返回，不由浏览器拼接。Windows 上后台进程打开的窗口默认会躲在浏览器后面，所以宿主会再把那个窗口**提到前台**（见下面的「打开目录」一行） |
| **复制诊断信息 / 运行自检** | 浏览器 | 前者把版本、运行状态、资源占用、定时重启、回滚与偏好整理成一段文本复制到剪贴板，并附一组**可执行建议**（读哪份日志 / 打开日志目录 / 回滚 / 清除锁定）；**不含启动命令行与环境变量**，方便直接贴进 issue。后者在同一行右侧打开自检报告 |
| **本插件版本 / 更新** | npm | 不在下面的行里，而是顶部横栏右侧那枚胶囊：常显当前版本，点击执行 `npm view dsh-service-panel@latest version`，只比对本插件自己的包；有新版变成 `x → y` 并提示装完重启一次 |
| **日志文件** | 宿主 | 打开日志查看器：宿主启动日志与最近的重启日志，正文只读末尾 128 KB；列表由宿主给 id，浏览器传不了路径 |
| **更新通道** | 宿主 | `latest` / `next` / `rc` 三选一，决定检查更新时问哪个 dist-tag；存在状态目录的 `settings.json` |
| **锁定版本** | 宿主 | 填 `x.y.z` 后只认这个版本、不再问 npm；格式不对就地提示，可一键清除 |
| **回滚到 x.y.z** | 宿主 | 只在历史里有「换过版本」的记录时出现；两段式确认，装回旧版并重启 |
| **每天 / 每周定时重启** | 宿主 | 选「每天」或「每周」+ 星期几，填 `HH:MM` 后「应用」；计划存 `schedule.json`，宿主重启后自动重新排程，可一键「清除计划」 |
| **导出诊断包** | 宿主 | 把诊断文本、自检、历史、偏好与最近 4 份日志（token 已打码）打成 ZIP；页面不能下载时告知宿主上的路径 |

运行信息来自宿主的 `status` 接口，与浮层卡片同一份数据；两个「检查更新」都只做一次 `npm view` 查询，不改动任何文件——顶部胶囊那个查**本插件**（`dsh-service-panel`），运行信息里那个查**宿主**（`@deepseek-ai/dsh`）。同一包的并发检查会合并成一次 npm 调用，成功结果在 30 秒内复用（多个标签页或重复点击不会各起一个 npm），失败的检查不缓存、可随时重试。诊断信息与日志目录也来自同一份数据，诊断复制前会重新取一次，避免贴出过期状态。
有新版本时给出「发现新版本 x → y」，并提示到浮层卡片里点「更新并重启」。

- 登录自启动**只碰这一个启动项文件**（`.cmd` / `.plist` / `.desktop`）：不写注册表、不建系统服务、不扫进程；是否打开浏览器也写在这条命令里（`--no-open`），不另存配置。Linux 的 XDG 启动项只在支持该规范的桌面会话（GNOME / KDE / XFCE 等）生效，纯命令行 / 服务器环境不会触发
- 倒计时与图标存在 `localStorage`，只影响当前浏览器，不落宿主
- 写入失败（比如启动文件夹不可写）会在设置页就地说明原因，开关保持原状
- 开关有**三种状态**：还没读到宿主回复时显示「读取中…」，读失败显示「状态未知，点击重试」，绝不把「没读到」画成「已关闭」

### 收起面板

三种方式都能把面板收起来，回到只显示图标的状态：

- 点标题栏右上角的 **—**（减号）
- 点卡片以外的**任意位置**（宿主页面、其它插件的按钮都算）
- 按 **Esc**

卡片内部的点击不会误收起。

### 语言

面板跟随宿主语言，自动在**中文 / 英文**之间切换，不需要额外配置：

- 语言来源优先级：`<html lang>` → `navigator.languages` / `navigator.language` → 兜底英文
- 运行中切换语言会**立即生效**：面板订阅了宿主 locale 运行时，同时监听 `<html lang>` 的变更
- 没有 locale 运行时也不影响使用，退化成读 `<html lang>`

所有危险操作都是行内二次确认，不使用弹窗。

## 实现要点

| 部分 | 文件 | 说明 |
| --- | --- | --- |
| 宿主半 | lib/index.js | Cordis 函数式插件，注册 `/dsh-service-panel` 前缀路由（status / diagnostics / open-logs / check-update / check-plugin-update / check-plugin-compat / restart / stop / cancel-stop / set-autostart / self-check / list-history / list-logs / read-log / get-prefs / set-prefs / schedule-restart / cancel-schedule / get-schedule / set-schedule / export-bundle / rollback），用 `ctx.effect` 随插件卸载注销 |
| 活跃探测 | lib/activity.js | 通过 `ctx.reflect.get` 读 `agents` / `jobs`，两个都没有时返回 `checked: false`，绝不误拦 |
| 历史与诊断 | lib/history.js | `history.json` 的读写、上一条的结算、失败码到诊断的映射；每条记录还带 `fromVersion`，回滚靠它；`queryHistory` 负责分页、按结果 / 动作筛选与统计（「成功」按结算结果算，不按请求是否被接受） |
| 自检 | lib/self-check.js | 九项只读探测：Node 与 `execPath`、助手文件、状态目录（写探针再删）、宿主日志目录、监听端口、两份 JSON、磁盘余量；每项给 `pass` / `warn` / `fail` 加一个错误码 |
| 打开目录 | lib/reveal.js | 用系统文件管理器打开文件夹；Windows 上由一个隐藏的 PowerShell 一起完成「开窗口 + 提前台」：先记下现有资源管理器窗口，再 `explorer.exe` 打开目标，轮询找**新出现**的那个窗口（标题匹配只作兜底，因为资源管理器有时会把标题写成上级目录），`AttachThreadInput` 解除前台锁后 `SetForegroundWindow`（失败才退回合成 ALT），最多等 6 秒——提到前台失败也绝不影响「已经打开」这个结论。脚本在 `Start-Process` 之后立刻打一个 `OPENED` 标记：如果 PowerShell 在 `Add-Type` 编译阶段就被杀掉（首次运行较慢时可能发生），没拿到标记也没有判定时 `reveal` 会退回直接打开目录，绝不谎报成功 |
| 定时重启计划 | lib/schedule.js | `schedule.json` 的 `HH:MM` / 星期几解析与原子读写、下一次触发时间计算；计划落盘，宿主启动时读回重新排程 |
| 诊断包 | lib/bundle.js + lib/zip.js | 组装条目并**先打码再截断**（`?token=` / JSON 凭据 / `Bearer` / 32 位以上十六进制串），日志只取末尾 128 KB；ZIP 用 `node:zlib` 的 `deflateRawSync` 手写，无第三方依赖 |
| 日志读取 | lib/logs.js | 列宿主启动日志与重启日志、按 id 读末尾 128 KB；只认自己给的 id，拒绝路径穿越 |
| 更新偏好 | lib/host-prefs.js | 状态目录 `settings.json` 的通道 / 锁定版本读写：原子写、坏文件回落默认、非法值给明确错误码 |
| 重启助手 | lib/relaunch-helper.mjs | 用 `process.execPath` 直接跑，绝不经过 shell；先开本地进度页，等旧进程的**监听端口关闭**（不是等 pid 消失）→ 需要时 `npm install -g` → 以同一命令行重新 spawn |
| 重启进度页 | lib/progress-page.mjs | 无外部依赖的单页；助手在 `127.0.0.1` 的随机端口提供，新进程打印 token 后由页面自动跳转 |
| 浏览器半 | lib/client.js | 注册到 `shell.overlay`（右下角按钮）与 `settings.section`（设置页），同源 POST，靠浏览器 cookie 鉴权，不碰 token |
| 登录自启动 | lib/autostart.js | 只读写当前用户的一个启动项（Windows `.cmd`、macOS `LaunchAgent`、Linux `.desktop`），内容取自当前进程的真实命令行；启动时是否打开浏览器以 `--no-open` 编码在同一条命令里 |

几个关键设计：

- **退出方式**：宿主没有暴露退出服务，所以沿用本仓库里已知可用的做法（dsh-auto-update）——
  先回 RPC 响应，再 `setTimeout(process.exit, 150)`。
- **重启判定**：Windows 上被终止的进程可能仍在进程表里，pid 存活不能说明服务还在，
  因此助手以「端口不再应答」为唯一判据。
- **不用 `taskkill /T`**：助手自身是旧进程的子进程，树杀会把它一起杀掉，就没人重启了。
- **更新放在退出之后**：Windows 上运行中的进程会锁住文件，npm 必须先等旧进程退出。
- **拒绝比确认更安全**：有任务在跑时不是"再问你一次"，而是**直接拒绝**并给出 `force` 这条明路；
  用户真要打断，得自己多按一次「仍然重启」。
- **定时关闭不硬杀**：等空闲超时就**取消**，不做"到点强行杀进程"这种会丢数据的事。
- **定时重启同样不越过安全闸**：到点发现还有任务在跑就取消并说明原因；要强行到点重启得显式带 `force`。
- **回滚复用重启路径**：只把目标版本换成历史里的 `fromVersion`，安全闸、助手、历史、回到原页面都不需要第二套实现。
- **计划先落盘再排程**：每天 / 每周的重启写进 `schedule.json`，宿主启动时读回来重新武装；到点先排下一次再执行本次，被安全闸挡下也不会丢计划。
- **自动回滚只回滚一次**：新进程在 `readyTimeoutMs` 内没打印 token 才回退，且回滚目标必须来自这次重启计划里的 `fromVersion`——助手从不自己从历史里猜版本，也不在两个版本之间循环安装。
- **日志只认 id 不认路径**：`list-logs` 给出 id，`read-log` 只按 id 取；唯一例外是面板里那次重启的日志路径，且限定在状态目录内的 `restart-*.log`。

重启后进程 token 会变、旧 cookie 失效，所以助手扫描新进程输出里的 `dsh web:` 行并取最后一条带 token 的 URL，
再用系统默认浏览器打开。

助手日志写在同一个状态目录下的 `restart-<时间>.log`，重启失败先看这个文件。

## 安装

本包是标准的 dsh 组合包（bundle）：`package.json` 里的 `dsh.bundle.patch` 指向自带的
`cordis.patch.yml`，安装器会自动把它挂进 profile 的 bundle 列表，**不需要手工改 profile 的 patch**。

```bash
# 从 npm（装最新版）
dsh plugin --profile web add dsh-service-panel

# 从本地目录 / tarball
dsh plugin --profile web add ./dsh-service-panel-<version>.tgz
```

> **如果报 `ERR_PNPM_TARBALL_IO_ERROR: numeric field was not a number`**
>
> 这是国内镜像 `registry.npmmirror.com` 的同步延迟：包刚发布时镜像上只有 npm 自动创建的
> `0.0.0-stage` 占位版本，它的 tarball 是 302 跳转，pnpm 解析不了。三种解法：
>
> 1. 等几分钟再试（镜像通常几分钟内同步完）；
> 2. 显式写版本号（例如 `dsh-service-panel@0.15.5`），pnpm 会直接取该版本的 tarball；
> 3. 临时指定官方源：`dsh plugin --profile web add dsh-service-panel@0.15.5 --registry=https://registry.npmjs.org`。

装完重启一次 harness 即可生效。可以用 `dsh --profile web --dump-config` 确认组合后的配置里
只有一条 `service-panel` 条目。

## 开发与测试

```bash
node tests/run-all.mjs                                  # 离线全套（20 个套件）
node tests/e2e-live.mjs --port 18099 --token <token>    # 对真实宿主做端到端重启验证
```

没有 Mac 也能验证 macOS 分支：`darwin-autostart.mjs` 用 `platform="darwin"` 跑真实的
`~/Library/LaunchAgents` 写 / 读 / 删流程（把 `HOME` / `USERPROFILE` 指向临时目录），
Windows 与 Linux 上都会执行；在真正的 macOS 上，该套件还会额外调用
`plutil -lint` 校验 launchd 将读取的 plist。Linux 与 Windows 上全套 20/20 通过；
`helper-smoke` / `progress-page-unit` 需要允许回环监听的环境，受限沙箱里这两个会失败，其余 18 个仍可跑。

| 套件 | 覆盖 |
| --- | --- |
| `client-smoke.mjs` | 收起/展开渲染、减号图标、点击外部收起、中英双语文案 |
| `ui-behavior.mjs` | Esc / 触摸收起、二次确认与取消、运行时长、**内存 / CPU 两行**、离线态、**安全闸拦截与强行继续**、**延迟与等空闲关闭**、**取消定时关闭**、**失败诊断与连续失败**、**上报当前视图**、**升级前插件不兼容提醒与选择**、按钮配色、**卡片不越界 / 标题栏常驻 / 历史列表内部滚动**、字典键位对齐 |
| `activity-unit.mjs` | 活跃探测：running agent / running·stopping job 计入，completed 与 idle 不计，服务缺失时不拦 |
| `history-unit.mjs` | 历史结算、每个失败码的诊断映射、连续失败计数、白名单投影、条数上限、**日志标签不被当成时间戳**、**进行中的重启/定时关闭不被提前结算**、旧计划清理、**分页 / 按结果与动作筛选 / 统计（接受但失败不算成功）/ 读页不结算**、**超过一天的未结算记录不再等被复用的 pid** |
| `safety-gate.mjs` | 真子进程跑真插件：重启/关闭被拒、`force` 放行、延迟关闭、等空闲关闭、空闲超时**取消**而不硬杀 |
| `helper-smoke.mjs` | 重启 helper 九种场景（正常退出、顽固进程、更新失败、**恢复上次视图**、**相对入口路径**、**篡改的更新目标被跳过**、**更新后没就绪则自动回滚**、**回滚也起不来时停下**、**没有回滚目标时不动**）、**重启进度页与就绪跳转**、**计划文件读后即删**、损坏计划的失败日志 |
| `progress-page-unit.mjs` | 进度页与本地服务：页面 200 / HTML、状态阶段与 readyUrl、日志路径、未知路径 404、关闭后端口释放 |
| `host-smoke.mjs` | HTTP 门禁：方法、body 上限（413 且不销毁连接）、畸形 JSON、401/403、未知端点、宿主与插件两条更新检查的失败路径、**升级前的插件兼容探测**、**status 的资源与日志目录字段**、**诊断信息端点**、**每天 / 每周定时重启的读写与非法输入**、**导出诊断包（ZIP 头、base64 长度、落盘路径）** |
| `browser-unit.mjs` | 浏览器启动命令：Windows 不经过 cmd.exe、URL 中的 `&` 与 token 完整保留；macOS / Linux 分支 |
| `settings-unit.mjs` | 三平台自启动文件的生成与拒绝（`.cmd` / `.plist` / `.desktop`）、`set-autostart` 端点、设置页十项（四项偏好 + 日志目录 + 诊断复制 + 日志文件 + 通道 + 锁定 + 回滚）的读写与失败提示、**通道切换与锁定版本（含非法版本号不发请求）**、**回滚两段式确认**、**日志查看器列表 / 正文 / 返回**、**历史行跨天带日期**、**自检报告（九项 / 汇总 / 重查 / 宿主不支持时的提示）**、**重启历史列表（过滤 / 统计 / 复制 JSON / 空历史）**、**自启动三态（读取中 / 未知可重试 / 已开已关）**、**启动时是否打开浏览器的子开关（命令里 `--no-open` 的增删）**、**图标只画 glyph、主题插件主色接管**、**Star 外链、版本胶囊常显与点它自检**、**打开日志目录**、**诊断信息复制到剪贴板**、**每天 / 每周定时重启（每天·每周切换、星期几、非法时间不发请求、应用与清除）**、**导出诊断包（页面不能下载时给出宿主路径、失败提示）** |
| `darwin-autostart.mjs` | macOS LaunchAgent 全流程：路径、XML 转义、`--no-open` 往返、单一文件、删除；真机上额外跑 `plutil -lint` |
| `plugin-compat-unit.mjs` | 已安装插件 DSH 兼容探测：semver 范围（含 `^` / `~` / `||` / 连字符 / 预发布）、`engines.dsh` 与 `peerDependencies` 优先级、缺失清单跳过、错误路径 |
| `logs-unit.mjs` | 日志列表与读取：两类来源、按 mtime 倒序、id 解析、路径穿越拒绝、128 KB 截断与半行丢弃、缺失文件错误码、**读取期间文件继续增长也不越过上限** |
| `prefs-unit.mjs` | `settings.json`：默认值、坏文件回落、通道校验、pin 校验与清除、原子写与并发写、错误码 |
| `schedule-unit.mjs` | 每天 / 每周计划：`HH:MM` 解析与补零、模式与星期几校验、下一次触发时间（当天 / 次日 / 下周 / 恰好到点）、描述文本、`schedule.json` 原子读写与坏文件回落、清除 |
| `zip-unit.mjs` | 手写 ZIP：CRC32、deflate、UTF-8 名字标志、目录与 EOCD、条目名拒绝（空 / 绝对 / `..` / 目录）、大小上限、能被 `readZipNames` 读回 |
| `bundle-unit.mjs` | 诊断包：四类凭据打码（query token / JSON 字段 / `Bearer` / 长十六进制串）、日志尾部截断丢半行、条目命名去重、清单与字节数自洽、输入校验 |
| `self-check-unit.mjs` | 九项探测逐项：版本过旧 / 无法解析、目录可写（探针清理干净）、日志计数、端口与访问地址、JSON 缺失与损坏、磁盘余量、汇总自洽、不留临时文件 |
| `reveal-unit.mjs` | 打开目录：三平台命令、Windows 激活脚本（反斜杠规范化、单引号双写、新窗口识别、标题兜底、`AttachThreadInput` + ALT 兜底、二十次轮询）、**内嵌 C# 真的编译一遍**（`Add-Type` 用的是旧版编译器，内联 `out` 声明会静默失败）、提前台卡住 / 报错 / 拒绝都不算失败、PowerShell 起不来才退回直接打开、打开失败才报错 |
| `version-unit.mjs` | semver 解析与预发布版本比较 |
| `e2e-live.mjs` | 真实宿主：登录、状态、检查更新、并发重启互斥、真实重启换 PID |

## License

MIT
