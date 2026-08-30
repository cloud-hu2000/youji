Page({
  data: {
    artwork: null,
    selectedPlan: 'postcard_batch_9',
    plans: {
      digital_batch_10: { price: '19.90', title: '解锁高清+10次新照片生成机会', button: '解锁高清与 10 张照片创作 ¥19.90' },
      postcard_batch_9: { price: '31.90', title: '选择实体纪念套装', button: '解锁并珍藏 ¥31.90' }
    }
  },

  onLoad() {
    const artwork = getApp().globalData.lastArtwork;
    if (!artwork || !artwork.artworkId) {
      wx.navigateBack();
      return;
    }
    this.setData({ artwork });
  },

  choosePlan(event) {
    this.setData({ selectedPlan: event.currentTarget.dataset.plan });
  },

  continueToCheckout() {
    wx.navigateTo({ url: `/pages/checkout/index?plan=${this.data.selectedPlan}` });
  }
});
