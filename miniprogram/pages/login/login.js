const session = require('../../utils/session');
const { homePath } = require('../../utils/navigation');
const auth = require('../../services/auth');
const config = require('../../utils/config');
const subscribe = require('../../utils/subscribe');
const haptics = require('../../utils/haptics');

const DEPARTMENTS = [
  { value: 'office', label: '行政部', desc: '发起活动对接与协作' },
  { value: 'image', label: '影像部', desc: '拍摄、摄像与剪辑交付' }
];

function friendly(code) {
  const map = {
    INV_USED: '凭证已被使用',
    INV_REVOKED: '凭证已撤销',
    INV_EXPIRED: '凭证已过期',
    INV_UNVERIFIED: '凭证无效或身份不符',
    INV_ALREADY_BOUND: '该微信已绑定成员',
    JOIN_ALREADY_BOUND: '该微信已绑定，请刷新状态',
    AUTH_DISABLED: '该成员已停用，请联系管理员',
    GEN_INVALID: '请检查姓名和申请部门',
    AUTH_DENIED: '暂时无法受理，请联系管理员'
  };
  return map[code] || '操作失败，请稍后重试';
}

function loadErrorMessage(error) {
  const code = error && error.code;
  const context = config.getContext();
  if (code === 'ENV_CONFIG_INVALID' && context && context.ok && context.offline)
    return '当前为离线开发模式，未配置模拟服务；连接云端请使用构建产物，并确认开发者工具的运行目录';
  if (code === 'ENV_NETWORK_ERROR') return '网络异常，请检查网络后点「刷新登录状态」重试';
  if (code === 'ENV_TARGET_MISMATCH' || code === 'ENV_CONFIG_INVALID')
    return '运行环境校验未通过，请关闭小程序后重新进入；仍有问题请联系管理员';
  return '状态加载失败，请刷新重试';
}

Page({
  data: {
    token: '',
    loading: false,
    checking: true,
    refreshing: false,
    bindCode: '',
    disabled: false,
    noRole: false,
    legacyOpen: false,
    application: null,
    name: '',
    requestedDepartment: '',
    departmentLabel: '',
    deptOptions: DEPARTMENTS,
    errorMessage: ''
  },

  onShow() {
    return this.refreshStatus();
  },

  async refreshStatus() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true, noRole: false, errorMessage: '' });
    try {
      const res = await auth.login();
      if (res.bound) {
        session.remember(res);
        const url = homePath(res);
        if (url) wx.switchTab({ url });
        else this.setData({ noRole: true });
        return;
      }
      session.remember(null);
      const application = res.application || null;
      const patch = { application, bindCode: res.bindCode || '', disabled: !!res.disabled };
      if (application) {
        const dept = DEPARTMENTS.find((d) => d.value === application.requestedDepartment);
        Object.assign(patch, {
          name: application.name,
          requestedDepartment: application.requestedDepartment,
          departmentLabel: dept ? dept.label : ''
        });
      }
      this.setData(patch);
    } catch (error) {
      // 网络失败时保留已填表单及申请状态，允许明确重试（F3：网络问题与环境不一致分开提示）。
      this.setData({ errorMessage: loadErrorMessage(error) });
    } finally {
      this.setData({ checking: false, refreshing: false });
    }
  },

  onRefresh() {
    return this.refreshStatus();
  },
  onNameInput(e) {
    this.setData({ name: e.detail.value });
  },
  onDeptChange(e) {
    const dept = DEPARTMENTS[Number(e.detail.value)];
    if (dept) this.setData({ requestedDepartment: dept.value, departmentLabel: dept.label });
  },
  onPickDept(e) {
    const val = e.currentTarget.dataset.value;
    const dept = DEPARTMENTS.find((d) => d.value === val);
    if (!dept) return;
    haptics.light();
    this.setData({ requestedDepartment: dept.value, departmentLabel: dept.label });
  },
  onCopyBindCode() {
    const code = this.data.bindCode;
    if (!code || !wx.setClipboardData) return;
    wx.setClipboardData({
      data: code,
      success: () => {
        haptics.light();
        wx.showToast({ title: '已复制绑定码', icon: 'success' });
      }
    });
  },
  onToggleLegacy() {
    this.setData({ legacyOpen: !this.data.legacyOpen, token: '' });
  },
  onTokenInput(e) {
    this.setData({ token: e.detail.value });
  },

  async onSubmitApplication() {
    if (this.data.loading) return;
    const name = (this.data.name || '').trim();
    if (!name || name.length > 40 || !this.data.requestedDepartment) {
      wx.showToast({ title: '请填写姓名并选择申请部门', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      await subscribe.requestSubscribe(['joinReview']);
      const res = await auth.submitJoinApplication({
        name,
        requestedDepartment: this.data.requestedDepartment
      });
      this.setData({ application: res.application, errorMessage: '' });
      haptics.medium();
      wx.showToast({ title: '已提交，等待审核', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: friendly(error.code), icon: 'none' });
      if (['JOIN_ALREADY_BOUND', 'AUTH_DISABLED'].includes(error.code)) await this.refreshStatus();
    } finally {
      this.setData({ loading: false });
    }
  },

  async onBind() {
    if (this.data.loading) return;
    const token = (this.data.token || '').trim();
    if (!token) {
      wx.showToast({ title: '请输入邀请凭证', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      await auth.bindInvitation(token);
      this.setData({ token: '' });
      await this.refreshStatus();
    } catch (error) {
      wx.showToast({ title: friendly(error.code), icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onHide() {
    this.setData({ token: '' });
  }
});
