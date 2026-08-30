const { listAdminOrders, updateOrder, sendFulfillmentEmail } = require('../../services/generation');
const statuses = ['fulfillment_pending', null, 'manual_processing', 'shipped', 'exception', 'refunded'];
Page({
  data: { orders: [], loading: true },
  async onShow() {
    this.setData({ loading: true });
    try { this.setData({ orders: await listAdminOrders() }); }
    catch (error) { wx.showToast({ title: error.message || '无运营权限', icon: 'none' }); }
    finally { this.setData({ loading: false }); }
  },
  updateStatus(event) {
    const orderId = event.currentTarget.dataset.id;
    wx.showActionSheet({
      itemList: ['待履约', '发送 ZIP 邮件', '人工处理中', '已发货', '异常待处理', '已退款'],
      success: async ({ tapIndex }) => {
        try {
          if (tapIndex === 1) await sendFulfillmentEmail(orderId);
          else await updateOrder({ orderId, status: statuses[tapIndex] });
          await this.onShow();
        }
        catch (error) { wx.showToast({ title: error.message || '更新失败', icon: 'none' }); }
      }
    });
  }
});
