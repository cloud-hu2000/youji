# 云开发部署清单

## 环境与权限

1. 在微信开发者工具开通 CloudBase 环境，并把环境 ID 写入本机 `miniprogram/config/env.local.js`。
2. 部署 `api`、`cleanupExpired`、`sendFulfillmentEmail` 三个云函数；执行各函数目录内的 `npm install` 后再上传依赖。
3. 百炼采用由 `api` 云函数轮询的异步任务，无需配置公网 HTTP 回调。
4. 为 `cleanupExpired` 配置每日一次定时触发。
5. 数据库集合：`users`、`uploads`、`generation_jobs`、`artworks`、`orders`、`entitlements`、`styles`。客户端不可直接写订单、权益、配额和高清文件；这些操作只能通过云函数。

## 云函数环境变量

| 变量 | 使用位置 | 说明 |
| --- | --- | --- |
| `DASHSCOPE_API_KEY` | `api` | 阿里云百炼 API Key（须与业务空间地域一致） |
| `DASHSCOPE_API_BASE_URL` | `api` | 百炼业务空间 API 根地址，例如 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1` |
| `WANX_GENERATION_COST` | `api` | 可选：单次生成的内部成本记账金额；不填按 `0` 记录 |
| `ADMIN_OPENIDS` | `api`、`sendFulfillmentEmail` | 逗号分隔的运营 openid 白名单 |
| `GMAIL_USER` | `sendFulfillmentEmail` | 默认为 `cloudhu2000@gmail.com` |
| `GMAIL_APP_PASSWORD` | `sendFulfillmentEmail` | Gmail 应用专用密码，不能使用账号登录密码 |
| `SUPPLIER_EMAIL` | `sendFulfillmentEmail` | 运营指定的供应商收件邮箱 |
| `PAYMENT_MODE` | `api` | 付款模式。未设置或设为 `mock_success` 时，真机调试会自动模拟付款成功并发放权益；接入并启用真实微信支付前必须设为 `wechat`。 |

不要把上述任何密钥写入小程序文件、仓库或聊天记录。

## 画风配置

`styles` 可在 CloudBase 控制台维护。字段包括 `styleId`、`styleName`、`styleCover`、`category`、`prompt`、`enabled`。`prompt` 只存放在服务端集合，接口仅返回 ID、名称、封面和分类。

首版固定 2K。小程序根据原图方向仅提交 `3:4`（竖图）或 `4:3`（横图）；云函数会再次校验。万相会按输入图片的原始宽高比输出 2K 图片。

## 微信支付接入点

当前未设置 `PAYMENT_MODE` 时，`createOrder` 会在调试环境自动模拟付款成功，便于真机走通付款后的解锁和创作流程。模拟付款由云函数完成，客户端不能直接修改订单或权益。取得商户号、证书、API v3 密钥与回调域名后，先将 `PAYMENT_MODE` 设置为 `wechat`，再：

1. 在云函数创建预支付交易并返回 `wx.requestPayment` 参数；
2. 增加支付回调验签；
3. 仅在验签成功后把订单更新为 `paid` / `fulfillment_pending`，创建 `entitlements`（电子套餐 10 张新照片、实体套餐 9 张；每张 2 次成功生成），并将首图所有结果的 `hd_unlock_status` 更新为 `unlocked`；
4. 运营人员再从“运营订单”发送 ZIP 邮件或改为人工履约。

## 上线前验收

- 测试手机号绑定、两次成功额度、失败不扣次、重复状态查询幂等。
- 验证未付款用户只能获得水印预览；付款回调后才有高清临时链接。
- 用测试订单检查 ZIP 内容、邮件收件人和地址字段；附件超过邮件限制时应转人工履约，不能自动重发。
- 验证图片 30 天清理与用户删除请求流程。
