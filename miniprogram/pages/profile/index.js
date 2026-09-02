const { clearDemoHistory, getUser, bindPhone } = require('../../services/generation');
const { ENABLE_OPERATIONS_ENTRY } = require('../../config/env');
const { resolveStaticAssets } = require('../../services/static-assets');

Page({
  data: { phoneBound: false, operationsEnabled: ENABLE_OPERATIONS_ENTRY, brandLogo: '' },
  async onLoad() {
    try {
      const { brandLogo } = await resolveStaticAssets(['brandLogo']);
      this.setData({ brandLogo });
    } catch (error) {
      console.error('个人页 Logo 加载失败', error);
    }
  },
  async onShow() {
    try {
      const user = await getUser();
      this.setData({ phoneBound: Boolean(user.phoneBound) });
    } catch (error) {
      wx.showToast({ title: error.message || '账号状态读取失败', icon: 'none' });
    }
  },
  async getPhoneNumber(event) {
    const code = event.detail && event.detail.code;
    if (!code) return wx.showToast({ title: '需要手机号授权才能免费创作', icon: 'none' });
    try {
      await bindPhone(code);
      this.setData({ phoneBound: true });
      wx.showToast({ title: '手机号已绑定' });
    } catch (error) {
      wx.showToast({ title: error.message || '手机号绑定失败', icon: 'none' });
    }
  },
  goOrders() { wx.navigateTo({ url: '/pages/orders/index' }); },
  goPrivacy() { wx.navigateTo({ url: '/pages/privacy/index' }); },
  goTerms() { wx.navigateTo({ url: '/pages/terms/index' }); },
  goAdmin() { wx.navigateTo({ url: '/pages/admin-orders/index' }); },
  clearLocalData() {
    wx.showModal({
      title: '清除本地演示记录？',
      content: '这只会清除本机的演示作品。生产环境需向服务端发起可审计的删除请求。',
      success: ({ confirm }) => {
        if (!confirm) return;
        clearDemoHistory();
        wx.showToast({ title: '已清除' });
      }
    });
  }
});
