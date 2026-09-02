const { resolveStaticAssets } = require('../../services/static-assets');

const portfolioImages = Array.from({ length: 13 }, (_, index) => (
  `/assets/portfolio/work-${String(index + 1).padStart(2, '0')}.jpg`
));

function createPortfolioRow(start, end, direction) {
  const items = portfolioImages.slice(start, end).map((src) => ({ src }));
  return { direction, items: items.concat(items) };
}

Page({
  data: {
    brandLogo: '',
    homeHero: '',
    portfolioRows: [
      createPortfolioRow(0, 13, 'scroll-left-large')
    ]
  },
  async onLoad() {
    try {
      this.setData(await resolveStaticAssets(['brandLogo', 'homeHero']));
    } catch (error) {
      console.error('首页静态图片加载失败', error);
      wx.showToast({ title: '首页图片加载失败，请稍后重试', icon: 'none' });
    }
  },
  goCreate() {
    wx.switchTab({ url: '/pages/create/index' });
  }
});
