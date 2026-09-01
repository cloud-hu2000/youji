let local = {};
try {
  local = require('./env.local');
} catch (error) {
  // 本地演示模式没有私有环境配置。
}

module.exports = {
  CLOUD_ENV_ID: local.CLOUD_ENV_ID || '',
  COMPLETION_NOTICE_TEMPLATE_ID: local.COMPLETION_NOTICE_TEMPLATE_ID || '',
  ENABLE_OPERATIONS_ENTRY: Boolean(local.ENABLE_OPERATIONS_ENTRY)
};
