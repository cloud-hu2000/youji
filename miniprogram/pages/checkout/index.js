const { createOrder } = require('../../services/generation');

Page({
  data: { artwork: null, address: null, submitting: false, plan: null },

  onLoad(options) {
    const artwork = getApp().globalData.lastArtwork;
    if (!artwork || !artwork.artworkId) {
      wx.navigateBack();
      return;
    }
    const plans = {
      hd_download_pair: { productId: 'hd_download_pair', name: '本次双图 2K 高清下载', price: '1.99', amount: 199, needsAddress: false, description: '本次同一照片的两次生成结果，2K 高清无水印下载' },
      digital_batch_10: { productId: 'digital_batch_10', name: '高清电子作品套餐', price: '19.90', amount: 1990, needsAddress: false },
      postcard_batch_9: { productId: 'postcard_batch_9', name: '实体纪念套装', price: '31.90', amount: 3190, needsAddress: true }
    };
    this.setData({ artwork, plan: plans[options.plan] || plans.postcard_batch_9 });
  },

  chooseAddress() {
    wx.chooseAddress({
      success: (address) => this.setData({ address }),
      fail: () => wx.showToast({ title: '请授权并选择收货地址', icon: 'none' })
    });
  },

  async submitOrder() {
    if (this.data.submitting) return;
    if (this.data.plan.needsAddress && !this.data.address) return wx.showToast({ title: '请先选择收货地址', icon: 'none' });
    this.setData({ submitting: true });
    try {
      const order = await createOrder({ artworkId: this.data.artwork.artworkId, productId: this.data.plan.productId, address: this.data.address });
      if (order.paymentStatus === 'paid') {
        wx.showModal({
          title: '付款成功',
          content: order.simulatedPayment ? '调试环境已模拟付款成功，套餐权益已生效。' : '套餐权益已生效。',
          showCancel: false,
          success: () => {
            if (this.data.plan.productId === 'digital_batch_10' || this.data.plan.productId === 'postcard_batch_9') {
              wx.redirectTo({ url: `/pages/create/index?paidOrderId=${order.orderId}` });
              return;
            }
            wx.navigateBack();
          }
        });
        return;
      }
      if (!order.paymentConfigured) {
        wx.showModal({
          title: '订单已创建',
          content: `订单号：${order.orderNo}\n微信支付尚未配置，订单不会进入套餐创作、履约或高清图解锁。`,
          showCancel: false,
          success: () => wx.navigateTo({ url: '/pages/orders/index' })
        });
        return;
      }
      // 微信商户参数补齐后，在这里调用 wx.requestPayment；支付结果必须以服务端回调为准。
    } catch (error) {
      wx.showToast({ title: error.message || '订单创建失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  }
});
