const cloud = require('wx-server-sdk');
const https = require('https');
const Jimp = require('jimp');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const $ = db.command.aggregate;

const TRIAL_QUOTA = 2;
const EXPIRE_DAYS = 30;
const PAID_BATCH_SUCCESSES_PER_IMAGE = 2;
const PRODUCTS = {
  // 仅解锁当前原图的两次生成结果，不创建后续照片创作权益。
  hd_download_pair: { amount: 199, name: '本次双图 2K 高清下载', needsAddress: false, fulfillmentMode: 'none', paidBatchImageQuota: 0 },
  digital_batch_10: { amount: 1990, name: '高清电子作品套餐', needsAddress: false, fulfillmentMode: 'none', paidBatchImageQuota: 10 },
  postcard_batch_9: { amount: 3190, name: '实体纪念套装', needsAddress: true, fulfillmentMode: 'manual_or_email', paidBatchImageQuota: 9 }
};
const WANX_MODEL = 'wan2.7-image';
// 首页和定价页使用的公开 UI 素材。文件保持私有读，由云函数按需签发短期访问链接。
const STATIC_ASSETS = {
  homeHero: 'cloud://cloud1-d2gyif1dgd2d9cd14.636c-cloud1-d2gyif1dgd2d9cd14-1302642200/travel-journal.png',
  framePortrait: 'cloud://cloud1-d2gyif1dgd2d9cd14.636c-cloud1-d2gyif1dgd2d9cd14-1302642200/frame-portrait.png',
  frameLandscape: 'cloud://cloud1-d2gyif1dgd2d9cd14.636c-cloud1-d2gyif1dgd2d9cd14-1302642200/frame-landscape.png',
  brandLogo: 'cloud://cloud1-d2gyif1dgd2d9cd14.636c-cloud1-d2gyif1dgd2d9cd14-1302642200/youji-custom-logo.png'
};

// 提示词仅在受控服务端保存。上线后可在 styles 集合中维护同名字段覆盖这些默认值。
const DEFAULT_STYLES = [
  { styleId: 'soft-film', styleName: '柔光胶片', category: '人像', prompt: 'Transform the reference photo into a warm soft-film portrait. Preserve the person identity, pose and composition. Natural skin texture, gentle grain, soft light, no text, no watermark.' },
  { styleId: 'watercolor', styleName: '水彩手绘', category: '艺术', prompt: 'Transform the reference photo into a delicate hand-painted watercolor illustration. Preserve the subject identity and composition. Paper texture, refined color washes, no text, no watermark.' },
  { styleId: 'storybook', styleName: '童话绘本', category: '艺术', prompt: 'Transform the reference photo into a premium storybook illustration. Preserve the main subject identity and composition. Warm cinematic light, painterly details, no text, no watermark.' },
  { styleId: 'city-night', styleName: '都市夜色', category: '氛围', prompt: 'Transform the reference photo into a sophisticated urban night portrait. Preserve identity, pose and framing. Cinematic city lights, polished editorial photography, no text, no watermark.' }
];

function now() { return new Date(); }
function expireAt() { return new Date(Date.now() + EXPIRE_DAYS * 24 * 60 * 60 * 1000); }
function businessError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function requestJson(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = https.request({
      protocol: target.protocol,
      hostname: target.hostname,
      path: `${target.pathname}${target.search}`,
      method,
      headers
    }, (res) => {
      let output = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { output += chunk; });
      res.on('end', () => {
        let data;
        try { data = JSON.parse(output || '{}'); } catch (error) { return reject(businessError('UPSTREAM_INVALID_RESPONSE', '生成服务返回异常')); }
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(businessError('UPSTREAM_REQUEST_FAILED', data.msg || data.message || '生成服务请求失败'));
        resolve(data);
      });
    });
    req.on('error', () => reject(businessError('UPSTREAM_UNAVAILABLE', '生成服务暂不可用，请稍后重试')));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function getConfig(name) {
  // 云函数环境变量由控制台设置，永不下发到小程序。
  return process.env[name] || '';
}

// 当前项目还没有接入微信支付。为方便真机调试，默认把订单按“模拟付款成功”处理，
// 但生产环境部署真实支付前必须将 PAYMENT_MODE 设置为 wechat。
// 只有服务端决定是否模拟成功，客户端不能伪造已付款状态。
function useMockPaymentSuccess() {
  return (getConfig('PAYMENT_MODE') || 'mock_success') === 'mock_success';
}

function dashScopeBaseUrl() {
  return getConfig('DASHSCOPE_API_BASE_URL').replace(/\/$/, '');
}

function wanxGenerationUrl() {
  const baseUrl = dashScopeBaseUrl();
  return baseUrl ? `${baseUrl}/services/aigc/image-generation/generation` : '';
}

function wanxTaskUrl(taskId) {
  const baseUrl = dashScopeBaseUrl();
  return baseUrl ? `${baseUrl}/tasks/${encodeURIComponent(taskId)}` : '';
}

function wanxHeaders() {
  return { Authorization: `Bearer ${getConfig('DASHSCOPE_API_KEY')}` };
}

function isAdmin(openid) {
  return getConfig('ADMIN_OPENIDS').split(',').map((item) => item.trim()).filter(Boolean).includes(openid);
}

async function getStaticAssetUrls(assetKeys) {
  const keys = Array.isArray(assetKeys) && assetKeys.length
    ? assetKeys.filter((key) => Object.prototype.hasOwnProperty.call(STATIC_ASSETS, key))
    : Object.keys(STATIC_ASSETS);
  if (!keys.length) throw businessError('INVALID_STATIC_ASSET', '未指定有效的静态图片');
  const response = await cloud.getTempFileURL({ fileList: keys.map((key) => STATIC_ASSETS[key]) });
  const urls = (response.fileList || []).reduce((result, item) => {
    if (item.fileID && item.tempFileURL) result[item.fileID] = item.tempFileURL;
    return result;
  }, {});
  const assets = keys.reduce((result, key) => {
    result[key] = urls[STATIC_ASSETS[key]] || '';
    return result;
  }, {});
  const missing = Object.keys(assets).filter((key) => !assets[key]);
  if (missing.length) throw businessError('STATIC_ASSET_UNAVAILABLE', `静态图片暂不可读取：${missing.join('、')}`);
  return { assets };
}

async function ensureUser(openid) {
  const existing = await db.collection('users').where({ openid }).limit(1).get();
  if (existing.data.length) return existing.data[0];
  const user = {
    openid,
    trial_success_count: 0,
    trial_reserved_count: 0,
    trial_quota: TRIAL_QUOTA,
    phone_bound_at: null,
    created_at: now(),
    updated_at: now()
  };
  const created = await db.collection('users').add({ data: user });
  return { ...user, _id: created._id };
}

async function getStyles() {
  const stored = await db.collection('styles').where({ enabled: _.neq(false) }).get();
  const list = stored.data.length ? stored.data : DEFAULT_STYLES;
  return list.map(({ styleId, style_id, styleName, style_name, styleCover, style_cover, category, enabled }) => ({
    styleId: styleId || style_id,
    styleName: styleName || style_name,
    styleCover: styleCover || style_cover || '',
    category: category || '热门',
    enabled: enabled !== false
  }));
}

async function getStyle(styleId) {
  const current = await db.collection('styles').where({ styleId }).limit(1).get();
  if (current.data.length) return current.data[0];
  const legacy = await db.collection('styles').where({ style_id: styleId }).limit(1).get();
  if (legacy.data.length) return legacy.data[0];
  return DEFAULT_STYLES.find((style) => style.styleId === styleId) || null;
}

async function getPaidEntitlement(openid, orderId) {
  const order = await db.collection('orders').doc(orderId).get().catch(() => null);
  if (!order || !order.data || order.data.user_id !== openid || order.data.status !== 'paid') throw businessError('PAID_BATCH_REQUIRED', '请先完成套餐支付后再创作 10 张照片');
  const entitlement = await db.collection('entitlements').where({ owner_openid: openid, order_id: orderId, scope: 'paid_batch' }).limit(1).get();
  if (!entitlement.data.length || entitlement.data[0].expires_at < now()) throw businessError('PAID_BATCH_REQUIRED', '该套餐创作权益已失效');
  return { order: order.data, entitlement: entitlement.data[0] };
}

async function getPaidBatch(openid, orderId) {
  const { order, entitlement } = await getPaidEntitlement(openid, orderId);
  if (!order.paid_batch_image_quota) throw businessError('PAID_BATCH_REQUIRED', '该订单不含后续照片创作权益');
  const uploads = await db.collection('uploads').where({ owner_openid: openid, paid_order_id: orderId }).count();
  return {
    orderId,
    productId: order.product_id,
    imageQuota: entitlement.image_quota,
    successesPerImage: entitlement.successes_per_image,
    uploadedCount: uploads.total
  };
}

async function registerUpload(openid, fileId, paidOrderId) {
  if (!fileId || typeof fileId !== 'string') throw businessError('INVALID_UPLOAD', '请选择有效图片');
  await ensureUser(openid);
  if (paidOrderId) {
    const { entitlement } = await getPaidEntitlement(openid, paidOrderId);
    const slotCount = await db.collection('uploads').where({ owner_openid: openid, paid_order_id: paidOrderId }).count();
    if (slotCount.total >= entitlement.image_quota) throw businessError('PAID_BATCH_FULL', '这批套餐照片已全部上传');
  }
  const record = {
    owner_openid: openid,
    file_id: fileId,
    review_status: 'provider_pending',
    success_generation_count: 0,
    paid_order_id: paidOrderId || '',
    paid_success_generation_count: 0,
    paid_reserved_generation_count: 0,
    expires_at: expireAt(),
    created_at: now()
  };
  const result = await db.collection('uploads').add({ data: record });
  return { uploadId: result._id, expiresAt: record.expires_at };
}

function providerMessage(response, fallback) {
  return response && (response.message || response.msg || (response.error && response.error.message)) || fallback;
}

function download(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(download(res.headers.location));
      if (res.statusCode !== 200) return reject(new Error('无法下载生成图片'));
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

async function watermarkPreview(buffer) {
  const image = await Jimp.read(buffer);
  image.scaleToFit(900, 900).quality(80);
  const font = await Jimp.loadFont(Jimp.FONT_SANS_32_WHITE);
  const text = '拾光画廊 · 预览';
  const x = Math.max(20, image.bitmap.width - Jimp.measureText(font, text) - 24);
  const y = Math.max(20, image.bitmap.height - 58);
  image.print(font, x + 2, y + 2, { text, alignmentX: Jimp.HORIZONTAL_ALIGN_RIGHT }, image.bitmap.width - x - 4, 40);
  image.print(font, x, y, { text, alignmentX: Jimp.HORIZONTAL_ALIGN_RIGHT }, image.bitmap.width - x - 4, 40);
  return image.getBufferAsync(Jimp.MIME_JPEG);
}

async function markGenerationFailed(job, message) {
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latest.data.quota_released) return;
    if (job.quota_source === 'paid') {
      await transaction.collection('uploads').doc(job.upload_id).update({ data: { paid_reserved_generation_count: _.inc(-1), updated_at: now() } });
    } else {
      const users = await transaction.collection('users').where({ openid: job.owner_openid }).limit(1).get();
      if (users.data.length) await transaction.collection('users').doc(users.data[0]._id).update({ data: { trial_reserved_count: _.inc(-1), updated_at: now() } });
    }
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { status: 'failed', quota_released: true, error_code: 'GENERATION_FAILED', error_message: message || '生成服务未能完成任务', updated_at: now() } });
  });
}

async function markGenerationSucceeded(job, outputUrl) {
  const original = await download(outputUrl);
  const preview = await watermarkPreview(original);
  const filePrefix = `artworks/${job.owner_openid}/${job._id}`;
  const [hd, low] = await Promise.all([
    cloud.uploadFile({ cloudPath: `${filePrefix}/hd.png`, fileContent: original }),
    cloud.uploadFile({ cloudPath: `${filePrefix}/preview.jpg`, fileContent: preview })
  ]);
  const created = await db.collection('artworks').add({ data: {
    owner_openid: job.owner_openid,
    upload_id: job.upload_id,
    style_id: job.style_id,
    style_name: job.style_name || '',
    watermarked_preview_file_id: low.fileID,
    hd_file_id: hd.fileID,
    hd_unlock_status: job.quota_source === 'paid' ? 'unlocked' : 'locked',
    expires_at: expireAt(),
    created_at: now()
  } });
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latest.data.quota_released) return;
    if (job.quota_source === 'paid') {
      await transaction.collection('uploads').doc(job.upload_id).update({ data: { paid_reserved_generation_count: _.inc(-1), paid_success_generation_count: _.inc(1), updated_at: now() } });
    } else {
      const users = await transaction.collection('users').where({ openid: job.owner_openid }).limit(1).get();
      if (users.data.length) await transaction.collection('users').doc(users.data[0]._id).update({ data: { trial_reserved_count: _.inc(-1), trial_success_count: _.inc(1), updated_at: now() } });
    }
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { status: 'success', quota_released: true, artwork_id: created._id, updated_at: now() } });
  });
}

async function reserveTrial(userId) {
  return db.runTransaction(async (transaction) => {
    const user = await transaction.collection('users').doc(userId).get();
    const total = (user.data.trial_success_count || 0) + (user.data.trial_reserved_count || 0);
    if (total >= (user.data.trial_quota || TRIAL_QUOTA)) throw businessError('TRIAL_QUOTA_EXCEEDED', '两次免费创作额度已用完，请选择作品下单后继续创作');
    await transaction.collection('users').doc(userId).update({
      data: { trial_reserved_count: _.inc(1), updated_at: now() }
    });
  });
}

async function reservePaidUpload(uploadId, orderId, openid) {
  await db.runTransaction(async (transaction) => {
    const upload = await transaction.collection('uploads').doc(uploadId).get();
    if (upload.data.owner_openid !== openid || upload.data.paid_order_id !== orderId) throw businessError('PAID_UPLOAD_NOT_FOUND', '该照片不属于当前套餐');
    const total = (upload.data.paid_success_generation_count || 0) + (upload.data.paid_reserved_generation_count || 0);
    if (total >= PAID_BATCH_SUCCESSES_PER_IMAGE) throw businessError('IMAGE_QUOTA_EXCEEDED', '这张照片的两次成功生成额度已用完');
    await transaction.collection('uploads').doc(uploadId).update({ data: { paid_reserved_generation_count: _.inc(1), updated_at: now() } });
  });
}

async function releaseTrialForJob(job, succeeded) {
  const users = await db.collection('users').where({ openid: job.owner_openid }).limit(1).get();
  if (!users.data.length) return;
  const user = users.data[0];
  await db.runTransaction(async (transaction) => {
    const latestJob = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latestJob.data.quota_released) return;
    const update = { trial_reserved_count: _.inc(-1), updated_at: now() };
    if (succeeded && job.quota_source === 'trial') update.trial_success_count = _.inc(1);
    await transaction.collection('users').doc(user._id).update({ data: update });
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { quota_released: true, updated_at: now() } });
  });
}

async function releasePaidQuotaForJob(job, succeeded) {
  await db.runTransaction(async (transaction) => {
    const latestJob = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latestJob.data.quota_released) return;
    const upload = await transaction.collection('uploads').doc(job.upload_id).get();
    const changes = { paid_reserved_generation_count: _.inc(-1), updated_at: now() };
    if (succeeded) changes.paid_success_generation_count = _.inc(1);
    await transaction.collection('uploads').doc(job.upload_id).update({ data: changes });
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { quota_released: true, updated_at: now() } });
  });
}

async function createArtwork(openid, { uploadId, styleId, idempotencyKey, aspectRatio, paidOrderId }) {
  if (!uploadId || !styleId || !idempotencyKey) throw businessError('INVALID_REQUEST', '生成参数不完整');
  if (!['3:4', '4:3'].includes(aspectRatio)) throw businessError('INVALID_ASPECT_RATIO', '图片比例仅支持 3:4 或 4:3');
  const user = await ensureUser(openid);
  if (!user.phone_bound_at) throw businessError('PHONE_REQUIRED', '请先绑定手机号后再开始创作');

  const duplicate = await db.collection('generation_jobs').where({ owner_openid: openid, idempotency_key: idempotencyKey }).limit(1).get();
  if (duplicate.data.length) return { jobId: duplicate.data[0]._id, status: duplicate.data[0].status };
  const upload = await db.collection('uploads').doc(uploadId).get().catch(() => null);
  if (!upload || !upload.data || upload.data.owner_openid !== openid || upload.data.expires_at < now()) throw businessError('UPLOAD_NOT_FOUND', '图片已失效，请重新上传');
  if (paidOrderId) await getPaidEntitlement(openid, paidOrderId);
  const style = await getStyle(styleId);
  if (!style || style.enabled === false) throw businessError('STYLE_NOT_FOUND', '该画风暂不可用');

  const quotaSource = paidOrderId ? 'paid' : 'trial';
  if (paidOrderId) await reservePaidUpload(uploadId, paidOrderId, openid);
  else await reserveTrial(user._id);
  let jobId = '';
  try {
    const temp = await cloud.getTempFileURL({ fileList: [upload.data.file_id] });
    const sourceUrl = temp.fileList && temp.fileList[0] && temp.fileList[0].tempFileURL;
    if (!sourceUrl) throw businessError('UPLOAD_URL_FAILED', '图片暂不可读取，请重新上传');
    const generationUrl = wanxGenerationUrl();
    if (!getConfig('DASHSCOPE_API_KEY') || !generationUrl) throw businessError('GENERATION_NOT_CONFIGURED', '百炼图像生成服务尚未配置，请联系运营人员');
    const jobRecord = {
      owner_openid: openid,
      upload_id: uploadId,
      style_id: styleId,
      style_name: style.styleName || style.style_name || '',
      idempotency_key: idempotencyKey,
      quota_source: quotaSource,
      generation_cost: Number(getConfig('WANX_GENERATION_COST') || 0),
      product_context_id: paidOrderId || 'postcard-10',
      aspect_ratio: aspectRatio,
      status: 'submitting',
      quota_released: false,
      expires_at: expireAt(),
      created_at: now(),
      updated_at: now()
    };
    const created = await db.collection('generation_jobs').add({ data: jobRecord });
    jobId = created._id;
    const result = await requestJson(generationUrl, {
      method: 'POST',
      headers: { ...wanxHeaders(), 'Content-Type': 'application/json', 'X-DashScope-Async': 'enable' },
      body: {
        model: WANX_MODEL,
        input: {
          messages: [{
            role: 'user',
            content: [{ image: sourceUrl }, { text: style.prompt }]
          }]
        },
        parameters: { size: '2K', n: 1, watermark: false }
      }
    });
    const taskId = result.output && result.output.task_id;
    if (!taskId) throw businessError('UPSTREAM_INVALID_RESPONSE', providerMessage(result, '百炼生成任务创建失败'));
    await db.collection('generation_jobs').doc(jobId).update({ data: { status: 'generating', bailian_task_id: taskId, bailian_model: WANX_MODEL, updated_at: now() } });
    return { jobId, status: 'generating' };
  } catch (error) {
    if (jobId) await db.collection('generation_jobs').doc(jobId).update({ data: { status: 'failed', error_code: error.code || 'GENERATION_FAILED', error_message: error.message, updated_at: now() } });
    // 任务未真正发出或创建失败时立即释放预留额度。
    if (jobId && quotaSource === 'paid') await releasePaidQuotaForJob({ _id: jobId, upload_id: uploadId }, false);
    else if (jobId) await releaseTrialForJob({ _id: jobId, owner_openid: openid, quota_source: 'trial' }, false);
    else if (quotaSource === 'paid') await db.collection('uploads').doc(uploadId).update({ data: { paid_reserved_generation_count: _.inc(-1), updated_at: now() } });
    else await db.collection('users').doc(user._id).update({ data: { trial_reserved_count: _.inc(-1), updated_at: now() } });
    throw error;
  }
}

async function getGenerationStatus(openid, jobId) {
  const job = await db.collection('generation_jobs').doc(jobId).get().catch(() => null);
  if (!job || !job.data || job.data.owner_openid !== openid) throw businessError('JOB_NOT_FOUND', '未找到生成任务');
  const record = job.data;
  if (record.status === 'success') {
    const artwork = await db.collection('artworks').doc(record.artwork_id).get();
    const preview = await cloud.getTempFileURL({ fileList: [artwork.data.watermarked_preview_file_id] });
    return { jobId, status: 'success', artworkId: artwork.data._id, previewUrl: preview.fileList[0].tempFileURL, remainingGenerations: Math.max(0, TRIAL_QUOTA - 1) };
  }
  if (record.status === 'failed') return { jobId, status: 'failed', errorCode: record.error_code, message: record.error_message || '生成失败，请重试' };
  if (record.bailian_task_id) {
    const detail = await requestJson(wanxTaskUrl(record.bailian_task_id), { headers: wanxHeaders() });
    if (detail.code) {
      await markGenerationFailed(record, providerMessage(detail, '百炼任务查询失败'));
      return { jobId, status: 'failed', errorCode: 'GENERATION_FAILED', message: providerMessage(detail, '生成失败，请重试') };
    }
    const output = detail.output || {};
    if (output.task_status === 'SUCCEEDED') {
      const choice = (output.choices || [])[0];
      const content = choice && choice.message && choice.message.content || [];
      const image = content.find((item) => item.image);
      if (!image || !image.image) {
        await markGenerationFailed(record, '百炼未返回生成图片');
      } else {
        await markGenerationSucceeded(record, image.image);
      }
      return getGenerationStatus(openid, jobId);
    }
    if (['FAILED', 'CANCELED', 'UNKNOWN'].includes(output.task_status)) {
      await markGenerationFailed(record, providerMessage(detail, '百炼生成任务未能完成'));
      return { jobId, status: 'failed', errorCode: 'GENERATION_FAILED', message: providerMessage(detail, '生成失败，请重试') };
    }
  }
  if (!record.bailian_task_id && ['submitting', 'generating'].includes(record.status)) {
    await markGenerationFailed(record, '该生成任务使用的旧服务已停用，请重新生成');
    return { jobId, status: 'failed', errorCode: 'GENERATION_SERVICE_RETIRED', message: '该生成任务使用的旧服务已停用，请重新生成' };
  }
  return { jobId, status: record.status || 'generating' };
}

async function listArtworks(openid) {
  const result = await db.collection('artworks').where({ owner_openid: openid, expires_at: _.gt(now()) }).orderBy('created_at', 'desc').limit(50).get();
  const list = await Promise.all(result.data.map(async (artwork) => {
    const preview = await cloud.getTempFileURL({ fileList: [artwork.watermarked_preview_file_id] });
    return { artworkId: artwork._id, styleName: artwork.style_name, previewUrl: preview.fileList[0].tempFileURL, createdAt: artwork.created_at, expiresAt: artwork.expires_at, paid: artwork.hd_unlock_status === 'unlocked' };
  }));
  return { artworks: list };
}

async function getArtwork(openid, artworkId) {
  const result = await db.collection('artworks').doc(artworkId).get().catch(() => null);
  if (!result || !result.data || result.data.owner_openid !== openid) throw businessError('ARTWORK_NOT_FOUND', '未找到作品');
  const artwork = result.data;
  const preview = await cloud.getTempFileURL({ fileList: [artwork.watermarked_preview_file_id] });
  const response = { artworkId: artwork._id, styleName: artwork.style_name, previewUrl: preview.fileList[0].tempFileURL, paid: artwork.hd_unlock_status === 'unlocked' };
  if (response.paid) {
    const hd = await cloud.getTempFileURL({ fileList: [artwork.hd_file_id] });
    response.hdUrl = hd.fileList[0].tempFileURL;
  }
  return response;
}

async function postcardCandidates(openid, orderId) {
  const order = await db.collection('orders').doc(orderId).get().catch(() => null);
  if (!order || !order.data || order.data.user_id !== openid || order.data.product_id !== 'postcard_batch_9' || order.data.status !== 'paid') throw businessError('POSTCARD_SELECTION_NOT_AVAILABLE', '该订单暂不能选择明信片');
  const seed = await db.collection('artworks').doc(order.data.artwork_id).get();
  const paidUploads = await db.collection('uploads').where({ owner_openid: openid, paid_order_id: orderId }).orderBy('created_at', 'asc').get();
  if (paidUploads.data.length !== 9 || paidUploads.data.some((item) => (item.paid_success_generation_count || 0) < 1)) throw businessError('PAID_BATCH_INCOMPLETE', '请先让 9 张新照片各完成至少一次成功生成后再选印');
  const uploadIds = [seed.data.upload_id].concat(paidUploads.data.map((item) => item._id));
  const artworks = await db.collection('artworks').where({ owner_openid: openid, upload_id: _.in(uploadIds), hd_unlock_status: 'unlocked' }).get();
  const groups = await Promise.all(uploadIds.map(async (uploadId, index) => {
    const options = artworks.data.filter((item) => item.upload_id === uploadId);
    if (!options.length) throw businessError('PAID_BATCH_INCOMPLETE', '每张照片至少需要完成一次成功生成后才能选印');
    const urls = await cloud.getTempFileURL({ fileList: options.map((item) => item.watermarked_preview_file_id) });
    return {
      uploadId,
      label: index === 0 ? '本次首次作品' : `新照片 ${index}`,
      artworks: options.map((item, optionIndex) => ({ artworkId: item._id, previewUrl: urls.fileList[optionIndex].tempFileURL, styleName: item.style_name }))
    };
  }));
  return { groups, selectedArtworkIds: order.data.postcard_artwork_ids || [] };
}

async function savePostcardSelection(openid, orderId, artworkIds) {
  if (!Array.isArray(artworkIds) || artworkIds.length !== 10 || new Set(artworkIds).size !== 10) throw businessError('POSTCARD_SELECTION_INVALID', '请选择 10 张不同作品');
  const candidates = await postcardCandidates(openid, orderId);
  const validIds = new Set(candidates.groups.flatMap((group) => group.artworks.map((item) => item.artworkId)));
  if (artworkIds.some((id) => !validIds.has(id))) throw businessError('POSTCARD_SELECTION_INVALID', '选印作品与当前订单不匹配');
  const selectedByGroup = candidates.groups.map((group) => artworkIds.filter((id) => group.artworks.some((item) => item.artworkId === id)));
  if (selectedByGroup.some((selected) => selected.length !== 1)) throw businessError('POSTCARD_SELECTION_INVALID', '每张照片请选择 1 个作品印制');
  await db.collection('orders').doc(orderId).update({ data: { postcard_artwork_ids: artworkIds, postcard_selected_at: now(), fulfillment_status: 'fulfillment_pending', updated_at: now() } });
  return { ok: true };
}

async function deleteArtwork(openid, artworkId) {
  const artwork = await db.collection('artworks').doc(artworkId).get().catch(() => null);
  if (!artwork || !artwork.data || artwork.data.owner_openid !== openid) throw businessError('ARTWORK_NOT_FOUND', '作品不存在或无权删除');
  const orders = await db.collection('orders').where({ artwork_id: artworkId, user_id: openid }).limit(1).get();
  if (orders.data.length && !['pending_payment', 'refunded'].includes(orders.data[0].status)) throw businessError('ACTIVE_ORDER_EXISTS', '该作品已有履约中的订单，请联系客服处理删除请求');
  await cloud.deleteFile({ fileList: [artwork.data.watermarked_preview_file_id, artwork.data.hd_file_id].filter(Boolean) });
  await db.collection('artworks').doc(artworkId).remove();
  return { ok: true };
}

async function createOrder(openid, { artworkId, productId, address }) {
  const product = PRODUCTS[productId];
  if (!product) throw businessError('PRODUCT_NOT_FOUND', '该套餐暂不可购买');
  if (!artworkId) throw businessError('ARTWORK_NOT_FOUND', '请选择要解锁的作品');
  if (product.needsAddress && (!address || !address.userName || !address.telNumber || !address.provinceName || !address.cityName || !address.detailInfo)) throw businessError('ADDRESS_REQUIRED', '请填写完整收货地址');
  const artwork = await db.collection('artworks').doc(artworkId).get().catch(() => null);
  if (!artwork || artwork.data.owner_openid !== openid) throw businessError('ARTWORK_NOT_FOUND', '作品不存在或无权下单');
  const orderNo = `YG${Date.now()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const record = {
    order_no: orderNo,
    user_id: openid,
    product_id: productId,
    product_name: product.name,
    amount_paid: 0,
    amount_due: product.amount,
    currency: 'CNY',
    artwork_id: artworkId,
    fulfillment_mode: product.fulfillmentMode,
    fulfillment_status: 'pending_payment',
    supplier_order_no: '',
    shipping_address: product.needsAddress ? address : null,
    paid_batch_image_quota: product.paidBatchImageQuota,
    paid_batch_successes_per_image: PAID_BATCH_SUCCESSES_PER_IMAGE,
    status: 'pending_payment',
    created_at: now(),
    updated_at: now()
  };
  const created = await db.collection('orders').add({ data: record });
  if (useMockPaymentSuccess()) {
    await activatePaidOrder(created._id);
    return {
      orderId: created._id,
      orderNo,
      amount: product.amount,
      paymentConfigured: false,
      paymentStatus: 'paid',
      simulatedPayment: true
    };
  }
  // 真实支付模式下，订单必须等待已验签的支付回调激活。
  return { orderId: created._id, orderNo, amount: product.amount, paymentConfigured: false };
}

// 真实微信支付回调验签成功后，也必须复用本函数；客户端永远不能调用它。
async function activatePaidOrder(orderId) {
  const order = await db.collection('orders').doc(orderId).get();
  if (order.data.status === 'paid') return { order: order.data, alreadyActivated: true };
  const product = PRODUCTS[order.data.product_id];
  if (!product) throw businessError('PRODUCT_NOT_FOUND', '订单商品无效');
  const entitlement = {
    owner_openid: order.data.user_id,
    order_id: orderId,
    scope: 'paid_batch',
    image_quota: product.paidBatchImageQuota,
    successes_per_image: PAID_BATCH_SUCCESSES_PER_IMAGE,
    expires_at: expireAt(),
    created_at: now()
  };
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.collection('orders').doc(orderId).get();
    if (latest.data.status === 'paid') return;
    await transaction.collection('orders').doc(orderId).update({
      data: {
        amount_paid: latest.data.amount_due,
        status: 'paid',
        fulfillment_status: product.needsAddress ? 'fulfillment_pending' : 'paid',
        paid_at: now(),
        updated_at: now()
      }
    });
    await transaction.collection('artworks').doc(latest.data.artwork_id).update({ data: { hd_unlock_status: 'unlocked' } });
    if (product.paidBatchImageQuota) await transaction.collection('entitlements').add({ data: entitlement });
  });
  // 同一张首图的所有预览结果都属于本次电子作品套餐，不只解锁下单时点选的那一张。
  const seedArtwork = await db.collection('artworks').doc(order.data.artwork_id).get();
  await db.collection('artworks').where({ owner_openid: order.data.user_id, upload_id: seedArtwork.data.upload_id }).update({ data: { hd_unlock_status: 'unlocked' } });
  return { order: { ...order.data, status: 'paid' }, alreadyActivated: false };
}

async function listOrders(openid) {
  const result = await db.collection('orders').where({ user_id: openid }).orderBy('created_at', 'desc').limit(50).get();
  const orders = await Promise.all(result.data.map(async (item) => {
    const uploads = item.status === 'paid' ? await db.collection('uploads').where({ owner_openid: openid, paid_order_id: item._id }).get() : { data: [] };
    return { orderId: item._id, productId: item.product_id, productName: item.product_name, amount: item.amount_due, status: item.status, fulfillmentStatus: item.fulfillment_status, batchReady: item.status === 'paid' && Boolean(item.paid_batch_image_quota), batchImageQuota: item.paid_batch_image_quota || 0, batchUploadedCount: uploads.data.length, postcardSelectionReady: item.status === 'paid' && item.product_id === 'postcard_batch_9' && uploads.data.length === 9 && uploads.data.every((upload) => (upload.paid_success_generation_count || 0) >= 1), createdAt: item.created_at };
  }));
  return { orders };
}

async function adminOrders(openid) {
  if (!isAdmin(openid)) throw businessError('FORBIDDEN', '无运营权限');
  const result = await db.collection('orders').orderBy('created_at', 'desc').limit(100).get();
  return { orders: result.data };
}

async function updateOrder(openid, { orderId, status, supplierOrderNo, note }) {
  if (!isAdmin(openid)) throw businessError('FORBIDDEN', '无运营权限');
  const allowed = ['pending_payment', 'paid', 'fulfillment_pending', 'emailed', 'manual_processing', 'shipped', 'exception', 'refunded'];
  if (!allowed.includes(status)) throw businessError('INVALID_ORDER_STATUS', '不支持的订单状态');
  if (status === 'paid') {
    await activatePaidOrder(orderId);
    return { ok: true };
  }
  await db.collection('orders').doc(orderId).update({ data: { status, fulfillment_status: status, supplier_order_no: supplierOrderNo || '', operator_note: note || '', updated_at: now() } });
  return { ok: true };
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  try {
    switch (event.action) {
      case 'getStaticAssetUrls': return getStaticAssetUrls(event.assetKeys);
      case 'getStyles': return { styles: await getStyles() };
      case 'getUser': { const user = await ensureUser(OPENID); return { phoneBound: Boolean(user.phone_bound_at), trialRemaining: Math.max(0, (user.trial_quota || TRIAL_QUOTA) - (user.trial_success_count || 0) - (user.trial_reserved_count || 0)) }; }
      case 'bindPhone': {
        if (!event.code) throw businessError('PHONE_CODE_REQUIRED', '手机号授权已取消');
        const response = await cloud.openapi.phonenumber.getPhoneNumber({ code: event.code });
        const phone = response.phoneInfo && response.phoneInfo.purePhoneNumber;
        if (!phone) throw businessError('PHONE_BIND_FAILED', '手机号绑定失败');
        const user = await ensureUser(OPENID);
        await db.collection('users').doc(user._id).update({ data: { phone, phone_bound_at: now(), updated_at: now() } });
        return { phoneBound: true };
      }
      case 'registerUpload': return registerUpload(OPENID, event.fileId, event.paidOrderId);
      case 'createArtwork': return createArtwork(OPENID, event);
      case 'getGenerationStatus': return getGenerationStatus(OPENID, event.jobId);
      case 'getPaidBatch': return getPaidBatch(OPENID, event.orderId);
      case 'listArtworks': return listArtworks(OPENID);
      case 'getArtwork': return getArtwork(OPENID, event.artworkId);
      case 'postcardCandidates': return postcardCandidates(OPENID, event.orderId);
      case 'savePostcardSelection': return savePostcardSelection(OPENID, event.orderId, event.artworkIds);
      case 'deleteArtwork': return deleteArtwork(OPENID, event.artworkId);
      case 'createOrder': return createOrder(OPENID, event);
      case 'listOrders': return listOrders(OPENID);
      case 'adminOrders': return adminOrders(OPENID);
      case 'updateOrder': return updateOrder(OPENID, event);
      default: throw businessError('UNKNOWN_ACTION', '不支持的请求');
    }
  } catch (error) {
    return { error: { code: error.code || 'INTERNAL_ERROR', message: error.message || '服务暂不可用，请稍后重试' } };
  }
};
