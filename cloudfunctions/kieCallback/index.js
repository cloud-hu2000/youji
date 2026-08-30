const cloud = require('wx-server-sdk');
const https = require('https');
const Jimp = require('jimp');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const KIE_DETAIL_URL = 'https://api.kie.ai/api/v1/jobs/recordInfo';
const EXPIRE_DAYS = 30;

function requestJson(url, headers) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = https.request({ protocol: target.protocol, hostname: target.hostname, path: `${target.pathname}${target.search}`, method: 'GET', headers }, (res) => {
      let output = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { output += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(output || '{}')); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end();
  });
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

function expiry() { return new Date(Date.now() + EXPIRE_DAYS * 24 * 60 * 60 * 1000); }
function parseEvent(event) {
  if (event && typeof event.body === 'string') {
    try { return JSON.parse(event.body); } catch (error) { return {}; }
  }
  return event || {};
}

async function markFailed(job, message) {
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latest.data.quota_released) return;
    if (job.quota_source === 'paid') {
      await transaction.collection('uploads').doc(job.upload_id).update({ data: { paid_reserved_generation_count: _.inc(-1), updated_at: new Date() } });
    } else {
      const userResult = await transaction.collection('users').where({ openid: job.owner_openid }).limit(1).get();
      if (userResult.data.length) await transaction.collection('users').doc(userResult.data[0]._id).update({ data: { trial_reserved_count: _.inc(-1), updated_at: new Date() } });
    }
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { status: 'failed', quota_released: true, error_code: 'GENERATION_FAILED', error_message: message || '生成服务未能完成任务', updated_at: new Date() } });
  });
}

async function markSucceeded(job, outputUrl) {
  const original = await download(outputUrl);
  const preview = await watermarkPreview(original);
  const filePrefix = `artworks/${job.owner_openid}/${job._id}`;
  const [hd, low] = await Promise.all([
    cloud.uploadFile({ cloudPath: `${filePrefix}/hd.jpg`, fileContent: original }),
    cloud.uploadFile({ cloudPath: `${filePrefix}/preview.jpg`, fileContent: preview })
  ]);
  const artwork = {
    owner_openid: job.owner_openid,
    upload_id: job.upload_id,
    style_id: job.style_id,
    style_name: job.style_name || '',
    watermarked_preview_file_id: low.fileID,
    hd_file_id: hd.fileID,
    hd_unlock_status: job.quota_source === 'paid' ? 'unlocked' : 'locked',
    expires_at: expiry(),
    created_at: new Date()
  };
  const created = await db.collection('artworks').add({ data: artwork });
  await db.runTransaction(async (transaction) => {
    const latest = await transaction.collection('generation_jobs').doc(job._id).get();
    if (latest.data.quota_released) return;
    if (job.quota_source === 'paid') {
      await transaction.collection('uploads').doc(job.upload_id).update({ data: { paid_reserved_generation_count: _.inc(-1), paid_success_generation_count: _.inc(1), updated_at: new Date() } });
    } else {
      const userResult = await transaction.collection('users').where({ openid: job.owner_openid }).limit(1).get();
      if (userResult.data.length) await transaction.collection('users').doc(userResult.data[0]._id).update({ data: { trial_reserved_count: _.inc(-1), trial_success_count: _.inc(1), updated_at: new Date() } });
    }
    await transaction.collection('generation_jobs').doc(job._id).update({ data: { status: 'success', quota_released: true, artwork_id: created._id, updated_at: new Date() } });
  });
}

exports.main = async (event) => {
  const payload = parseEvent(event);
  const taskId = payload.taskId || payload.task_id || (payload.data && payload.data.taskId);
  if (!taskId) return { statusCode: 400, body: 'missing taskId' };
  const jobResult = await db.collection('generation_jobs').where({ kie_task_id: taskId }).limit(1).get();
  if (!jobResult.data.length) return { statusCode: 404, body: 'job not found' };
  const job = jobResult.data[0];
  if (['success', 'failed'].includes(job.status)) return { statusCode: 200, body: 'already handled' };
  try {
    const response = await requestJson(`${KIE_DETAIL_URL}?taskId=${encodeURIComponent(taskId)}`, { Authorization: `Bearer ${process.env.KIE_API_KEY}` });
    const detail = response.data || {};
    if (detail.state === 'success') {
      const result = JSON.parse(detail.resultJson || '{}');
      const outputUrl = (result.resultUrls || [])[0];
      if (!outputUrl) throw new Error('生成结果为空');
      await markSucceeded(job, outputUrl);
    } else if (detail.state === 'fail') {
      await markFailed(job, detail.failMsg);
    }
    return { statusCode: 200, body: 'ok' };
  } catch (error) {
    await markFailed(job, '生成结果处理失败，请重试');
    return { statusCode: 500, body: 'failed' };
  }
};
