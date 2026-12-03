# dsh-service-panel

给 DeepSeek Harness Web 面板加一个服务控制图标：一键**重启**、**关闭**服务，并**检查 / 安装 harness 更新**。

## 界面

右下角、紧挨「检查更新」胶囊的左边，是一个电源图标（悬浮显示状态与提示，不占空间）：

- 鼠标悬停：显示服务状态、端口；有新版本时提示「可更新到 x.y.z」
- 点击：展开面板，显示状态 / 端口 / PID / 已运行时长 / 版本 / 最新版本
- **重启服务**：退出当前进程，由 detached 助手用完全相同的命令行重新拉起 dsh，等服务起来后自动用新的 token URL 打开浏览器
- **关闭服务**：只退出，不重新拉起
- **检查更新**：执行 `npm view @deepseek-ai/dsh@latest version`，与当前安装版本比对
- **更新到 x.y.z**（有更新时出现）：旧进程退出后由助手执行 `npm install -g @deepseek-ai/dsh@x.y.z`，再拉起服务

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
| 宿主半 | lib/index.js | Cordis 函数式插件，注册 `/dsh-service-panel` 前缀路由（status / check-update / restart / stop），用 `ctx.effect` 随插件卸载注销 |
| 重启助手 | lib/relaunch-helper.mjs | 用 `process.execPath` 直接跑，绝不经过 shell；等旧进程的**监听端口关闭**（不是等 pid 消失）→ 需要时 `npm install -g` → 以同一命令行重新 spawn |
| 浏览器半 | lib/client.js | 注册到 `shell.overlay`，同源 POST，靠浏览器 cookie 鉴权，不碰 token |

几个关键设计：

- **退出方式**：宿主没有暴露退出服务，所以沿用本仓库里已知可用的做法（dsh-auto-update）——
  先回 RPC 响应，再 `setTimeout(process.exit, 150)`。
- **重启判定**：Windows 上被终止的进程可能仍在进程表里，pid 存活不能说明服务还在，
  因此助手以「端口不再应答」为唯一判据。
- **不用 `taskkill /T`**：助手自身是旧进程的子进程，树杀会把它一起杀掉，就没人重启了。
- **更新放在退出之后**：Windows 上运行中的进程会锁住文件，npm 必须先等旧进程退出。

重启后进程 token 会变、旧 cookie 失效，所以助手从新进程输出里抓 `dsh web:` 那一行（带 token），
再用系统默认浏览器打开。

助手日志写在 `%LOCALAPPDATA%\dsh-service-panel\restart-<时间>.log`，重启失败先看这个文件。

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
> 2. 显式写版本号（例如 `dsh-service-panel@0.2.0`），pnpm 会直接取该版本的 tarball；
> 3. 临时指定官方源：`dsh plugin --profile web add dsh-service-panel@0.2.0 --registry=https://registry.npmjs.org`。

装完重启一次 harness 即可生效。可以用 `dsh --profile web --dump-config` 确认组合后的配置里
只有一条 `service-panel` 条目。

## 开发与测试

```bash
node tests/run-all.mjs                                  # 离线全套（client / helper / host / ui / version）
node tests/e2e-live.mjs --port 18099 --token <token>    # 对真实宿主做端到端重启验证
```

| 套件 | 覆盖 |
| --- | --- |
| `client-smoke.mjs` | 收起/展开渲染、减号图标、点击外部收起、中英双语文案 |
| `ui-behavior.mjs` | Esc 收起、触摸外部收起、重启/关闭二次确认与取消、运行时长格式、离线态、按钮配色规则、中英字典键位对齐 |
| `helper-smoke.mjs` | 重启 helper 的三种场景（正常退出、顽固进程、更新失败） |
| `host-smoke.mjs` | HTTP 门禁：方法、body 上限、畸形 JSON、401/403、未知端点、更新检查失败路径 |
| `version-unit.mjs` | semver 解析与预发布版本比较 |
| `e2e-live.mjs` | 真实宿主：登录、状态、检查更新、并发重启互斥、真实重启换 PID |

## License

MIT
