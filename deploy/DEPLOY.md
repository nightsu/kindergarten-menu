# 腾讯云轻量应用服务器部署指南（Ubuntu 24.04 LTS）

本指南面向中国大陆腾讯云轻量应用服务器（Ubuntu 24.04 LTS，如 `kabu-menu.ethan-snacks.top`），提供两种部署模式：

- **模式 A（推荐）：原生 `systemd` + `Nginx` + `Certbot`** — 运行内存仅约 `40MB`，与同机运行的其它 Node 服务（如 `kabu-forest-picnic`）完美共存。
- **模式 B：Docker Compose + `push-ssh.sh` 免镜像源离线推送** — 适合习惯容器化部署、且不依赖国内服务器直连 Docker Hub / GHCR 的用户。

> **关于工信部 ICP 备案与 IP 绑定提醒**
> - 中国大陆境内服务器绑定新子域名（如 `kabu-menu.<your-domain>`）前，主域名必须已完成同云厂商（腾讯云）ICP 备案，且该轻量服务器公网 IP 属于已备案接入实例。
> - 如需在页面底部展示工信部 ICP 备案号与公安联网备案号，请在服务器本地 `.env` 中填写 `ICP_NUMBER`、`PSB_NUMBER`、`PSB_CODE`（**切勿提交到 Git 仓库**）。未配置时页脚自动隐藏。

---

## 1. 准备工作（腾讯云控制台）

1. **添加 DNS `A` 记录**：在腾讯云 DNS 控制台为主域名添加子域名解析：
   - 主机记录：`kabu-menu`
   - 记录类型：`A`
   - 记录值：`<YOUR_SERVER_PUBLIC_IP>`
2. **安全组 / 防火墙放行**：确认开放 `22`（SSH）、`80`（HTTP）、`443`（HTTPS）。`3000` 端口仅监听 `127.0.0.1`，**无需对外开放**。

---

## 2. 模式 A：原生 `systemd` + `Nginx` + `Certbot`（推荐）

### 2.1 安装 Node.js 24 与 pnpm 11

```bash
sudo apt update && sudo apt install -y curl git nginx certbot python3-certbot-nginx

# 确认 Node.js 版本 >= 24.0.0（原生内置 node:sqlite）
node -v
# 若未安装 Node.js 24：
# curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
# sudo apt install -y nodejs

# 启用 pnpm
sudo corepack enable
corepack prepare pnpm@11 --activate
```

### 2.2 拉取代码并构建

> **低内存服务器提示（1GB / 2GB 内存）**：若在服务器上直接构建前端，建议先配置 2GB Swap 或使用 `NODE_OPTIONS=--max-old-space-size=1024 pnpm build`；也可以在本地打包后同步 `dist/`，或改用模式 B 的 `push-ssh.sh`。

```bash
sudo mkdir -p /opt/kabu-menu /opt/backups/kabu-menu
sudo chown -R "$USER":"$USER" /opt/kabu-menu

git clone https://github.com/nightsu/kindergarten-menu.git /opt/kabu-menu
cd /opt/kabu-menu

pnpm install --frozen-lockfile
pnpm build
```

### 2.3 配置 `.env` 与目录权限

```bash
mkdir -p /opt/kabu-menu/data/uploads /opt/kabu-menu/data/drafts
cp /opt/kabu-menu/.env.example /opt/kabu-menu/.env
nano /opt/kabu-menu/.env
```

必填项检查清单：

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=true
PUBLIC_BASE_URL=https://kabu-menu.ethan-snacks.top

# 生产环境强制要求：ADMIN_PASSWORD >= 10 位，SESSION_SECRET >= 32 位
ADMIN_PASSWORD=<请生成强密码>
SESSION_SECRET=<请运行 openssl rand -hex 32 生成>

# 可选：家庭零摩擦访问口令（配置后通过 https://kabu-menu.ethan-snacks.top/?k=<口令> 分享给家人）
FAMILY_PASSCODE=

# 可选：iOS 快捷指令专用草稿令牌（仅允许上传解析，不可直接发布）
SHORTCUT_DRAFT_TOKEN=

# AI 视觉解析（DeepSeek 主 + Kimi 备）
AI_API_KEY=<你的 DeepSeek API Key>
AI_BASE_URL=https://api.deepseek.com/v1
AI_MODEL=deepseek-flash
AI_FALLBACK_API_KEY=<可选：Kimi API Key>
AI_FALLBACK_BASE_URL=https://api.moonshot.cn/v1
AI_FALLBACK_MODEL=kimi-k3

# 每日 18:00 推送（Bark + WxPusher）
BARK_SERVER_URL=https://api.day.app
BARK_DEVICE_KEYS=<家人 iPhone Bark Key，逗号分隔>
BARK_ADMIN_KEYS=<管理员 iPhone Bark Key>
WXPUSHER_APP_TOKEN=<WxPusher AppToken>
WXPUSHER_TOPIC_IDS=<WxPusher 主题 ID，逗号分隔>

# 可选：工信部 ICP 与公安联网备案号（仅保存在服务器本地 .env，勿入库）
ICP_NUMBER=
PSB_NUMBER=
PSB_CODE=
```

设置最小权限（服务以 `www-data` 运行）：

```bash
sudo chown -R www-data:www-data /opt/kabu-menu/data /opt/backups/kabu-menu
sudo chmod 700 /opt/kabu-menu/data /opt/backups/kabu-menu
sudo chown root:www-data /opt/kabu-menu/.env
sudo chmod 640 /opt/kabu-menu/.env
```

### 2.4 启动 `systemd` 服务并验证健康检查

```bash
sudo cp /opt/kabu-menu/deploy/systemd/kabu-menu.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kabu-menu
sudo systemctl status kabu-menu

# 验证 SQLite 读写健康探针（返回 {"status":"ok","db":"ok"}）
curl -s http://127.0.0.1:3000/api/health
```

### 2.5 配置 Nginx 与 Certbot 免费 HTTPS

1. 先申请 Let's Encrypt 证书：

```bash
sudo certbot certonly --nginx -d kabu-menu.ethan-snacks.top
```

2. 安装站点配置并重载 Nginx：

```bash
sudo cp /opt/kabu-menu/deploy/nginx/kabu-menu.ethan-snacks.top.conf \
  /etc/nginx/sites-available/kabu-menu.ethan-snacks.top
sudo ln -sf /etc/nginx/sites-available/kabu-menu.ethan-snacks.top \
  /etc/nginx/sites-enabled/kabu-menu.ethan-snacks.top
sudo nginx -t && sudo systemctl reload nginx
```

> **为什么 `/` 也反代给 `127.0.0.1:3000`？**
> 当启用 `FAMILY_PASSCODE` 时，家人点击 `https://kabu-menu.ethan-snacks.top/?k=<口令>` 需要经过 Hono 中间件完成常数时间校验、下发 365 天 `HttpOnly` Cookie 并 302 剥离 `?k=` 参数。将 `/` 反代至本机回环 Hono 既极快，又能保证 `?k=` 口令换票与静态资源在原生模式和 Docker 模式下行为完全一致。

---

## 3. 模式 B：Docker Compose + `push-ssh.sh` 免镜像源部署

如果服务器位于中国大陆、无法稳定拉取 Docker Hub / GHCR 镜像，可在本地电脑构建 `linux/amd64` 镜像并通过 SSH 管道直接流式推送到服务器：

1. 在服务器上准备目录与 `.env`（**注意非 root 容器用户 `node` 的 UID/GID 为 `1000:1000`**）：

```bash
sudo mkdir -p /opt/kabu-menu/data /opt/backups/kabu-menu
sudo chown -R 1000:1000 /opt/kabu-menu/data
sudo chmod 700 /opt/kabu-menu/data /opt/backups/kabu-menu
```

2. 在本地开发机执行一键离线推送脚本：

```bash
./deploy/scripts/push-ssh.sh ubuntu@<YOUR_SERVER_PUBLIC_IP> /opt/kabu-menu
```

3. Nginx 与 Certbot 配置与模式 A 第 2.5 节完全一致（同样反代至 `http://127.0.0.1:3000`）。

---

## 4. 在线热备份（`VACUUM INTO`）与定时任务

`deploy/scripts/backup.sh` 基于 Node.js 原生 `node:sqlite` 的 `VACUUM INTO` 实现零依赖在线热备份（无需停服，兼容 WAL 模式），同时以 `umask 077`（目录 `0700`、文件 `0600`）备份 `uploads/` 原图并自动保留最近 8 份快照。

> 备份目录**必须**位于 `data/` 目录之外（如 `/opt/backups/kabu-menu`），程序会主动拒绝写入 `data/` 内部。

手动执行一次备份验证：

```bash
# 原生 systemd 模式
sudo -u www-data /opt/kabu-menu/deploy/scripts/backup.sh

# Docker 模式
DOCKER_CONTAINER=kabu-menu /opt/kabu-menu/deploy/scripts/backup.sh
```

配置每周日凌晨 `03:30` 自动备份（`sudo crontab -u www-data -e`）：

```cron
30 3 * * 0 /opt/kabu-menu/deploy/scripts/backup.sh >> /opt/backups/kabu-menu/backup.log 2>&1
```

---

## 5. 日常更新与 GitHub Actions 自动同步部署

### 5.1 开启 `git push` 自动部署（推荐）

仓库内置的 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) 已集成 `deploy` 任务：每次推送到 `main` 分支并通过类型检查与全部测试后，若检测到配置了 `DEPLOY_HOST` 与 `DEPLOY_SSH_KEY` Secret，会自动通过 SSH 登录腾讯云轻量服务器拉取最新代码、构建并重启服务，最后校验 `/api/health`。

一次性配置步骤：

1. **在服务器上允许部署用户免密重启 `kabu-menu` 服务**：
   ```bash
   echo "$USER ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart kabu-menu, /usr/bin/journalctl -u kabu-menu *" | sudo tee /etc/sudoers.d/kabu-menu-deploy
   sudo chmod 440 /etc/sudoers.d/kabu-menu-deploy
   ```
2. **在本机生成一把专用部署密钥并写入 GitHub Secrets**：
   ```bash
   ssh-keygen -t ed25519 -N "" -C "github-actions-kabu-menu" -f ~/.ssh/kabu_menu_deploy
   # 将 ~/.ssh/kabu_menu_deploy.pub 的一行内容追加到服务器的 ~/.ssh/authorized_keys
   gh secret set DEPLOY_HOST --repo <your-org>/kindergarten-menu --body "<YOUR_SERVER_PUBLIC_IP>"
   gh secret set DEPLOY_USER --repo <your-org>/kindergarten-menu --body "ubuntu"
   gh secret set DEPLOY_SSH_KEY --repo <your-org>/kindergarten-menu < ~/.ssh/kabu_menu_deploy
   ```

### 5.2 手动更新命令

```bash
# 模式 A（原生 systemd）
cd /opt/kabu-menu
git pull
pnpm install --frozen-lockfile && NODE_OPTIONS=--max-old-space-size=1024 pnpm build
sudo systemctl restart kabu-menu
curl -s http://127.0.0.1:3000/api/health
```
