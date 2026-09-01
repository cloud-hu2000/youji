const { listArtworks, deleteArtwork } = require('../../services/generation');

Page({
  data: { artworks: [] },
  async onShow() {
    try {
      this.setData({ artworks: await listArtworks() });
    } catch (error) {
      wx.showToast({ title: error.message || '作品加载失败', icon: 'none' });
    }
  },
  openArtwork(event) {
    const artwork = this.data.artworks.find((item) => item.artworkId === event.currentTarget.dataset.id);
    getApp().globalData.lastArtwork = artwork;
    wx.navigateTo({ url: '/pages/preview/index' });
  },
  deleteArtwork(event) {
    const artworkId = event.currentTarget.dataset.id;
    wx.showModal({
      title: '删除这张作品？',
      content: '预览与高清文件将被删除，且无法恢复。履约中的订单不能在此删除。',
      confirmColor: '#a34b41',
      success: async ({ confirm }) => {
        if (!confirm) return;
        try {
          await deleteArtwork(artworkId);
          await this.onShow();
          wx.showToast({ title: '作品已删除' });
        } catch (error) { wx.showToast({ title: error.message || '删除失败', icon: 'none' }); }
      }
    });
  }
});
