const {
  getStyles,
  createArtwork,
  saveArtwork,
  getBatchDraft,
  saveBatchDraft,
  getPaidBatch,
  requestCompletionNotice
} = require('../../services/generation');

function displayName(index) {
  return `照片 ${index + 1}`;
}

Page({
  data: {
    images: [],
    styles: [],
    loadingStyles: true,
    generating: false,
    isPaidBatch: false,
    paidOrderId: '',
    maxImages: 1,
    configuredCount: 0,
    allGenerated: false,
    thumbnailPreviewPath: '',
    previewingResult: null
  },

  async onLoad(options) {
    const paidOrderId = options && options.paidOrderId || '';
    try {
      const paidBatch = paidOrderId ? await getPaidBatch(paidOrderId) : null;
      this.setData({ isPaidBatch: Boolean(paidOrderId), paidOrderId, maxImages: paidBatch ? paidBatch.imageQuota : 1 });
    } catch (error) {
      wx.showToast({ title: error.message || '套餐权益暂不可用', icon: 'none' });
      wx.navigateBack();
      return;
    }
    try {
      const styles = await getStyles();
      this.setData({ styles });
      this.restoreDraft(styles);
    } catch (error) {
      wx.showToast({ title: '画风加载失败，请稍后重试', icon: 'none' });
      this.restoreDraft([]);
    } finally {
      this.setData({ loadingStyles: false });
    }
  },

  onShow() {
    // 从画风页返回时，读取共享草稿，确保列表立即反映单张或全部应用的结果。
    if (this.data.styles.length) this.restoreDraft(this.data.styles);
  },

  restoreDraft(styles) {
    const draft = getBatchDraft();
    if (!draft || !draft.images) return;
    if (Boolean(draft.paidOrderId) !== this.data.isPaidBatch || (this.data.isPaidBatch && draft.paidOrderId !== this.data.paidOrderId)) return;
    const images = draft.images.map((image, index) => ({
      ...image,
      displayName: image.displayName || displayName(index),
      thumbnailPath: image.thumbnailPath || '',
      status: image.status || 'ready',
      styleName: image.styleName || this.getStyleName(image.styleId, styles),
      results: image.results || [],
      result: image.result || null
    }));
    this.commitImages(images);
  },

  getStyleName(styleId, styles = this.data.styles) {
    const style = styles.find((item) => item.styleId === styleId);
    return style ? style.styleName : '';
  },

  commitImages(images) {
    const configuredCount = images.filter((image) => image.styleId).length;
    const allGenerated = images.length > 0 && images.every((image) => this.data.isPaidBatch ? image.successCount >= 2 : image.status === 'success');
    this.setData({ images, configuredCount, allGenerated });
    saveBatchDraft({ images, paidOrderId: this.data.paidOrderId || '' });
  },

  chooseImages() {
    if (this.data.loadingStyles) {
      wx.showToast({ title: '画风加载中，请稍候', icon: 'none' });
      return;
    }
      const remaining = this.data.maxImages - this.data.images.length;
      if (remaining <= 0) {
      wx.showToast({ title: `本次最多上传 ${this.data.maxImages} 张照片`, icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: async ({ tempFiles }) => {
        const offset = this.data.images.length;
        // 原图只用于上传生成；界面预览单独生成最长边 240px 的缩略图，避免展示高清原图。
        const incoming = [];
        for (let index = 0; index < tempFiles.length; index += 1) {
          const file = tempFiles[index];
          const thumbnailPath = await this.createThumbnail(file.tempFilePath);
          incoming.push({
            id: `${Date.now()}-${index}`,
            tempFilePath: file.tempFilePath,
            thumbnailPath,
            displayName: displayName(offset + index),
            styleId: '',
            styleName: '',
            successCount: 0,
            status: 'ready',
            result: null,
            results: [],
            errorMessage: '',
            paidOrderId: this.data.paidOrderId || ''
          });
        }
        const images = this.data.images.concat(incoming).slice(0, this.data.maxImages);
        this.commitImages(images);
        // 新上传的照片必须先由用户选择画风；该选择默认应用到本次全部照片。
        wx.navigateTo({ url: `/pages/style-selector/index?imageId=${images[0].id}&scope=all` });
      }
    });
  },

  createThumbnail(sourcePath) {
    return new Promise((resolve) => {
      const query = wx.createSelectorQuery().in(this);
      query.select('#thumbnailCanvas').fields({ node: true, size: true }).exec((nodes) => {
        const canvas = nodes[0] && nodes[0].node;
        if (!canvas) {
          resolve('');
          return;
        }
        const image = canvas.createImage();
        let retriedWithLocalPath = false;
        image.onload = () => {
          const maxSide = 240;
          const scale = Math.min(maxSide / image.width, maxSide / image.height, 1);
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          context.clearRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          wx.canvasToTempFilePath({
            canvas,
            width,
            height,
            destWidth: width,
            destHeight: height,
            fileType: 'jpg',
            quality: 0.7,
            success: (result) => resolve(result.tempFilePath || ''),
            fail: () => resolve('')
          });
        };
        image.onerror = () => {
          if (retriedWithLocalPath) {
            resolve('');
            return;
          }
          // 云存储临时链接在部分基础库中不能被 Canvas 直接读取，转为本地临时路径后重试。
          retriedWithLocalPath = true;
          wx.getImageInfo({
            src: sourcePath,
            success: ({ path }) => { image.src = path; },
            fail: () => resolve('')
          });
        };
        image.src = sourcePath;
      });
    });
  },

  removeImage(event) {
    const id = event.currentTarget.dataset.id;
    const images = this.data.images
      .filter((image) => image.id !== id)
      .map((image, index) => ({ ...image, displayName: displayName(index) }));
    this.commitImages(images);
  },

  openRegenerationSelector(event) {
    if (this.data.generating) return;
    wx.navigateTo({ url: `/pages/style-selector/index?imageId=${event.currentTarget.dataset.id}&mode=regenerate` });
  },

  previewThumbnail(event) {
    const image = this.data.images.find((item) => item.id === event.currentTarget.dataset.id);
    if (!image || !image.thumbnailPath) {
      wx.showToast({ title: '缩略图暂不可用', icon: 'none' });
      return;
    }
    this.setData({ thumbnailPreviewPath: image.thumbnailPath });
  },

  closeThumbnailPreview() {
    this.setData({ thumbnailPreviewPath: '' });
  },

  noop() {},

  startNewBatch() {
    if (this.data.generating) return;
    this.commitImages([]);
  },

  async generateAll() {
    const { images } = this.data;
    if (!images.length) return wx.showToast({ title: '请先上传照片', icon: 'none' });
    if (this.data.configuredCount !== images.length) return wx.showToast({ title: '请为每张照片选择画风', icon: 'none' });
    if (this.data.generating) return;

    // 必须在用户主动点击生成时请求订阅消息授权；模板 ID 由环境配置提供。
    requestCompletionNotice();
    this.setData({ generating: true });
    const pendingIds = images.filter((item) => this.data.isPaidBatch ? item.successCount < 2 : item.status !== 'success').map((item) => item.id);
    await this.runQueue(pendingIds);
    this.setData({ generating: false });
  },

  async retryImage(event) {
    if (this.data.generating) return;
    this.setData({ generating: true });
    await this.runQueue([event.currentTarget.dataset.id]);
    this.setData({ generating: false });
  },

  async runQueue(ids) {
    for (const id of ids) {
      const source = this.data.images.find((image) => image.id === id);
      const style = source && this.data.styles.find((item) => item.styleId === source.styleId);
      if (!source || !style || source.successCount >= 2) continue;

      this.updateImage(id, { status: 'generating', errorMessage: '' });
      try {
        const artwork = await createArtwork({ source, style, paidOrderId: this.data.paidOrderId });
        const thumbnailPath = await this.createThumbnail(artwork.previewUrl);
        const record = {
          ...artwork,
          thumbnailPath,
          sourceUrl: source.tempFilePath,
          sourceImageId: source.id,
          styleId: style.styleId,
          styleName: style.styleName,
          generationKey: `${source.id}-${artwork.artworkId || Date.now()}-${(source.results || []).length}`
        };
        saveArtwork(record);
        this.updateImage(id, {
          uploadId: artwork.uploadId || source.uploadId,
          successCount: source.successCount + 1,
          status: 'success',
          result: record,
          results: (source.results || []).concat(record),
          errorMessage: ''
        });
      } catch (error) {
        this.updateImage(id, { status: 'failed', errorMessage: error.message || '生成失败，请重试' });
      }
    }
  },

  updateImage(id, changes) {
    const images = this.data.images.map((image) => image.id === id ? { ...image, ...changes } : image);
    this.commitImages(images);
  },

  previewGenerationThumbnail(event) {
    const { id, key } = event.currentTarget.dataset;
    const image = this.data.images.find((item) => item.id === id);
    const artwork = image && (image.results || []).find((item) => item.generationKey === key);
    if (!artwork) return;
    const generationNumber = (image.results || []).findIndex((item) => item.generationKey === key) + 1;
    this.setData({
      previewingResult: {
        ...artwork,
        sourceImageId: id,
        thumbnailPath: artwork.thumbnailPath || artwork.previewUrl,
        generationNumber
      }
    });
  },

  closeGenerationThumbnail() {
    this.setData({ previewingResult: null });
  },

  openGenerationResult(event) {
    const { id, key } = event.currentTarget.dataset;
    const image = this.data.images.find((item) => item.id === id);
    const artwork = image && (image.results || []).find((item) => item.generationKey === key);
    if (!artwork) return;
    this.closeGenerationThumbnail();
    getApp().globalData.lastArtwork = artwork;
    wx.navigateTo({ url: '/pages/preview/index' });
  },
});
