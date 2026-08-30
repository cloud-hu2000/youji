const { getPostcardCandidates, savePostcardSelection } = require('../../services/generation');

Page({
  data: { orderId: '', groups: [], selections: {}, loading: true, submitting: false },

  async onLoad(options) {
    const orderId = options.orderId;
    if (!orderId) return wx.navigateBack();
    this.setData({ orderId });
    try {
      const result = await getPostcardCandidates(orderId);
      const selections = {};
      result.groups.forEach((group) => {
        const existing = result.selectedArtworkIds.find((id) => group.artworks.some((item) => item.artworkId === id));
        if (existing) selections[group.uploadId] = existing;
      });
      this.setData({ groups: result.groups, selections });
    } catch (error) {
      wx.showModal({ title: '暂不能选印', content: error.message || '请先完成套餐创作', showCancel: false, success: () => wx.navigateBack() });
    } finally { this.setData({ loading: false }); }
  },

  selectArtwork(event) {
    const { uploadId, artworkId } = event.currentTarget.dataset;
    this.setData({ selections: { ...this.data.selections, [uploadId]: artworkId } });
  },

  async submit() {
    if (this.data.submitting) return;
    const artworkIds = this.data.groups.map((group) => this.data.selections[group.uploadId]);
    if (artworkIds.some((item) => !item)) return wx.showToast({ title: '请为每张照片选择 1 个作品', icon: 'none' });
    this.setData({ submitting: true });
    try {
      await savePostcardSelection(this.data.orderId, artworkIds);
      wx.showModal({ title: '明信片已确认', content: '已选定 10 张不同作品，运营人员将安排制作与发货。', showCancel: false, success: () => wx.navigateBack() });
    } catch (error) { wx.showToast({ title: error.message || '保存失败', icon: 'none' }); }
    finally { this.setData({ submitting: false }); }
  }
});
