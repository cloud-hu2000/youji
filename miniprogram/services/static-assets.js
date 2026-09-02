const fileIds = require('../config/static-assets');

function getServerAssetUrls(assetKeys) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: 'api',
      data: { action: 'getStaticAssetUrls', assetKeys },
      success: ({ result }) => {
        if (result && result.error) {
          reject(new Error(result.error.message || '云函数未能读取静态图片'));
          return;
        }
        resolve(result && result.assets || {});
      },
      fail: reject
    });
  });
}

// 静态素材为私有读。服务端权限负责将 File ID 转为可渲染的 HTTPS 临时链接。
function resolveStaticAssets(assetKeys = Object.keys(fileIds)) {
  return new Promise((resolve, reject) => {
    const keys = assetKeys.filter((key) => fileIds[key]);
    if (!wx.cloud || !wx.cloud.callFunction) {
      reject(new Error('云开发尚未初始化，无法加载静态图片'));
      return;
    }
    getServerAssetUrls(keys).then((serverAssets) => {
      const assets = keys.reduce((result, key) => {
        result[key] = serverAssets[key] || '';
        return result;
      }, {});
      const missing = keys.filter((key) => !assets[key]);
      if (missing.length) {
        reject(new Error(`静态图片链接获取失败：${missing.join('、')}`));
        return;
      }
      resolve(assets);
    }).catch(reject);
  });
}

module.exports = { resolveStaticAssets };
