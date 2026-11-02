const session = require('../../utils/session');
const { homePath } = require('../../utils/navigation');
const auth = require('../../services/auth');

function friendly(code) {
  const map = {
    INV_USED: '凭证已被使用',
    INV_REVOKED: '凭证已撤销',
    INV_EXPIRED: '凭证已过期',
    INV_UNVERIFIED: '凭证无效或未核验',
    INV_ALREADY_BOUND: '该微信已绑定成员',
    AUTH_DISABLED: '该成员已停用，请联系管理员'
  };
  return map[code] || '绑定失败，请重试';
}

Page({
  data: {
    token: '',
    loading: false,
    checking: true,
    bindCode: '',
    disabled: false,
    noRole: false
  },

  async onShow() {
    this.setData({ checking: true, noRole: false, bindCode: '', token: '', disabled: false });
    try {
      const res = await auth.login();
      if (res.bound) {
        session.remember(res);
        const url = homePath(res);
        if (url) wx.switchTab({ url });
        else this.setData({ noRole: true });
        return;
      }
      // R04：未绑定微信身份展示短期绑定码，供管理员线下核验实际申请人。
      session.remember(null);
      this.setData({ bindCode: res.bindCode || '', disabled: !!res.disabled });
    } catch (error) {
      session.remember(null);
      wx.showToast({ title: '身份确认失败，请稍后重试', icon: 'none' });
    } finally {
      this.setData({ checking: false });
    }
  },

  onTokenInput(e) {
    this.setData({ token: e.detail.value });
  },

  async onBind() {
    const token = (this.data.token || '').trim();
    if (!token) {
      wx.showToast({ title: '请输入邀请凭证', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      await auth.bindInvitation(token);
      wx.showToast({ title: '绑定成功', icon: 'success' });
      const profile = await auth.profile();
      session.remember(profile);
      const url = homePath(profile);
      if (url) wx.switchTab({ url });
      else this.setData({ noRole: true });
    } catch (e) {
      wx.showToast({ title: friendly(e.code), icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  }
});
