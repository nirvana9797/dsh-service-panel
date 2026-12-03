# 发布手册（dsh-service-panel）

包名 `dsh-service-panel`，仓库 https://github.com/nirvana9797/dsh-service-panel 。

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

1. 打开 https://www.npmjs.com/settings/~/tokens → Generate New Token → **Automation**（或 Granular Access Token，权限 Read and write，包范围选 `dsh-service-panel`）→ 复制 `npm_...`
2. 执行：

```bash
cd "C:/Users/zhifei/Desktop/DeepSeek Harness/dsh-service-control"
NPM_TOKEN=npm_xxxxxxxx ./scripts/publish.sh
```

脚本会临时用 `--registry https://registry.npmjs.org` 与 token 发布，不写入全局 .npmrc
（本机默认 registry 是 npmmirror 镜像，不能用于发布）。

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
