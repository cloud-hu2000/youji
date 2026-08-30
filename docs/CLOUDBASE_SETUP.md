# 云开发部署清单

## 环境与权限

1. 在微信开发者工具开通 CloudBase 环境，并把环境 ID 写入本机 `miniprogram/config/env.local.js`。
2. 部署 `api`、`kieCallback`、`cleanupExpired`、`sendFulfillmentEmail` 四个云函数；执行各函数目录内的 `npm install` 后再上传依赖。
3. 为 `kieCallback` 配置 HTTP 访问并获取 HTTPS 地址，将其填入 `KIE_CALLBACK_URL`。此地址是 Kie.ai 任务回调地址，不应经过小程序客户端。
4. 为 `cleanupExpired` 配置每日一次定时触发。
5. 数据库集合：`users`、`uploads`、`generation_jobs`、`artworks`、`orders`、`styles`。客户端不可直接写订单、权益、配额和高清文件；这些操作只能通过云函数。

## 云函数环境变量

| 变量 | 使用位置 | 说明 |
| --- | --- | --- |
| `KIE_API_KEY` | `api`、`kieCallback` | Kie.ai Bearer Token |
| `KIE_CALLBACK_URL` | `api` | `kieCallback` 的公网 HTTPS 地址 |
| `ADMIN_OPENIDS` | `api`、`sendFulfillmentEmail` | 逗号分隔的运营 openid 白名单 |
| `GMAIL_USER` | `sendFulfillmentEmail` | 默认为 `cloudhu2000@gmail.com` |
| `GMAIL_APP_PASSWORD` | `sendFulfillmentEmail` | Gmail 应用专用密码，不能使用账号登录密码 |
| `SUPPLIER_EMAIL` | `sendFulfillmentEmail` | 运营指定的供应商收件邮箱 |

不要把上述任何密钥写入小程序文件、仓库或聊天记录。

## 画风配置

`styles` 可在 CloudBase 控制台维护。字段包括 `styleId`、`styleName`、`styleCover`、`category`、`prompt`、`enabled`。`prompt` 只存放在服务端集合，接口仅返回 ID、名称、封面和分类。

首版固定 2K。小程序根据原图方向仅提交 `3:4`（竖图）或 `4:3`（横图）；云函数会再次校验。

## 微信支付接入点

当前 `createOrder` 只创建 `pending_payment` 订单，绝不虚构支付成功。取得商户号、证书、API v3 密钥与回调域名后：

1. 在云函数创建预支付交易并返回 `wx.requestPayment` 参数；
2. 增加支付回调验签；
3. 仅在验签成功后把订单更新为 `paid` / `fulfillment_pending`，创建 `entitlements`（电子套餐 10 张新照片、实体套餐 9 张；每张 2 次成功生成），并将首图所有结果的 `hd_unlock_status` 更新为 `unlocked`；
4. 运营人员再从“运营订单”发送 ZIP 邮件或改为人工履约。

## 上线前验收

- 测试手机号绑定、两次成功额度、失败不扣次、回调重复投递幂等。
- 验证未付款用户只能获得水印预览；付款回调后才有高清临时链接。
- 用测试订单检查 ZIP 内容、邮件收件人和地址字段；附件超过邮件限制时应转人工履约，不能自动重发。
- 验证图片 30 天清理与用户删除请求流程。
