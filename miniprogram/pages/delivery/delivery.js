const session = require('../../utils/session');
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

/** R10：展示与当前提交版本绑定的贡献快照，供审核人核对具体成果。 */
function contentText(sub) {
  const list =
    sub && sub.content && Array.isArray(sub.content.contributions) ? sub.content.contributions : [];
  if (!list.length) return '该版本没有可展示的贡献内容';
  return list
    .map((c) => c.contributorId + '：' + JSON.stringify(c.content || {}))
    .join('\n')
    .slice(0, 800);
}

Page(
  session.withGuard('viewDelivery', {
    data: {
      loading: false,
      saving: false,
      tasks: [],
      pendingReviews: [],
      teacherPending: []
    },

    onShow() {
      return this.load();
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await taskSvc.listTasks();
        const tasks = (res.tasks || [])
          .filter((t) => t.publishStatus === 'published')
          .map((t) => ({ ...t, statusLabel: STATUS_LABELS[t.status] || t.status }));

        // R10：审核列表对所有角色可裁剪读取；干事无权限时忽略，不影响任务加载。
        let subs = { submissions: [] };
        try {
          if (this.data.capabilities.reviewDeliverables)
            subs = await deliverySvc.listSubmissions({});
        } catch (e) {
          if (e.code !== 'AUTH_DENIED') throw e;
        }
        const all = subs.submissions || [];
        const pendingReviews = all.filter(
          (s) =>
            s.submittedById && (s.status === 'pending_review' || s.status === 'director_review')
        );
        const teacherPending = all.filter((s) => s.status === 'teacher_review_pending');

        this.setData({ tasks, pendingReviews, teacherPending });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    // 进度反馈（DEL-001）：交付责任人可更新执行状态或登记异常。
    onProgress(e) {
      const taskId = e.currentTarget.dataset.id;
      const that = this;
      wx.showActionSheet({
        itemList: this.data.tasks.find((t) => t._id === taskId).viewer.canUpdateStatus
          ? ['开始执行', '登记异常']
          : ['登记异常'],
        success: (r) => {
          if (
            r.tapIndex === 0 &&
            this.data.tasks.find((t) => t._id === taskId).viewer.canUpdateStatus
          ) {
            deliverySvc
              .reportProgress(taskId, 'executing', null)
              .then(() => {
                wx.showToast({ title: '已更新进度', icon: 'success' });
                that.load();
              })
              .catch((err) => wx.showToast({ title: friendly(err.code), icon: 'none' }));
            return;
          }
          wx.showModal({
            title: '登记异常',
            editable: true,
            placeholderText: '请描述异常或冲突',
            success: async (m) => {
              if (!m.confirm) return;
              const anomaly = (m.content || '').trim();
              if (!anomaly) {
                wx.showToast({ title: '请填写异常说明', icon: 'none' });
                return;
              }
              try {
                await deliverySvc.reportProgress(taskId, null, anomaly);
                wx.showToast({ title: '已登记异常', icon: 'success' });
                that.load();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
        }
      });
    },

    // R12：活动取消/关闭后，行政/负责人登记实际贡献人与部分成果（不恢复执行）。
    onAppendHistorical(e) {
      const taskId = e.currentTarget.dataset.id;
      const that = this;
      wx.showModal({
        title: '历史贡献人',
        content: '请输入实际贡献人成员 ID',
        editable: true,
        placeholderText: '成员 ID',
        success: (r1) => {
          if (!r1.confirm) return;
          const contributorId = (r1.content || '').trim();
          if (!contributorId) {
            wx.showToast({ title: '请输入成员 ID', icon: 'none' });
            return;
          }
          wx.showModal({
            title: '成果说明',
            content: '请描述已发生的部分成果或素材位置',
            editable: true,
            placeholderText: '成果说明',
            success: async (r2) => {
              if (!r2.confirm) return;
              const note = (r2.content || '').trim();
              if (!note) {
                wx.showToast({ title: '请填写成果说明', icon: 'none' });
                return;
              }
              try {
                await deliverySvc.appendHistoricalContribution(taskId, contributorId, { note });
                wx.showToast({ title: '已登记历史贡献', icon: 'success' });
                that.load();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
        }
      });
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

    // R10：从待审列表选择提交版本，先查看贡献快照，再批准/退回（DEL-003/004）。
    onReview() {
      const list = this.data.pendingReviews;
      if (!list.length) {
        wx.showToast({ title: '暂无待审核提交', icon: 'none' });
        return;
      }
      const that = this;
      wx.showActionSheet({
        itemList: list.map((s) => (s.taskName || s.taskId) + ' · v' + s.version),
        success: (r) => {
          const sub = list[r.tapIndex];
          if (!sub) return;
          wx.showModal({
            title: '提交内容（v' + sub.version + '）',
            content: contentText(sub),
            showCancel: false,
            success: () => that.chooseReviewResult(sub._id)
          });
        }
      });
    },

    chooseReviewResult(submissionId) {
      const that = this;
      wx.showActionSheet({
        itemList: ['批准', '退回'],
        success: (r) => {
          if (r.tapIndex === 0) {
            wx.showModal({
              title: '确认批准',
              content: '普通素材将完成；成片将进入老师终审',
              success: async (m) => {
                if (!m.confirm) return;
                try {
                  await deliverySvc.reviewDeliverable(submissionId, 'approve');
                  wx.showToast({ title: '已批准', icon: 'success' });
                  that.load();
                } catch (err) {
                  wx.showToast({ title: friendly(err.code), icon: 'none' });
                }
              }
            });
            return;
          }
          wx.showModal({
            title: '退回原因',
            editable: true,
            placeholderText: '请填写退回原因',
            success: async (m) => {
              if (!m.confirm) return;
              const reason = (m.content || '').trim();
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
      });
    },

    // R10：从待终审列表选择提交版本，再登记老师终审（DEL-004/005）。
    onTeacherReview() {
      const list = this.data.teacherPending;
      if (!list.length) {
        wx.showToast({ title: '暂无待老师终审提交', icon: 'none' });
        return;
      }
      const that = this;
      wx.showActionSheet({
        itemList: list.map((s) => (s.taskName || s.taskId) + ' · v' + s.version),
        success: (r) => {
          const sub = list[r.tapIndex];
          if (!sub) return;
          wx.showModal({
            title: '提交内容（v' + sub.version + '）',
            content: contentText(sub),
            showCancel: false,
            success: () => that.registerTeacherReview(sub._id)
          });
        }
      });
    },

    registerTeacherReview(submissionId) {
      const that = this;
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
                        await deliverySvc.registerTeacherReview(
                          submissionId,
                          teacherName,
                          actualReviewAt,
                          conclusion,
                          basis
                        );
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
  })
);
