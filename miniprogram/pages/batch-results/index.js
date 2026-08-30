const { getBatchDraft } = require('../../services/generation');

Page({
  data: { artworks: [] },

  onShow() {
    const draft = getBatchDraft();
    const artworks = (draft && draft.images ? draft.images : []).reduce((items, image) => items.concat(
      (image.results || []).map((artwork, index) => ({
        ...artwork,
        imageId: image.id,
        displayName: image.displayName,
        generationNumber: index + 1
      }))
    ), []);
    this.setData({ artworks });
  },

  openArtwork(event) {
    const artwork = this.data.artworks.find((item) => item.generationKey === event.currentTarget.dataset.key);
    if (!artwork) return;
    getApp().globalData.lastArtwork = artwork;
    wx.navigateTo({ url: '/pages/preview/index' });
  }
});
