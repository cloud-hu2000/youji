# MVP 技术设计

## 首版边界

首版采用“单图免费试用 → 高清电子作品套餐 / 实体纪念套装”闭环：用户绑定手机号后，账户总共可成功免费生成两次。支付 ¥19.90 后解锁首图全部结果高清，并可上传 10 张新照片，每张最多成功生成两次；加 ¥12、总价 ¥31.90 升级为 10 张不同的实体明信片（首图 + 9 张新照片，每张从两次结果中选一张，背面空白）。照片方向决定 3:4 或 4:3 的固定 2K 输出；未付款用户只可查看低清水印预览。

小程序只负责照片选择、画风选择和展示。免费额度、提示词、Kie.ai 密钥、订单金额、高清图授权、供应商邮箱和运营权限全部在 CloudBase 云函数中处理。

## 架构

```text
小程序
  ├─ api 云函数：账号、上传登记、配额、任务创建、订单、运营权限
  ├─ CloudBase 数据库：用户、上传、任务、作品、订单、画风
  ├─ CloudBase 云存储：原图、高清图、水印预览图
  ├─ Kie.ai：异步图生图任务
  │     └─ kieCallback HTTP 云函数：查询任务、生成水印预览、结算额度
  ├─ cleanupExpired 定时云函数：30 天文件清理
  └─ sendFulfillmentEmail 云函数：向供应商发送 ZIP 印刷文件
```

## 生成状态机

1. `registerUpload` 记录私有云存储文件的所有者和 30 天到期日。
2. `createArtwork` 原子检查 `trial_success_count + trial_reserved_count < trial_quota`，然后预留一个额度并创建任务。
3. 云函数从服务端画风配置读取提示词，向 Kie.ai 创建 `gpt-image-2-image-to-image` 的异步任务。
4. Kie.ai 回调 `kieCallback`；回调会以 Bearer Token 查询任务详情，而不是信任回调内容。
5. 成功时下载生成结果，保存原始高清图，产生 900px 以内的水印 JPEG 预览，并原子地将“预留”转换为“成功”。
6. 失败时释放预留额度。重复回调依据 `quota_released` 幂等，不会重复扣次。

调用失败、审核拒绝或回调处理失败均不能消耗成功额度。Kie 的临时输出 URL 会被立即下载到云存储；不向客户端暴露高清源 URL。

## 数据集合

| 集合 | 关键字段 |
| --- | --- |
| `users` | `openid`、`phone`、`phone_bound_at`、`trial_success_count`、`trial_reserved_count`、`trial_quota` |
| `styles` | `styleId`、`styleName`、`styleCover`、`category`、`prompt`、`enabled` |
| `uploads` | `owner_openid`、`file_id`、`expires_at` |
| `generation_jobs` | `owner_openid`、`upload_id`、`style_id`、`kie_task_id`、`status`、`quota_released`、`generation_cost` |
| `artworks` | `watermarked_preview_file_id`、`hd_file_id`、`hd_unlock_status`、`expires_at` |
| `orders` | `order_no`、`artwork_id`、`amount_due`、`status`、`shipping_address`、`supplier_order_no` |
| `entitlements` | 支付完成后写入的高清图授权、10 个图片槽位及每图 2 次成功生成权益 |

## 订单与履约

`createOrder` 以服务端固定价格 `3290` 分创建 `pending_payment` 订单。因为微信商户资料尚未提供，当前不创建预支付交易，也不允许伪造支付成功。

支付回调接入后，验签成功的回调必须在同一受控服务端流程中：更新订单为 `paid` / `fulfillment_pending`、创建 `entitlements`、将作品标记为 `unlocked`。运营人员可从订单列表选择人工处理，或调用 `sendFulfillmentEmail` 向运营配置的供应商邮箱发送含高清印刷文件的 ZIP 附件。

## 安全与留存

- Kie、Gmail、支付和供应商配置只存云函数环境变量。
- `ADMIN_OPENIDS` 是运营接口和邮件发单的服务端白名单；前端开关只控制入口可见性，不授予权限。
- 原图、高清图及水印预览默认 30 天后由定时函数删除；订单和审计记录保留以处理履约、退款和争议。
- 未支付接口仅可返回水印预览的短期临时 URL；支付完成后才返回高清短期 URL。
- 用户照片不用于宣传或模型训练；内容拦截依赖 Kie.ai 服务商能力。

部署变量与支付接入步骤见 [CLOUDBASE_SETUP.md](CLOUDBASE_SETUP.md)。
