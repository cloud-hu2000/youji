const demoStyles = require('../data/demo-styles');
const { COMPLETION_NOTICE_TEMPLATE_ID } = require('../config/env');

const STORAGE_KEY = 'artworks';
const BATCH_DRAFT_STORAGE_KEY = 'batch-creation-draft';
const DEMO_TRIAL_SUCCESS_COUNT_KEY = 'demo-trial-success-count';
const TRIAL_QUOTA = 2;

function cloudEnabled() {
  return Boolean(getApp().globalData.cloudEnvId && wx.cloud);
}

async function callApi(action, data = {}) {
  const response = await wx.cloud.callFunction({ name: 'api', data: { action, ...data } });
  const result = response.result || {};
  if (result.error) {
    const error = new Error(result.error.message || '服务暂不可用，请稍后重试');
    error.code = result.error.code;
    throw error;
  }
  return result;
}

function normaliseStyle(style) {
  return {
    styleId: style.styleId || style.style_id,
    styleName: style.styleName || style.style_name,
    styleCover: style.styleCover || style.style_cover || '',
    category: style.category || style.styleCategory || style.style_category || '热门'
  };
}

async function getStyles() {
  if (!cloudEnabled()) return demoStyles;
  const result = await callApi('getStyles');
  return (result.styles || []).filter((item) => item.enabled !== false).map(normaliseStyle);
}

async function getUser() {
  if (!cloudEnabled()) {
    const used = wx.getStorageSync(DEMO_TRIAL_SUCCESS_COUNT_KEY) || 0;
    return { phoneBound: true, trialRemaining: Math.max(0, TRIAL_QUOTA - used), isDemo: true };
  }
  return callApi('getUser');
}

async function bindPhone(phoneCode) {
  if (!cloudEnabled()) return { phoneBound: true, isDemo: true };
  return callApi('bindPhone', { code: phoneCode });
}

function getImageAspectRatio(path) {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src: path,
      success: ({ width, height }) => resolve(width >= height ? '4:3' : '3:4'),
      fail: () => resolve('3:4')
    });
  });
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForArtwork(jobId) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    await wait(2000);
    const status = await callApi('getGenerationStatus', { jobId });
    if (status.status === 'success') return status;
    if (status.status === 'failed') {
      const error = new Error(status.message || '生成失败，请重试');
      error.code = status.errorCode;
      throw error;
    }
  }
  throw new Error('生成仍在处理中，请稍后在“我的作品”查看结果');
}

async function createArtwork({ source, style, paidOrderId }) {
  if (cloudEnabled()) {
    let uploadId = source.uploadId;
    if (!uploadId) {
      const extension = (source.tempFilePath.match(/\.[a-zA-Z0-9]+$/) || ['.jpg'])[0];
      const uploaded = await wx.cloud.uploadFile({
        cloudPath: `uploads/${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`,
        filePath: source.tempFilePath
      });
      const registered = await callApi('registerUpload', { fileId: uploaded.fileID, paidOrderId: paidOrderId || source.paidOrderId || '' });
      uploadId = registered.uploadId;
    }
    const queued = await callApi('createArtwork', {
      uploadId,
      styleId: style.styleId,
      aspectRatio: await getImageAspectRatio(source.tempFilePath),
      paidOrderId: paidOrderId || source.paidOrderId || '',
      idempotencyKey: `${source.id}-${Date.now()}`
    });
    const completed = await waitForArtwork(queued.jobId);
    return { ...completed, uploadId, isDemo: false, styleName: style.styleName };
  }

  // 演示模式不调用模型，但仍按本机存储的账户总额度模拟生产规则。
  const used = wx.getStorageSync(DEMO_TRIAL_SUCCESS_COUNT_KEY) || 0;
  if (used >= TRIAL_QUOTA) {
    const error = new Error('两次免费创作额度已用完；连接云开发后将按账号统一计算');
    error.code = 'TRIAL_QUOTA_EXCEEDED';
    throw error;
  }
  wx.setStorageSync(DEMO_TRIAL_SUCCESS_COUNT_KEY, used + 1);
  return {
    artworkId: `demo-${Date.now()}`,
    previewUrl: source.tempFilePath,
    styleName: style.styleName,
    remainingGenerations: Math.max(0, TRIAL_QUOTA - used - 1),
    createdAt: new Date().toISOString(),
    isDemo: true
  };
}

async function listArtworks() {
  if (!cloudEnabled()) return getHistory();
  const result = await callApi('listArtworks');
  return result.artworks || [];
}

async function getArtwork(artworkId) {
  if (!cloudEnabled()) return getHistory().find((item) => item.artworkId === artworkId) || null;
  return callApi('getArtwork', { artworkId });
}

async function deleteArtwork(artworkId) {
  if (!cloudEnabled()) {
    const history = getHistory().filter((item) => item.artworkId !== artworkId);
    wx.setStorageSync(STORAGE_KEY, history);
    return { ok: true };
  }
  return callApi('deleteArtwork', { artworkId });
}

async function createOrder({ artworkId, productId, address }) {
  const amounts = { hd_download_pair: 199, digital_batch_10: 1990, postcard_batch_9: 3190 };
  const amount = amounts[productId];
  if (!amount) throw new Error('该套餐暂不可购买');
  if (!cloudEnabled()) {
    return {
      orderId: `demo-order-${Date.now()}`,
      orderNo: 'DEMO',
      amount,
      paymentConfigured: false,
      paymentStatus: 'paid',
      simulatedPayment: true,
      isDemo: true
    };
  }
  return callApi('createOrder', { artworkId, productId, address });
}

async function listOrders() {
  if (!cloudEnabled()) return [];
  const result = await callApi('listOrders');
  return result.orders || [];
}

async function getPaidBatch(orderId) {
  if (!cloudEnabled()) return { imageQuota: 10, successesPerImage: 2, uploadedCount: 0 };
  return callApi('getPaidBatch', { orderId });
}

async function getPostcardCandidates(orderId) {
  return callApi('postcardCandidates', { orderId });
}

async function savePostcardSelection(orderId, artworkIds) {
  return callApi('savePostcardSelection', { orderId, artworkIds });
}

async function listAdminOrders() {
  if (!cloudEnabled()) return [];
  const result = await callApi('adminOrders');
  return result.orders || [];
}

async function updateOrder(data) {
  return callApi('updateOrder', data);
}

async function sendFulfillmentEmail(orderId) {
  if (!cloudEnabled()) throw new Error('演示模式不发送邮件');
  const response = await wx.cloud.callFunction({ name: 'sendFulfillmentEmail', data: { orderId } });
  if (!response.result || !response.result.ok) throw new Error('邮件发送失败');
  return response.result;
}

function getHistory() {
  return wx.getStorageSync(STORAGE_KEY) || [];
}

function saveArtwork(artwork) {
  const history = getHistory();
  wx.setStorageSync(STORAGE_KEY, [artwork, ...history].slice(0, 50));
}

function clearDemoHistory() {
  wx.removeStorageSync(STORAGE_KEY);
  wx.removeStorageSync(DEMO_TRIAL_SUCCESS_COUNT_KEY);
}

function getBatchDraft() {
  const draft = wx.getStorageSync(BATCH_DRAFT_STORAGE_KEY) || null;
  if (!draft || !draft.images) return draft;

  // 兼容此前每张原图仅保存一个 result 的草稿；新结构保留同一原图的所有成功结果。
  return {
    ...draft,
    images: draft.images.map((image) => {
      const results = Array.isArray(image.results)
        ? image.results
        : (image.result ? [image.result] : []);
      const normalisedResults = results.map((artwork, index) => ({
        ...artwork,
        sourceImageId: artwork.sourceImageId || image.id,
        generationKey: artwork.generationKey || `${image.id}-${artwork.artworkId || index}`
      }));
      return {
        ...image,
        results: normalisedResults,
        result: normalisedResults[normalisedResults.length - 1] || null,
        successCount: Math.max(image.successCount || 0, normalisedResults.length)
      };
    })
  };
}

function saveBatchDraft(draft) {
  wx.setStorageSync(BATCH_DRAFT_STORAGE_KEY, { ...draft, updatedAt: Date.now() });
}

// 订阅授权必须发生在用户点击“生成全部”这一交互中。真正的完成通知由服务端队列在批次完成后发送。
function requestCompletionNotice() {
  if (!COMPLETION_NOTICE_TEMPLATE_ID || !wx.requestSubscribeMessage) return Promise.resolve(false);
  return wx.requestSubscribeMessage({ tmplIds: [COMPLETION_NOTICE_TEMPLATE_ID] })
    .then((result) => result[COMPLETION_NOTICE_TEMPLATE_ID] === 'accept')
    .catch(() => false);
}

module.exports = {
  getStyles,
  getUser,
  bindPhone,
  createArtwork,
  listArtworks,
  getArtwork,
  deleteArtwork,
  createOrder,
  listOrders,
  getPaidBatch,
  getPostcardCandidates,
  savePostcardSelection,
  listAdminOrders,
  updateOrder,
  sendFulfillmentEmail,
  getHistory,
  saveArtwork,
  clearDemoHistory,
  getBatchDraft,
  saveBatchDraft,
  requestCompletionNotice
};
