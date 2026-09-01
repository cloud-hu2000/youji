const staticAssets = require('../../config/static-assets');

const portfolioImages = Array.from({ length: 13 }, (_, index) => (
  `/assets/portfolio/work-${String(index + 1).padStart(2, '0')}.jpg`
));

function createPortfolioRow(start, end, direction) {
  const items = portfolioImages.slice(start, end).map((src) => ({ src }));
  return { direction, items: items.concat(items) };
}

Page({
  data: {
    brandLogo: staticAssets.brandLogo,
    homeHero: staticAssets.homeHero,
    portfolioRows: [
      createPortfolioRow(0, 13, 'scroll-left-large')
    ]
  },
  goCreate() {
    wx.switchTab({ url: '/pages/create/index' });
  }
});
