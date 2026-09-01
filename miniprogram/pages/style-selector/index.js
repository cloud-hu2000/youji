const { getStyles, createArtwork, saveArtwork, getBatchDraft, saveBatchDraft } = require('../../services/generation');

Page({
  data: {
    imageId: '',
    styles: [],
    visibleStyles: [],
    categories: ['全部'],
    activeCategory: '全部',
    selectedStyleId: '',
    loading: true,
    isRegeneration: false,
    applyToAllByDefault: false,
    submitting: false
  },

  async onLoad(options) {
    const draft = getBatchDraft();
    const image = draft && draft.images && draft.images.find((item) => item.id === options.imageId);
    if (!image) {
      wx.showToast({ title: '未找到这张照片', icon: 'none' });
      wx.navigateBack();
      return;
    }
    const isRegeneration = options.mode === 'regenerate';
    const applyToAllByDefault = options.scope === 'all';
    if (isRegeneration && image.successCount >= 2) {
      wx.showToast({ title: '这张照片的生成次数已用完', icon: 'none' });
      wx.navigateBack();
      return;
    }
    this.setData({
      imageId: options.imageId,
      isRegeneration,
      applyToAllByDefault,
      // 进入画风页时不预选最近或现有画风，必须由用户明确选择。
      selectedStyleId: options.styleId || ''
    });
    try {
      const styles = await getStyles();
      const categories = ['全部'].concat([...new Set(styles.map((item) => item.category || '热门'))]);
      this.setData({ styles, categories });
      this.filterStyles();
    } catch (error) {
      wx.showToast({ title: '画风加载失败，请稍后重试', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  selectCategory(event) {
    this.setData({ activeCategory: event.currentTarget.dataset.category });
    this.filterStyles();
  },

  filterStyles() {
    const { styles, activeCategory } = this.data;
    this.setData({ visibleStyles: activeCategory === '全部' ? styles : styles.filter((item) => (item.category || '热门') === activeCategory) });
  },

  selectStyle(event) {
    this.setData({ selectedStyleId: event.currentTarget.dataset.id });
  },

  getSelectedStyle() {
    return this.data.styles.find((item) => item.styleId === this.data.selectedStyleId);
  },

  applyCurrent() {
    const style = this.getSelectedStyle();
    if (!style) return wx.showToast({ title: '请选择画风', icon: 'none' });
    if (this.data.isRegeneration) return this.regenerateWithStyle(style);
    if (this.data.applyToAllByDefault) return this.applyStyleToAll(style);
    const draft = getBatchDraft();
    wx.setStorageSync('recent-style-id', style.styleId);
    const images = draft.images.map((image) => image.id === this.data.imageId
      ? { ...image, styleId: style.styleId, styleName: style.styleName, status: image.status === 'success' ? image.status : 'ready', errorMessage: '' }
      : image);
    saveBatchDraft({ images, paidOrderId: draft.paidOrderId || '' });
    wx.navigateBack();
  },

  applyToAll() {
    if (this.data.isRegeneration) return;
    const style = this.getSelectedStyle();
    if (!style) return wx.showToast({ title: '请选择画风', icon: 'none' });
    wx.showModal({
      title: '应用到所有图片',
      content: `将“${style.styleName}”应用到全部照片，原有选择将被替换。`,
      confirmText: '应用',
      success: ({ confirm }) => {
        if (!confirm) return;
        this.applyStyleToAll(style);
      }
    });
  },

  applyStyleToAll(style) {
    const draft = getBatchDraft();
    if (!draft || !draft.images) return;
    wx.setStorageSync('recent-style-id', style.styleId);
    const images = draft.images.map((image) => ({
      ...image,
      styleId: style.styleId,
      styleName: style.styleName,
      status: image.status === 'success' ? image.status : 'ready',
      errorMessage: ''
    }));
    saveBatchDraft({ images, paidOrderId: draft.paidOrderId || '' });
    wx.navigateBack();
  },

  async regenerateWithStyle(style) {
    if (this.data.submitting) return;
    const draft = getBatchDraft();
    const source = draft && (draft.images || []).find((image) => image.id === this.data.imageId);
    if (!source || source.successCount >= 2) {
      wx.showToast({ title: '这张照片的生成次数已用完', icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
    try {
      const artwork = await createArtwork({ source, style, paidOrderId: source.paidOrderId || draft.paidOrderId || '' });
      const results = source.results || [];
      const record = {
        ...artwork,
        sourceUrl: source.tempFilePath,
        sourceImageId: source.id,
        styleId: style.styleId,
        styleName: style.styleName,
        generationKey: `${source.id}-${artwork.artworkId || Date.now()}-${results.length}`
      };
      const images = draft.images.map((image) => image.id === source.id ? {
        ...image,
        styleId: style.styleId,
        styleName: style.styleName,
        successCount: source.successCount + 1,
        status: 'success',
        result: record,
        results: results.concat(record),
        errorMessage: ''
      } : image);
      wx.setStorageSync('recent-style-id', style.styleId);
      saveArtwork(record);
      saveBatchDraft({ images, paidOrderId: draft.paidOrderId || '' });
      // 重生成完成后统一回到创作页；不能返回到首次作品的详情页。
      wx.switchTab({ url: '/pages/create/index' });
    } catch (error) {
      wx.showToast({ title: error.message || '生成失败，请重试', icon: 'none' });
      this.setData({ submitting: false });
    }
  }
});
