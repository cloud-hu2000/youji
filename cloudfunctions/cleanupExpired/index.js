const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

async function removeFiles(ids) {
  const valid = ids.filter(Boolean);
  if (valid.length) await cloud.deleteFile({ fileList: valid });
}

// 每日定时触发。只删除到期图片资源，订单、退款与操作审计继续保留。
exports.main = async () => {
  const cutoff = new Date();
  const [uploads, artworks] = await Promise.all([
    db.collection('uploads').where({ expires_at: _.lt(cutoff) }).limit(100).get(),
    db.collection('artworks').where({ expires_at: _.lt(cutoff) }).limit(100).get()
  ]);
  await removeFiles(uploads.data.map((item) => item.file_id));
  await removeFiles(artworks.data.flatMap((item) => [item.watermarked_preview_file_id, item.hd_file_id]));
  await Promise.all([
    ...uploads.data.map((item) => db.collection('uploads').doc(item._id).remove()),
    ...artworks.data.map((item) => db.collection('artworks').doc(item._id).remove())
  ]);
  return { deletedUploads: uploads.data.length, deletedArtworks: artworks.data.length };
};
