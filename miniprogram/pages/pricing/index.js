const { resolveStaticAssets } = require('../../services/static-assets');

const FRAME_MOCKS = {
  portrait: {
    frameAssetKey: 'framePortrait',
    // 根据原图中透明相片槽的四个角标定（左上、右上、右下、左下）。
    aperture: [[0.2822, 0.265], [0.7461, 0.2611], [0.7461, 0.7077], [0.2666, 0.7051]]
  },
  landscape: {
    frameAssetKey: 'frameLandscape',
    // 横版相框右边和底边均有明显透视收缩；四角略向木框内侧延伸，避免透明槽露底。
    aperture: [[0.3275, 0.2119], [0.7682, 0.1973], [0.7422, 0.7539], [0.2897, 0.6895]]
  }
};

function loadCanvasImage(canvas, src) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    let retriedWithLocalPath = false;
    image.onload = () => resolve(image);
    image.onerror = () => {
      if (retriedWithLocalPath) {
        reject(new Error('Canvas image load failed'));
        return;
      }
      // Canvas 2D 可直接使用本地资源和多数临时 URL；仅失败时再转换为本地临时路径。
      retriedWithLocalPath = true;
      wx.getImageInfo({
        src,
        success: ({ path }) => { image.src = path; },
        fail: () => reject(new Error('Canvas image info unavailable'))
      });
    };
    image.src = src;
  });
}

function getCoverCrop(image, aperture) {
  const distance = (first, second) => Math.hypot(second[0] - first[0], second[1] - first[1]);
  const targetRatio = (distance(aperture[0], aperture[1]) + distance(aperture[3], aperture[2])) /
    (distance(aperture[0], aperture[3]) + distance(aperture[1], aperture[2]));
  const imageRatio = image.width / image.height;
  let sx = 0;
  let sy = 0;
  let sw = image.width;
  let sh = image.height;
  if (imageRatio > targetRatio) {
    sw = sh * targetRatio;
    sx = (image.width - sw) / 2;
  } else {
    sh = sw / targetRatio;
    sy = (image.height - sh) / 2;
  }
  return { sx, sy, sw, sh };
}

function projectToQuad(point, quad) {
  const [topLeft, topRight, bottomRight, bottomLeft] = quad;
  const dx1 = topRight[0] - bottomRight[0];
  const dx2 = bottomLeft[0] - bottomRight[0];
  const dx3 = topLeft[0] - topRight[0] + bottomRight[0] - bottomLeft[0];
  const dy1 = topRight[1] - bottomRight[1];
  const dy2 = bottomLeft[1] - bottomRight[1];
  const dy3 = topLeft[1] - topRight[1] + bottomRight[1] - bottomLeft[1];
  const denominator = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / denominator;
  const h = (dx1 * dy3 - dx3 * dy1) / denominator;
  const a = topRight[0] - topLeft[0] + g * topRight[0];
  const b = topRight[1] - topLeft[1] + g * topRight[1];
  const c = bottomLeft[0] - topLeft[0] + h * bottomLeft[0];
  const d = bottomLeft[1] - topLeft[1] + h * bottomLeft[1];
  const divisor = g * point[0] + h * point[1] + 1;
  return [(a * point[0] + c * point[1] + topLeft[0]) / divisor, (b * point[0] + d * point[1] + topLeft[1]) / divisor];
}

function drawProjectedTriangle(context, image, crop, source, target) {
  const [sourceA, sourceB, sourceC] = source;
  const [targetA, targetB, targetC] = target;
  const du1 = sourceB[0] - sourceA[0];
  const dv1 = sourceB[1] - sourceA[1];
  const du2 = sourceC[0] - sourceA[0];
  const dv2 = sourceC[1] - sourceA[1];
  const determinant = du1 * dv2 - du2 * dv1;
  const getTransformPart = (index) => {
    const delta1 = targetB[index] - targetA[index];
    const delta2 = targetC[index] - targetA[index];
    return [(delta1 * dv2 - delta2 * dv1) / determinant, (du1 * delta2 - du2 * delta1) / determinant];
  };
  const [a, c] = getTransformPart(0);
  const [b, d] = getTransformPart(1);
  const e = targetA[0] - a * sourceA[0] - c * sourceA[1];
  const f = targetA[1] - b * sourceA[0] - d * sourceA[1];

  context.save();
  context.beginPath();
  context.moveTo(targetA[0], targetA[1]);
  context.lineTo(targetB[0], targetB[1]);
  context.lineTo(targetC[0], targetC[1]);
  context.closePath();
  context.clip();
  context.setTransform(a, b, c, d, e, f);
  context.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 1, 1);
  context.restore();
}

function drawArtworkInAperture(context, image, crop, quad) {
  const subdivisions = 10;
  for (let row = 0; row < subdivisions; row += 1) {
    for (let column = 0; column < subdivisions; column += 1) {
      const u0 = column / subdivisions;
      const v0 = row / subdivisions;
      const u1 = (column + 1) / subdivisions;
      const v1 = (row + 1) / subdivisions;
      const sourceTopLeft = [u0, v0];
      const sourceTopRight = [u1, v0];
      const sourceBottomRight = [u1, v1];
      const sourceBottomLeft = [u0, v1];
      const targetTopLeft = projectToQuad(sourceTopLeft, quad);
      const targetTopRight = projectToQuad(sourceTopRight, quad);
      const targetBottomRight = projectToQuad(sourceBottomRight, quad);
      const targetBottomLeft = projectToQuad(sourceBottomLeft, quad);
      drawProjectedTriangle(context, image, crop, [sourceTopLeft, sourceTopRight, sourceBottomRight], [targetTopLeft, targetTopRight, targetBottomRight]);
      drawProjectedTriangle(context, image, crop, [sourceTopLeft, sourceBottomRight, sourceBottomLeft], [targetTopLeft, targetBottomRight, targetBottomLeft]);
    }
  }
}

Page({
  data: {
    artwork: null,
    frameAssets: {},
    frameMode: 'portrait',
    selectedPlan: 'hd_download_pair',
    plans: {
      hd_download_pair: { price: '1.99', title: '下载本次双图 2K 高清版', button: '下载本次双图 2K 高清版 ¥1.99' },
      digital_batch_10: { price: '19.90', title: '解锁高清+10次新照片生成机会', button: '解锁高清与 10 张照片创作 ¥19.90' },
      postcard_batch_9: { price: '31.90', title: '选择实体纪念套装', button: '解锁并珍藏 ¥31.90' }
    }
  },

  async onLoad() {
    const artwork = getApp().globalData.lastArtwork;
    if (!artwork || !artwork.artworkId) {
      wx.navigateBack();
      return;
    }
    try {
      const frameAssets = await resolveStaticAssets(['framePortrait', 'frameLandscape']);
      this.setData({ artwork, frameAssets }, () => this.setFrameMode(artwork.previewUrl));
    } catch (error) {
      console.error('相框图片加载失败', error);
      this.setData({ artwork });
      wx.showToast({ title: '相框图片加载失败，请稍后重试', icon: 'none' });
    }
  },

  onReady() {
    this.renderFrameMock();
  },

  setFrameMode(previewUrl) {
    wx.getImageInfo({
      src: previewUrl,
      success: ({ width, height }) => {
        const frameMode = width >= height ? 'landscape' : 'portrait';
        this.setData({ frameMode }, () => this.renderFrameMock());
      },
      fail: () => this.renderFrameMock()
    });
  },

  async renderFrameMock() {
    if (!this.data.artwork || !this.data.artwork.previewUrl) return;
    const mock = FRAME_MOCKS[this.data.frameMode];
    const framePath = this.data.frameAssets[mock.frameAssetKey];
    if (!framePath) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('#artwork-frame-canvas').fields({ node: true, size: true });
    query.exec(async (results) => {
      const result = results[0];
      if (!result || !result.node || !result.width || !result.height) return;
      const canvas = result.node;
      const pixelRatio = wx.getSystemInfoSync().pixelRatio || 1;
      canvas.width = Math.round(result.width * pixelRatio);
      canvas.height = Math.round(result.height * pixelRatio);
      const context = canvas.getContext('2d');
      try {
        const [artwork, frame] = await Promise.all([
          loadCanvasImage(canvas, this.data.artwork.previewUrl),
          loadCanvasImage(canvas, framePath)
        ]);
        const aperture = mock.aperture.map(([x, y]) => [x * canvas.width, y * canvas.height]);
        context.clearRect(0, 0, canvas.width, canvas.height);
        drawArtworkInAperture(context, artwork, getCoverCrop(artwork, aperture), aperture);
        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
      } catch (error) {
        // 保留 WXML 中的静态降级层：即使 Canvas 无法读取临时图片，作品仍可见。
      }
    });
  },

  choosePlan(event) {
    this.setData({ selectedPlan: event.currentTarget.dataset.plan });
  },

  continueToCheckout() {
    wx.navigateTo({ url: `/pages/checkout/index?plan=${this.data.selectedPlan}` });
  }
});
