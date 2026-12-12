# 理想生活 · 朋友试玩版

> 本项目的自有源代码采用 [MIT 许可证](./LICENSE)，允许修改、分发和商用，请保留版权声明和许可文本。照片、插画、游戏美术、音视频、设计文档、PDF 和试玩数据不在本许可范围内。运行试玩服务需自行配置凭据。第三方代码和素材沿用各自的许可，另有声明的内容以原声明为准。

这是面向 Render 的独立部署副本。原项目和已有 Sites 试玩版不受影响。

朋友打开固定网址后输入访问码。生活记录、积分、房间和存档保存在各自浏览器的 IndexedDB；换设备不会自动同步，可在“设置与备份”导出或导入 ZIP。

## 运行

使用 Node 24 和 pnpm 11。执行 `pnpm install --frozen-lockfile`、`pnpm run build`、`pnpm start`。入口监听 `0.0.0.0:$PORT`，静态文件位于 `dist/client`，匿名健康检查为 `/healthz`。

服务器必需配置：`DATABASE_URL`、`PLAYTEST_ACCESS_CODE`、`PLAYTEST_SESSION_SECRET`。AI 通过服务器的 `OPENAI_API_KEY` 使用已有模型配置，密钥不写入源码、仓库、前端或日志。

在 Render 使用平台提供的 `RENDER_EXTERNAL_URL` 作为固定公网来源；本地或自定义域名使用 `PUBLIC_ORIGIN`，仅填写 origin（如 `https://example.com`）。Render 会终止 HTTPS，服务器通过固定公网来源验证同源请求，不接受来客伪造的 forwarded-host/proto。

## 试玩服务

`render.yaml` 配置新加坡区域的免费 Web Service 和免费 PostgreSQL。服务闲置 15 分钟后休眠，再次打开通常需要等待约 1 分钟。免费数据库在创建 30 天后过期；这是本轮试玩的期限，继续试玩前需要迁移或调整数据库计划，不能依靠重启延长存储。

PostgreSQL 保存临时 AI 请求状态和图片，以及登录尝试、每天用量。Web Service 重启不会重置用量或丢失待保存的结果。数据库通过 Render 私有网络连接；Blueprint 默认禁止数据库公网连接。

每个浏览器每天最多 12 次分析、2 次图片生成，全站每天最多 60 次分析、10 次图片生成，每天日本时间零点重置。所有占额写入在 PostgreSQL 事务锁内执行，结果保存后的 ack 不重置用量。失败和不确定结果也保留用量，重复操作编号不会自动发起新的付费请求。

AI 请求使用后台任务。浏览器在约 10 分钟内查询并保存结果。确认保存后删除服务器上的临时输入上下文和结果；未确认的已完成结果在 1 小时后清理，计数与操作编号保留 7 天。朋友的本地存档不因此删除。

## 验证

`pnpm test` 验证原应用和试玩接口；`pnpm run test:playtest` 验证访问码、同源、配额、结果与 PostgreSQL 适配。PostgreSQL SQL 测试使用 PGlite 真正解析执行，不需要真实 API 密钥。部署后仍应检查实际 Render 数据库连接、HTTPS 登录和客户端试玩流程。

请勿提交 `.env.local`、个人浏览器数据、非公开测试截图或部署凭据。
