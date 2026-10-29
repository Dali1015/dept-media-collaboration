const taskSvc = require('../../services/task');
const deliverySvc = require('../../services/delivery');

const STATUS_LABELS = {
  pending_arrange: '待安排',
  pending_exec: '待执行',
  executing: '执行中',
  pending_review: '待负责人审核',
  director_review: '负责人初审中',
  teacher_review_pending: '待老师终审',
  done: '已完成',
  returned: '已退回'
};

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写完整信息',
    TASK_BAD_STATE: '任务状态不允许该操作',
    DEL_NO_OWNER: '仅当前交付责任人可最终提交',
    DEL_SELF_REVIEW: '曾参与任务者不可审核',
    DEL_BAD_STATE: '当前提交不可审核',
    DEL_MISSING_FIELD: '终审信息不完整',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

Page({
  data: {
    loading: false,
    saving: false,
    tasks: []
  },

  onShow() {
    this.load();
  },

  async load() {
    this.setData({ loading: true });
    try {
      const res = await taskSvc.listTasks();
      const tasks = (res.tasks || [])
        .filter((t) => t.publishStatus === 'published')
        .map((t) => ({ ...t, statusLabel: STATUS_LABELS[t.status] || t.status }));
      this.setData({ tasks });
    } catch (e) {
      wx.showToast({ title: friendly(e.code), icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  // 提交个人贡献（DEL-002）。
  onContribute(e) {
    const taskId = e.currentTarget.dataset.id;
    const that = this;
    wx.showModal({
      title: '提交个人贡献',
      editable: true,
      placeholderText: '填写成果说明或位置',
      success: async (r) => {
        if (!r.confirm) return;
        const note = (r.content || '').trim();
        if (!note) {
          wx.showToast({ title: '请填写说明', icon: 'none' });
          return;
        }
        try {
          await deliverySvc.submitContribution(taskId, { note });
          wx.showToast({ title: '已提交贡献', icon: 'success' });
          that.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
      }
    });
  },

  // 交付责任人最终提交，进入审核链（DEL-002、CL-005）。
  onFinalSubmit(e) {
    const taskId = e.currentTarget.dataset.id;
    const t = this.data.tasks.find((x) => x._id === taskId);
    if (!t) return;
    const that = this;
    wx.showModal({
      title: '最终提交',
      content: '确认代表任务最终提交「' + t.name + '」？提交后进入审核链',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await deliverySvc.finalSubmit(taskId);
          wx.showToast({ title: '已最终提交', icon: 'success' });
          that.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
      }
    });
  },

  // 负责人审核：输入提交版本 ID 后批准或退回（DEL-003/004）。
  onReview() {
    const that = this;
    wx.showModal({
      title: '审核交付物',
      content: '输入最终提交版本 ID',
      editable: true,
      placeholderText: '提交版本 ID',
      success: (r1) => {
        if (!r1.confirm) return;
        const submissionId = (r1.content || '').trim();
        if (!submissionId) {
          wx.showToast({ title: '请输入版本 ID', icon: 'none' });
          return;
        }
        wx.showActionSheet({
          itemList: ['批准', '退回'],
          success: (r2) => {
            const approve = r2.tapIndex === 0;
            if (approve) {
              wx.showModal({
                title: '确认批准',
                content: '普通素材将完成；成片将进入老师终审',
                success: async (r3) => {
                  if (!r3.confirm) return;
                  try {
                    await deliverySvc.reviewDeliverable(submissionId, 'approve');
                    wx.showToast({ title: '已批准', icon: 'success' });
                    that.load();
                  } catch (err) {
                    wx.showToast({ title: friendly(err.code), icon: 'none' });
                  }
                }
              });
            } else {
              wx.showModal({
                title: '退回原因',
                editable: true,
                placeholderText: '请填写退回原因',
                success: async (r3) => {
                  if (!r3.confirm) return;
                  const reason = (r3.content || '').trim();
                  if (!reason) {
                    wx.showToast({ title: '请填写原因', icon: 'none' });
                    return;
                  }
                  try {
                    await deliverySvc.reviewDeliverable(submissionId, 'reject', reason);
                    wx.showToast({ title: '已退回', icon: 'success' });
                    that.load();
                  } catch (err) {
                    wx.showToast({ title: friendly(err.code), icon: 'none' });
                  }
                }
              });
            }
          }
        });
      }
    });
  },

  // 老师终审登记（DEL-004/005）。
  onTeacherReview() {
    const that = this;
    wx.showModal({
      title: '老师终审登记',
      content: '输入待终审的提交版本 ID',
      editable: true,
      placeholderText: '提交版本 ID',
      success: (r1) => {
        if (!r1.confirm) return;
        const submissionId = (r1.content || '').trim();
        if (!submissionId) {
          wx.showToast({ title: '请输入版本 ID', icon: 'none' });
          return;
        }
        wx.showActionSheet({
          itemList: ['通过', '不通过'],
          success: (r2) => {
            const conclusion = r2.tapIndex === 0 ? 'passed' : 'failed';
            wx.showModal({
              title: '老师姓名',
              editable: true,
              placeholderText: '可辨认的老师姓名',
              success: (r3) => {
                if (!r3.confirm) return;
                const teacherName = (r3.content || '').trim();
                if (!teacherName) {
                  wx.showToast({ title: '请填写老师姓名', icon: 'none' });
                  return;
                }
                wx.showModal({
                  title: '实际审核时间',
                  editable: true,
                  placeholderText: '如 2026-11-02',
                  success: (r4) => {
                    if (!r4.confirm) return;
                    const actualReviewAt = (r4.content || '').trim();
                    if (!actualReviewAt) {
                      wx.showToast({ title: '请填写时间', icon: 'none' });
                      return;
                    }
                    wx.showModal({
                      title: '依据说明',
                      editable: true,
                      placeholderText: '结论依据',
                      success: async (r5) => {
                        if (!r5.confirm) return;
                        const basis = (r5.content || '').trim();
                        if (!basis) {
                          wx.showToast({ title: '请填写依据', icon: 'none' });
                          return;
                        }
                        try {
                          await deliverySvc.registerTeacherReview(submissionId, teacherName, actualReviewAt, conclusion, basis);
                          wx.showToast({ title: '已登记终审', icon: 'success' });
                          that.load();
                        } catch (err) {
                          wx.showToast({ title: friendly(err.code), icon: 'none' });
                        }
                      }
                    });
                  }
                });
              }
            });
          }
        });
      }
    });
  }
});