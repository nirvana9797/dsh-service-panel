# dsh-service-panel

给 DeepSeek Harness Web 面板加一个服务控制图标：一键**重启**、**关闭**服务，并**检查 / 安装 harness 更新**。重启时会先打开一个本地进度页，DSH 就绪后自动跳转，不再盯着失效页面。
支持 **Windows、macOS、Linux**：登录自启动分别写入 Startup 快捷方式、LaunchAgent 与 XDG 自启动项。
设置页顶部带一条 **点个 Star ⭐ · 提 issue ↗** 的外链，右侧是一枚常显当前版本、点一下就检查本插件更新的胶囊。
设置页还提供**一键复制诊断信息**：把版本、运行状态、资源占用和最近的重启记录整理成一段文本，方便贴到 issue 里。
需要看原始日志时，设置页能直接**打开日志目录**；面板上的「上次重启」会写明**结果、用时和触发方式**。
配了登录自启动后，还能单独决定登录时**是否自动打开 DSH 浏览器页面**。

默认带**安全闸**：有会话或后台任务在跑时，重启与关闭会被**直接拒绝**（不是弹窗让你自己判断），
关闭还支持**延迟**与**等空闲**，每次重启都会记进历史，失败时直接告诉你原因。

## 界面

右下角、紧挨「检查更新」胶囊的左边，是一个电源图标（悬浮显示状态与提示，不占空间）：

- 鼠标悬停：显示服务状态、端口；有新版本时提示「可更新到 x.y.z」
- 点击：展开面板，显示状态 / 端口 / PID / 已运行时长 / 内存 / CPU / 版本 / 最新版本 / 上次重启（结果 · 用时 · 触发方式）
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
| 日志缺失 / 半截 | 无法判断 | 重启没留下可用日志 |

连续失败会在面板上带出次数，宿主启动时也会 `logger.warn` 一条，避免"点了没反应"。

### 重启后回到原页面

重启时浏览器半会把当前视图（`pathname` + 去掉 token 的 query + hash）随请求上报，宿主写进重启计划，
助手用**新进程打印的新 token** 拼回同一个视图再打开。token 永远来自新进程，不会沿用旧的。

### 重启进度页

DSH 的插件树加载要几十秒，如果直接等旧标签页失效，用户会盯着一个死页面。助手现在先在本机随机端口起一个很小的进度页并立刻用默认浏览器打开：页面显示「关闭旧服务 / 安装更新 / 启动 DSH」阶段和已用时秒数，每 400ms 向助手取一次状态；新进程打印 token 后页面自动跳到同一个视图；宿主若在 token 行之后又打印其它「dsh web:」日志，也会正确识别 token。进度页只监听 `127.0.0.1`，无外部依赖，重启结束即关闭。

### 最小权限

插件只操作自己：`process.pid`、`process.execPath`、`process.argv`，以及自己状态目录下的计划和日志。
**不扫描进程表、不枚举端口、不碰任何其它进程**；需要停旧进程时，只对计划里记录的那一个 PID 动手——Windows 上调用
`taskkill /PID <pid> /F`（不加 `/T`，因为助手本身是它的子进程），macOS / Linux 上对同一 PID 发 `SIGKILL`。

### 设置页

宿主 Settings 里会多出一页「服务控制」：顶部一条横栏左边是**点个 Star ⭐ · 遇到问题？提 issue ↗**，右边是一枚胶囊——**平时直接显示本插件当前版本**（如 `v0.11.0`），点它才去 npm 查；查到有新版就地变成 `v0.11.0 → v0.12.0` 并高亮。往下是四项偏好设置（登录自启动里还可再选启动时是否打开浏览器）、一个日志目录入口和一项诊断工具，底部是**运行信息**（当前版本、Node、端口、PID、已运行时长、配置名）与**检查更新**按钮。

| 设置 | 存在哪 | 说明 |
| --- | --- | --- |
| **登录时自动启动** | 宿主 | 勾上后写入当前用户的**一个**启动项，内容就是当前这条启动命令：Windows 为 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\dsh-service-panel.cmd`，macOS 为 `~/Library/LaunchAgents/dev.dsh-service-panel.plist`，Linux 为 `$XDG_CONFIG_HOME/autostart/dsh-service-panel.desktop`（默认 `~/.config/autostart`）。开启后出现的子开关「启动时打开浏览器」决定命令末尾是否带 `--no-open`——关掉它，登录只启动服务、不弹 DSH 页面；关掉自启动即删除该文件 |
| **重启页面倒计时** | 浏览器 | 重启成功后本页保留的秒数（1–30，默认 5），到点卡片转为「服务已重启」 |
| **图标样式** | 浏览器 | 右下角按钮用电源 / 重启 / 停止三种图形之一，只画图标、不带文字 |
| **图标颜色** | 浏览器 | 「跟随主题」用 harness 的强调色；「跟随插件」借用主题插件的主色（已适配 Claude Style 与壁纸引擎），选它时行尾会显示**实际取到的色值**，取不到就写「未检测到」 |
| **日志目录** | 宿主 | 显示宿主写日志的目录（`DSH_HOME` 下的 `logs`，默认 `~/.dsh/logs`），一键用系统文件管理器打开；路径由宿主返回，不由浏览器拼接 |
| **复制诊断信息** | 浏览器 | 把版本、运行状态、资源占用和最近的重启记录整理成一段文本复制到剪贴板；**不含启动命令行与环境变量**，方便直接贴进 issue |
| **本插件版本 / 更新** | npm | 不在下面的行里，而是顶部横栏右侧那枚胶囊：常显当前版本，点击执行 `npm view dsh-service-panel@latest version`，只比对本插件自己的包；有新版变成 `x → y` 并提示装完重启一次 |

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
| 宿主半 | lib/index.js | Cordis 函数式插件，注册 `/dsh-service-panel` 前缀路由（status / check-update / check-plugin-update / check-plugin-compat / restart / stop / cancel-stop），用 `ctx.effect` 随插件卸载注销 |
| 活跃探测 | lib/activity.js | 通过 `ctx.reflect.get` 读 `agents` / `jobs`，两个都没有时返回 `checked: false`，绝不误拦 |
| 历史与诊断 | lib/history.js | `history.json` 的读写、上一条的结算、失败码到诊断的映射 |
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
> 2. 显式写版本号（例如 `dsh-service-panel@0.12.0`），pnpm 会直接取该版本的 tarball；
> 3. 临时指定官方源：`dsh plugin --profile web add dsh-service-panel@0.12.0 --registry=https://registry.npmjs.org`。

装完重启一次 harness 即可生效。可以用 `dsh --profile web --dump-config` 确认组合后的配置里
只有一条 `service-panel` 条目。

## 开发与测试

```bash
node tests/run-all.mjs                                  # 离线全套（13 个套件）
node tests/e2e-live.mjs --port 18099 --token <token>    # 对真实宿主做端到端重启验证
```

没有 Mac 也能验证 macOS 分支：`darwin-autostart.mjs` 用 `platform="darwin"` 跑真实的
`~/Library/LaunchAgents` 写 / 读 / 删流程（把 `HOME` / `USERPROFILE` 指向临时目录），
Windows 与 Linux 上都会执行；在真正的 macOS 上，该套件还会额外调用
`plutil -lint` 校验 launchd 将读取的 plist。Linux 上全套 13/13 通过；Windows 上除
`helper-smoke` / `progress-page-unit` 需要允许回环监听的环境外，其余 10 个通过。

| 套件 | 覆盖 |
| --- | --- |
| `client-smoke.mjs` | 收起/展开渲染、减号图标、点击外部收起、中英双语文案 |
| `ui-behavior.mjs` | Esc / 触摸收起、二次确认与取消、运行时长、**内存 / CPU 两行**、离线态、**安全闸拦截与强行继续**、**延迟与等空闲关闭**、**取消定时关闭**、**失败诊断与连续失败**、**上报当前视图**、**升级前插件不兼容提醒与选择**、按钮配色、字典键位对齐 |
| `activity-unit.mjs` | 活跃探测：running agent / running·stopping job 计入，completed 与 idle 不计，服务缺失时不拦 |
| `history-unit.mjs` | 历史结算、每个失败码的诊断映射、连续失败计数、白名单投影、条数上限、**日志标签不被当成时间戳**、**进行中的重启/定时关闭不被提前结算**、旧计划清理 |
| `safety-gate.mjs` | 真子进程跑真插件：重启/关闭被拒、`force` 放行、延迟关闭、等空闲关闭、空闲超时**取消**而不硬杀 |
| `helper-smoke.mjs` | 重启 helper 六种场景（正常退出、顽固进程、更新失败、**恢复上次视图**、**相对入口路径**、**篡改的更新目标被跳过**）、**重启进度页与就绪跳转**、**计划文件读后即删**、损坏计划的失败日志 |
| `progress-page-unit.mjs` | 进度页与本地服务：页面 200 / HTML、状态阶段与 readyUrl、日志路径、未知路径 404、关闭后端口释放 |
| `host-smoke.mjs` | HTTP 门禁：方法、body 上限（413 且不销毁连接）、畸形 JSON、401/403、未知端点、宿主与插件两条更新检查的失败路径、**升级前的插件兼容探测**、**status 的资源与日志目录字段**、**诊断信息端点** |
| `browser-unit.mjs` | 浏览器启动命令：Windows 不经过 cmd.exe、URL 中的 `&` 与 token 完整保留；macOS / Linux 分支 |
| `settings-unit.mjs` | 三平台自启动文件的生成与拒绝（`.cmd` / `.plist` / `.desktop`）、`set-autostart` 端点、设置页六项（四项偏好 + 日志目录 + 诊断复制）的读写与失败提示、**自启动三态（读取中 / 未知可重试 / 已开已关）**、**启动时是否打开浏览器的子开关（命令里 `--no-open` 的增删）**、**图标只画 glyph、主题插件主色接管**、**Star 外链、版本胶囊常显与点它自检**、**打开日志目录**、**诊断信息复制到剪贴板** |
| `darwin-autostart.mjs` | macOS LaunchAgent 全流程：路径、XML 转义、`--no-open` 往返、单一文件、删除；真机上额外跑 `plutil -lint` |
| `plugin-compat-unit.mjs` | 已安装插件 DSH 兼容探测：semver 范围（含 `^` / `~` / `||` / 连字符 / 预发布）、`engines.dsh` 与 `peerDependencies` 优先级、缺失清单跳过、错误路径 |
| `version-unit.mjs` | semver 解析与预发布版本比较 |
| `e2e-live.mjs` | 真实宿主：登录、状态、检查更新、并发重启互斥、真实重启换 PID |

## License

MIT
