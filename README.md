# Kabu Menu (`kindergarten-menu`) — 宝宝幼儿园每周食谱 H5 / PWA

面向家长与祖辈的开源移动端 H5/PWA 应用：将幼儿园老师每周发在微信群里的密密麻麻食谱图片，通过多模态大模型自动解析为清晰、大字号、支持 `16:00` 智能切日、忌口雷达与每日 `18:00` 微信 / iPhone 推送的结构化食谱应用。

## 核心特性

- **智能 `16:00` 切日（严格锚定 `Asia/Shanghai`）**：
  - 周一至周四 `16:00` 前默认展示**今日**食谱并标出当前/下一餐；
  - `16:00` 放学后自动切到**明日**食谱，并提供一键**“看今天在园吃了啥”**切换按钮，方便晚上在家做饭避重；
  - 周五 `16:00` 后及周末自动预览**下周一**；遇法定节假日或下周未上传时，沿数据驱动回退链优雅降级，绝不白屏。
- **忌口雷达（`DislikeRadar`）**：自动扫描每道菜的菜名与过敏替代菜（刻意忽略园方健康标注，如“抗流感”），命中关键词（默认 `菠萝` / `凤梨`，可在 `/admin` 随时增删）时在页面与推送标题中高亮提醒。
- **长辈友好阅读体验**：暖纸质感高对比度大字号、不禁用系统缩放、用显式文字徽章区分`过敏替代`与`园方标注`、支持查看可双指缩放的老师原图。
- **零摩擦家庭访问门禁（可选 `FamilyPass`）**：配置 `FAMILY_PASSCODE` 后，家人只需在微信群里点一次 `https://your-domain/?k=<口令>` 链接，服务端即签发 365 天 `HttpOnly` Cookie 并 302 剥离 URL 参数——彻底拦住爬虫与陌生人，老人全程无需输密码。
- **多模态 AI 视觉解析与草稿审校（`/admin`）**：
  - 客户端自动修正手机照片 EXIF 方向并无损缩放（`<= 2048px`）；
  - 服务端通过 Vercel AI SDK 调用 `deepseek-flash`（主）与 `kimi-k3`（备），严格 `json_object` + Zod 校验重试，支持 1–7 天弹性周（节假日短周 / 调休 6 天周），绝不脑补截断文字（自动标记 `truncated`）；
  - 解析结果持久化为 `MenuDraft`（7 天 TTL），支持草稿审校、覆盖自动留存 `MenuRevision` 历史与一键回滚。
- **双通道 `18:00` 晚间推送（`Bark` + `WxPusher`）**：
  - iPhone 锁屏推送（`Bark`）+ 微信卡片推送（`WxPusher` 主题订阅，无需个人注册微信公众号）；
  - 自动跳过节假日/周末无明日食谱的日期，数据库 `PushDeliveryLog` 去重防重启重发；
  - 可选周日 `20:00` 仅推给管理员 `Bark` 的“下周食谱尚未上传”提醒。
- **单进程极轻部署**：Node.js 22 原生 `node:sqlite`（WAL 模式 + 零依赖 `VACUUM INTO` 在线热备份），生产内存仅约 `40MB`。

---

## 架构总览

```text
┌──────────────────────────────────────────────────────────────────────┐
│                       Nginx (TLS 1.2/1.3 + HTTP/2)                   │
│       limit_req (login/public) · client_max_body_size 12m · HSTS     │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ 127.0.0.1:3000
┌──────────────────────────────────▼───────────────────────────────────┐
│                 @kabu-menu/server (Hono + Node.js 22)                │
│  ├─ Static SPA (/apps/web/dist, AdminPage React.lazy code-split)     │
│  ├─ Public API (/api/public/*, FamilyPass ?k= gate, sandbox images)  │
│  ├─ Admin API (/api/admin/*, HMAC cookie, CSRF, Shortcut token)      │
│  ├─ Vision Parser (Vercel AI SDK: deepseek-flash → kimi-k3 fallback) │
│  ├─ Push Engine (18:00 Bark + WxPusher scheduler, PushDeliveryLog)   │
│  └─ Persistence (node:sqlite WAL + online VACUUM INTO backup CLI)    │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ pure TS domain types & rules
┌──────────────────────────────────▼───────────────────────────────────┐
│               @kabu-menu/shared (Zero-I/O TypeScript)                │
│   Zod Schemas · Asia/Shanghai TargetResolution · DislikeRadar        │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 本地快速启动

环境要求：**Node.js >= 22.12.0**（使用内置 `node:sqlite`）、**pnpm >= 10**。

```bash
git clone https://github.com/<your-org>/kindergarten-menu.git
cd kindergarten-menu

pnpm install
cp .env.example .env
```

开发模式启动（前后端热更新，首次运行会自动注入合成示例食谱）：

```bash
# 终端 1：启动后端 API (http://127.0.0.1:3000)
pnpm dev:server

# 终端 2：启动前端 Vite 开发服务器 (http://127.0.0.1:5173)
pnpm dev:web
```

常用工程命令：

```bash
pnpm check                     # 全仓库 TypeScript 类型检查 + Oxlint + 开源卫生检查
TZ=America/New_York pnpm test  # 固定在非中国时区运行 Vitest，证明 Asia/Shanghai 独立性
pnpm build                     # 生产构建 (shared -> web -> server)
```

验证真实 AI 视觉 Key（不会在 CI 自动运行）：

```bash
pnpm --filter @kabu-menu/server ai:check -- ./fixtures/demo-menu.png
```

---

## 环境变量说明（`.env`）

完整模板见 [`.env.example`](.env.example)。

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | 生产必填 | `development` | 设为 `production` 时强制校验强密码与强密钥 |
| `HOST` / `PORT` | 否 | `127.0.0.1` / `3000` | 监听地址与端口（生产建议保持回环地址由 Nginx 反代） |
| `TRUST_PROXY` | 反代必填 | `false` | 位于 Nginx 后方时设为 `true`，正确解析 `X-Real-IP` |
| `PUBLIC_BASE_URL` | 推送推荐 | — | 推送深链域名，如 `https://kabu-menu.example.com`（无尾斜杠） |
| `ADMIN_PASSWORD` | 生产必填 | — | `/admin` 登录密码（生产环境必须 >= 10 位，改密后旧会话立即失效） |
| `SESSION_SECRET` | 生产必填 | — | HMAC Cookie 签名密钥（生产环境必须 >= 32 位，推荐 `openssl rand -hex 32`） |
| `FAMILY_PASSCODE` | 否 | 空（公开只读） | 启用 `FamilyPass` 零摩擦门禁，家人通过 `/?k=<口令>` 一键授权 365 天 |
| `SHORTCUT_DRAFT_TOKEN` | 否 | 空 | iOS 快捷指令专用 Bearer Token，仅允许上传解析草稿，禁止直接发布 |
| `AI_API_KEY` | AI 解析必填 | — | 主多模态模型 API Key（兼容 `DEEPSEEK_API_KEY`） |
| `AI_BASE_URL` / `AI_MODEL` | 否 | `https://api.deepseek.com/v1` / `deepseek-flash` | 主 OpenAI 兼容视觉模型地址与名称 |
| `AI_FALLBACK_API_KEY` | 否 | — | 备用视觉模型 API Key（兼容 `MOONSHOT_API_KEY`） |
| `AI_FALLBACK_BASE_URL` / `AI_FALLBACK_MODEL` | 否 | `https://api.moonshot.cn/v1` / `kimi-k3` | 备用视觉模型地址与名称 |
| `MAX_DAILY_PARSES` | 否 | `20` | 每日（`Asia/Shanghai`）AI 解析调用次数上限 |
| `BARK_SERVER_URL` | 否 | `https://api.day.app` | Bark 服务器地址（支持自建 Bark） |
| `BARK_DEVICE_KEYS` | 否 | — | 家人 iPhone Bark Key，多个用英文逗号分隔 |
| `BARK_ADMIN_KEYS` | 否 | — | 管理员 iPhone Bark Key（用于周日 `20:00` 漏传提醒） |
| `WXPUSHER_APP_TOKEN` | 否 | — | WxPusher 应用 `AT_xxx` Token |
| `WXPUSHER_TOPIC_IDS` | 否 | — | WxPusher 主题数字 ID，多个用英文逗号分隔 |
| `ICP_NUMBER` / `PSB_NUMBER` / `PSB_CODE` | 否 | 空 | 中国大陆工信部 ICP 与公安联网备案信息（未配置时页脚自动隐藏） |

---

## 推送配置指南

### 1. Bark（iPhone 家长锁屏原生推送）

1. 在 App Store 安装 **Bark**（支持官方服务器 `https://api.day.app` 或自建）。
2. 打开 Bark 复制每台 iPhone 的设备 Key，填入 `.env` 的 `BARK_DEVICE_KEYS=key1,key2`；管理员自己的 Key 另填一份到 `BARK_ADMIN_KEYS`。
3. 登录 `/admin` -> **推送设置** -> 点击**“发送测试推送”**验证锁屏通知与点击跳转。

### 2. WxPusher（爷爷奶奶微信推送，无需注册个人公众号）

1. 打开 [WxPusher 后台](https://wxpusher.zjiecode.com/) 微信扫码登录，新建一个应用获取 `appToken`（形如 `AT_...`）。
2. 在**主题管理**新建一个主题（如“宝宝每日食谱”），记录数字 `topicId`，并将主题二维码发到家庭微信群。
3. 爷爷奶奶在微信里长按识别二维码关注即可，后续每天 `18:00` 自动收到排版清晰的明日食谱卡片（放假前夕自动静默不打扰）。
4. 将 `WXPUSHER_APP_TOKEN` 和 `WXPUSHER_TOPIC_IDS` 填入 `.env`，重启后在 `/admin` 测试推送。

---

## iOS 快捷指令：微信图片两步上传解析

配置 `SHORTCUT_DRAFT_TOKEN` 后，老师在微信群发图时可两步送入草稿箱（仍需你在 `/admin` 核对后再点发布）：

1. 在 iPhone「快捷指令」App 新建指令，开启**“在共享表单中显示”**，输入类型勾选**“图像”**。
2. 添加操作 **「获取 URL 内容」**：
   - **URL**：`https://<你的域名>/api/admin/drafts/parse`
   - **方法**：`POST`
   - **请求头**：`Authorization` = `Bearer <你的 SHORTCUT_DRAFT_TOKEN>`
   - **请求体**：选择 **表单（Form）**，添加文件字段 `image` = `快捷指令输入`
3. 以后在微信里打开老师发的食谱原图 -> 右下角分享 -> 点该快捷指令，几秒后打开 `/admin` 即可直接审校并一键发布。

---

## 微信 / 手机「添加到主屏幕」指南（发给爷爷奶奶）

- **iPhone（Safari）**：在微信里打开食谱链接 -> 点击右上角 `...` -> **在默认浏览器中打开** -> 点击底部中间的**分享按钮** -> **添加到主屏幕** -> 点击**添加**。
- **Android（微信 / 系统浏览器）**：在微信里打开食谱链接 -> 点击右上角 `...` -> **添加到桌面**（或**浮窗**），下次像 App 一样一点即开。

---

## 生产部署与在线热备份

- **腾讯云轻量应用服务器（Ubuntu 24.04 LTS）原生 `systemd` + `Nginx` + `Certbot` 与 Docker + `push-ssh.sh` 离线推送完整教程**：请查看 [`deploy/DEPLOY.md`](deploy/DEPLOY.md)。
- **在线热备份（`VACUUM INTO`）**：运行 `./deploy/scripts/backup.sh` 即可在不停止服务的情况下对 WAL 数据库和 `uploads/` 原图做权限隔离（`umask 077`）备份并自动按保留份数清理旧快照。
- **安全与漏洞披露**：请查看 [`SECURITY.md`](SECURITY.md)。

## License

[MIT](LICENSE)
