# 本地保存与可选 Google 登录

本次免费部署采用 **Render 免费 Node 服务 + 玩家浏览器本地保存**。服务器设置 `LIFE_LOCAL_ONLY=1`；不使用 Supabase、其他数据库或付费持久盘。默认不配置 Google 登录，打开网址后直接进入小屋。

## 玩家的记录保存在哪里

愿景、手记、房间、图片、零钱、草稿和偏好保存在当前浏览器的 IndexedDB 中。刷新网页或重新打开同一浏览器会读取原有记录，不向账户数据接口上传快照，界面显示“仅保存在当前浏览器”。不同设备、浏览器、浏览器配置文件和网站来源各自保存独立记录；同一浏览器的免登录玩家共用这份本地记录。

浏览器数据不等于云端备份。换设备、清除网站数据、使用无痕窗口或浏览器回收存储后，记录不会自动恢复。玩家可在“设置 → 备份与恢复”下载完整 ZIP，在另一台设备选择“恢复备份”，检查内容后确认替换。备份包含章节、正式记录、房间、图片、零钱和未提交草稿。设置首页也提供“下载本机备份”。

网站来源变化时，本地记录也不会自动迁移。例如本机 `http://127.0.0.1:4183` 与正式 HTTPS 网址的存储不同；迁移请使用 ZIP 备份。旧 Google 账户在当前浏览器中的独立记录不会自动覆盖免登录记录。

AI 功能仍由服务器调用 OpenAI：点击分析或生成时，必要的输入会发给服务器和模型服务，API 密钥只保存在服务端。临时 AI 任务状态不构成玩家云存档；服务重启后未取回的结果可能无法恢复，客户端不会自动重新生成付费请求。托管免费与 AI 免费是两回事，OpenAI API 调用单独计费。

## 免费 Render 部署

本地执行 `node scripts/prepare-account-release.mjs` 生成 `deployment/account-release.tar.gz` 和逐文件 SHA-256 清单。包只含部署源码与公开素材，排除本机环境文件、账户记录、生成元数据与测试截图。私有仓库的 `account-login-20261011` 分支将源码包放在**仓库根目录**；旧 `render-playtest/` 是邀请码试玩版本，不能代替当前根应用。

Render 选择免费原生 Node 服务和该发布分支，使用以下命令：

```sh
# Build command（源码包位于远程仓库根目录）
mkdir -p account-app && tar -xzf account-release.tar.gz -C account-app && cd account-app && corepack pnpm install --frozen-lockfile --prod=false && corepack pnpm run build

# Start command
cd account-app && node server-dist/index.mjs
```

环境变量：

- `NODE_VERSION=24`
- `NODE_ENV=production`
- `HOST=0.0.0.0`
- `RUN_STATIC=1`
- `LIFE_LOCAL_ONLY=1`
- `LIFE_REQUIRE_GOOGLE_AUTH=0`
- 按需填写 `OPENAI_API_KEY` 及模型环境变量，绝不使用 `VITE_` 前缀。

默认免登录部署不填写 `GOOGLE_CLIENT_ID` 或 `GOOGLE_CLIENT_SECRET`，不填写数据库连接，不挂载持久盘。`PORT` 和默认公开来源由 Render 提供。自定义域名时显式设置 `LIFE_PUBLIC_URL` 为 HTTPS 来源，不带路径、查询或片段。健康检查路径为 `/api/health`。

截至 2026-10-11，Render 免费 Web 服务闲置 15 分钟后休眠，首次唤醒可能需要约一分钟；工作区共享每月 750 小时的免费计算时长。本应用账户请求与 AI 提交、查询和确认的等待上限为 90 秒，AI 结果轮询窗口为 240 秒；超时不会自动重发写入或新建 AI 请求。具体额度与规则以 [Render 免费服务说明](https://render.com/docs/free)为准。

此文档记录部署配置，不代表已完成线上部署或实测。此前真实 AI 验证只覆盖 Luna 文本愿景整理和每日行动判断，图片生成未在本次部署中实测。上线后的实际网址和验证结果应另行记录，不能用本地测试代替线上验证。

## 当前本机预览

本机现有 Google 客户端登记的来源是 `http://127.0.0.1:4183`。保留 `.env.local` 与旧账户目录；不要为本次免费部署删除本机记录。可在两个终端运行：

```sh
# 网页
LIFE_API_PORT=4184 pnpm exec vite --host 127.0.0.1 --port 4183 --strictPort

# API：本地保存模式；现有 .env.local 中若有 Google 配置，登录仍可使用
PORT=4184 LIFE_PUBLIC_URL=http://127.0.0.1:4183 LIFE_LOCAL_ONLY=1 pnpm exec tsx watch server/index.ts
```

本机使用构建版时，先执行 `pnpm build`，再使用 `PORT=4183 LIFE_LOCAL_ONLY=1 pnpm start`。默认 `pnpm dev` 和未指定 `PORT` 的 `pnpm start` 使用 4173；`LIFE_PUBLIC_URL` 决定来源与回调，不改变监听端口。

## 可选 Google 登录

浏览器本地保存模式也支持 Google 登录，但登录只区分当前浏览器内不同 Google 账户的记录，**不启用跨设备同步**。服务器登录会话是临时的，服务重启后可能需要重新登录；同一 Google 账户再次登录时，仍读取该浏览器中原有的独立记录。设置页提供导入以前访客记录的入口，导入前应下载当前备份。

如之后选择启用 Google 登录：

1. 在 [Google Auth Platform](https://console.cloud.google.com/auth/clients) 创建或选择 Web application 客户端。
2. 使用实际部署来源登记回调：网站来源后加 `/api/account/google/callback`。本机现有回调为 `http://127.0.0.1:4183/api/account/google/callback`；不得把本机回调当作线上回调。
3. 在服务端填写 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`，需要强制验证配置时设置 `LIFE_REQUIRE_GOOGLE_AUTH=1`；保留 `LIFE_LOCAL_ONLY=1`。
4. 核对 OAuth 受众和发布状态，按实际限制配置测试用户或完成适用的发布设置，并用朋友账户验证线上登录。

只请求 `openid email profile`，不读取 Gmail 邮件，也不把记录保存到 Google Drive。客户端密钥不能写入浏览器代码或 Git。登录使用一次性 state、PKCE 和服务端身份校验；HTTPS 会话 Cookie 启用 HttpOnly、SameSite=Lax 和 Secure。配置登录后，AI 接口继续要求账户会话及写请求的 CSRF 验证。

## 接口模式与旧本机账户模式

`GET /api/account/session` 返回 `{configured,storage,user,csrfToken?}`。`storage` 为 `local` 时，前端不创建 `AccountSync`，不调用 `/api/account/data` 或 `/api/account/history`；服务器也拒绝这两个存档接口。未配置 Google 时直接打开本地记录；已配置时按登录账户选择浏览器数据库。

未设置 `LIFE_LOCAL_ONLY=1` 的旧本机账户模式仍保留服务器文件存储和账户同步，用于已有本地开发环境。`LIFE_ACCOUNT_DIR` 默认是 `~/.ideal-life/accounts`，`LIFE_OPERATION_DIR` 默认是 `~/.ideal-life/operations`；远程使用该模式必须有真正的持久存储，不能把免费 Render 临时磁盘当云存档。本次免费部署不使用该模式。

验证应覆盖免登录直接进入、本地刷新保留、ZIP 导出与恢复、可选 Google 账户本地隔离、设置页无云同步提示，以及本地模式完全不请求账户快照或历史接口。`node scripts/check-production.mjs` 检查的是生产包行为，不向 Google 或 AI 发真实请求。
