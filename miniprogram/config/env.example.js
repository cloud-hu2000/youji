module.exports = {
  // 在 env.local.js 中填写真实环境 ID；该文件不会被提交。
  CLOUD_ENV_ID: '',
  // 微信后台配置的“一次性订阅消息”模板 ID。生成完成后由服务端发送通知。
  COMPLETION_NOTICE_TEMPLATE_ID: '',
  // 仅用于展示运营入口；真正的管理员校验始终在云函数中完成。
  ENABLE_OPERATIONS_ENTRY: false
};
