const { CLOUD_ENV_ID } = require('./config/env');

App({
  globalData: {
    cloudEnvId: CLOUD_ENV_ID,
    lastArtwork: null
  },
  onLaunch() {
    if (CLOUD_ENV_ID && wx.cloud) {
      wx.cloud.init({ env: CLOUD_ENV_ID, traceUser: true });
    }
  }
});
