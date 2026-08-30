const { getBatchDraft, getArtwork } = require('../../services/generation');

Page({
  data: { artwork: null, canRegenerate: false },

  async onLoad() {
    const artwork = getApp().globalData.lastArtwork;
    if (!artwork) {
      wx.switchTab({ url: '/pages/create/index' });
      return;
    }
    await this.setArtwork(artwork);
  },

  async onShow() {
    const artwork = getApp().globalData.lastArtwork;
    if (artwork) await this.setArtwork(artwork);
  },

  async setArtwork(artwork) {
    let resolved = artwork;
    if (artwork.artworkId) {
      try { resolved = { ...artwork, ...(await getArtwork(artwork.artworkId)) }; } catch (error) { /* 离线草稿继续使用已有预览 */ }
    }
    const draft = getBatchDraft();
    const image = draft && (draft.images || []).find((item) => item.id === resolved.sourceImageId);
    const remainingGenerations = image
      ? Math.max(0, 2 - (image.successCount || 0))
      : Math.max(0, resolved.remainingGenerations || 0);
    this.setData({
      artwork: { ...resolved, remainingGenerations },
      canRegenerate: Boolean(image && remainingGenerations > 0)
    });
  },

  regenerate() {
    const { artwork, canRegenerate } = this.data;
    if (!canRegenerate) return;
    wx.navigateTo({
      url: `/pages/style-selector/index?imageId=${artwork.sourceImageId}&mode=regenerate&styleId=${encodeURIComponent(artwork.styleId || '')}`
    });
  },

  openPricing() {
    const { artwork } = this.data;
    if (!artwork || !artwork.artworkId) return;
    getApp().globalData.lastArtwork = artwork;
    wx.navigateTo({ url: '/pages/pricing/index' });
  },
  saveHdImage() {
    const { artwork } = this.data;
    if (!artwork || !artwork.hdUrl) return;
    wx.downloadFile({
      url: artwork.hdUrl,
      success: ({ tempFilePath }) => wx.saveImageToPhotosAlbum({
        filePath: tempFilePath,
        success: () => wx.showToast({ title: '已保存到相册' }),
        fail: () => wx.showToast({ title: '保存失败，请检查相册权限', icon: 'none' })
      }),
      fail: () => wx.showToast({ title: '高清图链接已失效，请刷新后重试', icon: 'none' })
    });
  }
});
