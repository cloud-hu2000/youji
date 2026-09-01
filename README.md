# AI 写真小程序 MVP

面向 20–50 位内测用户的原生微信小程序 MVP：用户绑定手机号后上传单张照片、选择由服务端维护的画风、获得受限预览图，并购买 10 张定制明信片与对应高清图。

## 当前可运行范围

项目已实现小程序端、CloudBase 云函数与本地演示适配器。未配置云环境时，生成结果会标为“本地演示预览”，用于联调 UI，不会调用 AI 服务，也不会产生真实扣次、支付或邮件。

生产接入必须完成：

1. 配置微信云开发环境 ID；
2. 部署 `api`、`cleanupExpired` 与 `sendFulfillmentEmail` 云函数；
3. 为云函数配置阿里云百炼、Gmail、供应商邮箱和运营 openid 白名单等环境变量；
4. 补齐微信支付商户资料与支付回调后，将 `api` 云函数的 `PAYMENT_MODE` 设为 `wechat`，才可在生产环境开放支付与高清解锁。

## 本地运行

1. 用微信开发者工具导入本仓库根目录。
2. 复制 `miniprogram/config/env.example.js` 为 `miniprogram/config/env.local.js`，填入云环境 ID（该文件已忽略）。
3. 在微信开发者工具中编译并使用真机预览上传、保存相册等能力。

未配置 `PAYMENT_MODE` 的云开发环境默认使用 `mock_success`：下单后会自动进入付款成功状态并发放套餐权益，仅供真机调试。生产环境必须显式设为 `wechat`。

详细部署步骤见 [CloudBase 部署清单](docs/CLOUDBASE_SETUP.md)。
