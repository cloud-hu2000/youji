const cloud = require('wx-server-sdk');
const archiver = require('archiver');
const nodemailer = require('nodemailer');
const { PassThrough } = require('stream');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function admins() {
  return (process.env.ADMIN_OPENIDS || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function makeZip(files) {
  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    const chunks = [];
    output.on('data', (chunk) => chunks.push(chunk));
    output.on('end', () => resolve(Buffer.concat(chunks)));
    output.on('error', reject);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', reject);
    archive.pipe(output);
    files.forEach((file) => archive.append(file.content, { name: file.filename }));
    archive.finalize();
  });
}

function addressText(address) {
  return `${address.provinceName || ''}${address.cityName || ''}${address.countyName || ''}${address.detailInfo || ''}`;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  if (!admins().includes(OPENID)) throw new Error('无运营权限');
  if (!process.env.SUPPLIER_EMAIL || !process.env.GMAIL_APP_PASSWORD) throw new Error('邮件履约尚未配置');
  const order = await db.collection('orders').doc(event.orderId).get();
  if (order.data.product_id !== 'postcard_batch_9') throw new Error('该订单不含实体明信片');
  if (!['paid', 'fulfillment_pending', 'manual_processing'].includes(order.data.status)) throw new Error('仅已付款订单可邮件发单');
  const artworkIds = order.data.postcard_artwork_ids || [];
  if (artworkIds.length !== 10) throw new Error('用户尚未选定 10 张不同明信片');
  const artworks = await Promise.all(artworkIds.map((id) => db.collection('artworks').doc(id).get()));
  const files = await Promise.all(artworks.map(async (artwork, index) => {
    const downloaded = await cloud.downloadFile({ fileID: artwork.data.hd_file_id });
    return { filename: `${String(index + 1).padStart(2, '0')}-${order.data.order_no}.png`, content: downloaded.fileContent };
  }));
  const zip = await makeZip(files);
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER || 'cloudhu2000@gmail.com', pass: process.env.GMAIL_APP_PASSWORD }
  });
  const address = order.data.shipping_address;
  await transporter.sendMail({
    from: process.env.GMAIL_USER || 'cloudhu2000@gmail.com',
    to: process.env.SUPPLIER_EMAIL,
    subject: `【拾光画廊】明信片发单 ${order.data.order_no}`,
    text: [
      `订单号：${order.data.order_no}`,
      '商品：10 张不同图案的 AI 定制明信片，10 × 15cm，包邮',
      `收件人：${address.userName}`,
      `电话：${address.telNumber}`,
      `地址：${addressText(address)}`,
      'ZIP 内按 01 至 10 排列 10 张不同印刷文件；明信片背面保持空白。请处理后在运营订单列表回填状态与供应商单号。'
    ].join('\n'),
    attachments: [{ filename: `${order.data.order_no}.zip`, content: zip, contentType: 'application/zip' }]
  });
  await db.collection('orders').doc(order.data._id).update({ data: { status: 'emailed', fulfillment_status: 'emailed', fulfillment_email_sent_at: new Date(), updated_at: new Date() } });
  return { ok: true };
};
