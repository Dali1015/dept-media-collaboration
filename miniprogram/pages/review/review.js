const session = require('../../utils/session');
const activitySvc = require('../../services/activity');

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写原因',
    ACT_BAD_STATE: '当前状态不可操作',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

Page(
  session.withGuard('reviewActivities', {
    data: {
      loading: false,
      pending: [],
      majorPending: []
    },

    onShow() {
      return this.load();
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities();
        const all = res.activities || [];
        this.setData({
          pending: all.filter(
            (a) =>
              a.type !== 'supplement' &&
              a.closeStatus === 'open' &&
              a.reviewStatus === 'pending_review'
          ),
          majorPending: all.filter((a) => a.majorChangeStatus === 'major_change_pending')
        });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    async onDecide(e) {
      const { id, decision } = e.currentTarget.dataset;
      if (decision === 'accept') {
        try {
          await activitySvc.reviewDecision(id, 'accept');
          wx.showToast({ title: '已承接', icon: 'success' });
          this.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
        return;
      }
      wx.showModal({
        title: decision === 'reject' ? '拒绝原因' : '补充说明',
        editable: true,
        placeholderText: '请填写原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await activitySvc.reviewDecision(id, decision, reason);
            wx.showToast({ title: '已处理', icon: 'success' });
            this.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    async onMajorDecide(e) {
      const { id, decision } = e.currentTarget.dataset;
      if (decision === 'approved') {
        try {
          await activitySvc.reviewMajorChange(id, 'approved');
          wx.showToast({ title: '已通过', icon: 'success' });
          this.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
        return;
      }
      wx.showModal({
        title: '拒绝变更原因',
        editable: true,
        placeholderText: '请填写拒绝原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await activitySvc.reviewMajorChange(id, 'rejected', reason);
            wx.showToast({ title: '已拒绝', icon: 'success' });
            this.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    }
  })
);
