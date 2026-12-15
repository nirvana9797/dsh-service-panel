# 发布手册（dsh-service-panel）

包名 `dsh-service-panel`，仓库 https://github.com/nirvana9797/dsh-service-panel 。

## 发布前检查

1. `package.json` 的 `version` 升到新版本号（新功能升次版本号、修复升修订号），不能与 npm 上已发布的版本重复。
2. `README.md` 与 `README.en.md` 同步：顶部简介、功能说明、设置页表格、测试套件表保持一致。
3. 功能摘要有变化时，同步 `market-entry/nirvana9797__dsh-service-panel.yml`。
4. 运行 `npm test`，全部套件通过。
5. 提交后打与 `package.json` 一致的标签 `vX.Y.Z`，推送 main 和标签，再按下面步骤发布 npm 并创建 GitHub Release。

## 0. 先决条件（一次性）

本机当前状态：`npm whoami` → 未登录；git 无 GitHub 凭据（HTTPS 无 credential helper，SSH 公钥未被 GitHub 接受）；
git 直连 github.com:443 不通，需要走本机代理 `127.0.0.1:7897`。

## 1. 推送 GitHub

### 方式 A：用 GitHub Personal Access Token（推荐，最快）

1. 打开 https://github.com/settings/tokens → Generate new token (classic) → 勾 `repo` → 生成，复制 `ghp_...`
2. 在本仓库目录执行：

```bash
export GITHUB_TOKEN=ghp_xxxxxxxx
export https_proxy=http://127.0.0.1:7897 http_proxy=http://127.0.0.1:7897
git push -u https://nirvana9797:${GITHUB_TOKEN}@github.com/nirvana9797/dsh-service-panel.git main
```

推送成功后 `git remote set-url origin https://github.com/nirvana9797/dsh-service-panel.git` 把带 token 的 URL 换掉（避免 token 留在 .git/config）。

### 方式 B：把 SSH 公钥加到 GitHub

1. 复制本机公钥：`cat ~/.ssh/id_ed25519.pub`
2. 打开 https://github.com/settings/keys → New SSH key → 粘贴 → 保存
3. 执行（走代理的 SSH 不好配，直接改 remote 为 SSH 并配 ProxyCommand）：

```bash
git remote set-url origin git@github.com:nirvana9797/dsh-service-panel.git
git config --local core.sshCommand "ssh -o ProxyCommand='connect -H 127.0.0.1:7897 %h %p'"
git push -u origin main
```

## 2. 发布 npm

> 2025-12 起 npm 已**永久吊销全部 classic token**，网页上只剩 **Granular Access Token**。
> 网上老教程里说的 "Automation 类型" 已经不存在了。

### 方式 A：npm login 会话（最省事，推荐首次发布）

```bash
npm login --registry https://registry.npmjs.org --auth-type web
```

浏览器里完成登录 + 2FA 后，CLI 拿到一个**有效期 2 小时**的会话凭据（不会出现在 token 列表里），
期间可以直接发布：

```bash
cd <本仓库目录>
npm publish --registry https://registry.npmjs.org --access public
```

### 方式 B：Granular Access Token（可复用，给脚本用）

打开 https://www.npmjs.com/settings/~/tokens → Generate New Token → **Granular Access Token**，按下表填：

| 字段 | 填什么 | 为什么 |
| --- | --- | --- |
| Token name | `dsh-publish` | 随便 |
| **Bypass two-factor authentication (2FA)** | **勾上** | 不勾的话发布时要手输 OTP，脚本跑不通 |
| Permissions | **Read and write**（publish and stage） | 只有它能真正发布；"stage only" 只能暂存待人工批准 |
| Select Packages | **All Packages** | **关键**：granular token 只能从"已存在的包"里勾选，新包首次发布时列表里没有它，所以只能选 All Packages |
| Expiration | 按需，如 30 天 | 发完可以吊销 |

然后：

```bash
NPM_TOKEN=npm_xxxxxxxx ./scripts/publish.sh
```

脚本会临时用 `--registry https://registry.npmjs.org` 与 token 发布，不写入全局 .npmrc
（本机默认 registry 是 npmmirror 镜像，不能用于发布）。

> 也可以用 CLI 建 token（`npm token create --packages-all --packages-and-scopes-permission read-write --bypass-2fa --name dsh-publish`），
> 但同样要先 `npm login`。

### 注意：2027-01 起 bypass-2FA token 将不能再直接发布

npm 已公告（2026-07-31）：带 bypass-2FA 的 granular token 之后只能读取私有包和**暂存**发布，
真正上架需要维护者用 2FA 批准。长期方案是 trusted publishing（OIDC）或 staged publishing。
当前（2026-12）直接发布仍然可用。

## 3. 提交市场条目

市场目录来自仓库 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/<owner>__<repo>.yml`，
一个插件一个文件。本仓库已经准备好条目：`market-entry/nirvana9797__dsh-service-panel.yml`

投稿步骤（二选一）：

- **网页版（不用配 git 凭据）**：打开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/new/main/data/plugins
  ，文件名填 `nirvana9797__dsh-service-panel.yml`，内容粘贴上面的 yml，提交并开 PR。
- **命令行**：fork 仓库 → 把 yml 放到 `data/plugins/` → 提交 PR。

CI 会自动校验文件名 slug、url 形状、category 取值、description.en 是否为单行。
分类 `ui` 是合法取值之一。合并后 README 由脚本重新生成，不需要手工改。

## 4. 发布后自检

```bash
# npm 上能查到
curl -s https://registry.npmjs.org/dsh-service-panel | head -c 200

# 市场索引里出现（合并后可能需要几分钟）
curl -s https://awesome-dsh-plugin.com/plugins.json | grep -o 'dsh-service-panel' | head -3
```

安装方式（用户侧）：

```bash
dsh plugin --profile web add dsh-service-panel
```
