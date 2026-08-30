const { listOrders } = require('../../services/generation');
const statusLabels = { pending_payment: '待付款', paid: '已付款', fulfillment_pending: '待履约', emailed: '已邮件发单', manual_processing: '人工处理中', shipped: '已发货', exception: '异常待处理', refunded: '已退款' };
Page({
  data: { orders: [], loading: true },
  async onShow() {
    this.setData({ loading: true });
    try {
      const orders = await listOrders();
      this.setData({ orders: orders.map((item) => ({ ...item, amountYuan: (item.amount / 100).toFixed(2), statusLabel: statusLabels[item.status] || item.status })) });
    } catch (error) { wx.showToast({ title: error.message || '订单加载失败', icon: 'none' }); }
    finally { this.setData({ loading: false }); }
  },
  continueBatch(event) {
    wx.navigateTo({ url: `/pages/create/index?paidOrderId=${event.currentTarget.dataset.id}` });
  },
  selectPostcards(event) {
    wx.navigateTo({ url: `/pages/postcard-selection/index?orderId=${event.currentTarget.dataset.id}` });
  }
});
