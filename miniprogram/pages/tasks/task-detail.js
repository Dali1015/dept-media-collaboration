const session = require('../../utils/session');
const guidanceSvc = require('../../services/guidance');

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

const REASON_LABELS = {
  no_type: '活动未选择指导类型',
  no_enabled_template: '该类型没有启用模板',
  type_disabled: '指导类型已停用'
};

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权查看该任务指导',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '任务不存在',
    GUIDE_BAD_STATE: '当前状态不可修改自查',
    GUIDE_NOT_MATCHED: '该任务没有匹配指导',
    GUIDE_ITEM_INVALID: '自查条目无效',
    GEN_INTERNAL: '加载失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

Page(
  session.withGuard('viewTasks', {
    data: {
      loading: false,
      task: null,
      statusLabel: '',
      applicable: true,
      unconfigured: false,
      readOnly: true,
      snapshot: null,
      reasonLabel: '',
      frames: [],
      checklist: [],
      checkCount: 0,
      myCheck: {},
      checkSummaries: []
    },

    onLoad(options) {
      this.taskId = (options && options.id) || '';
    },

    onShow() {
      return this.load();
    },

    async load() {
      if (!this.taskId) {
        this.setData({ loading: false });
        return;
      }
      this.setData({ loading: true });
      try {
        const res = await guidanceSvc.taskGuidance(this.taskId);
        const snapshot = res.snapshot || null;
        const checks = (res.myCheck && res.myCheck.checks) || {};
        const frames =
          snapshot && Array.isArray(snapshot.frames)
            ? snapshot.frames.map((f) => ({
                ...f,
                checklistItems: (f.checklistItems || []).map((c) => ({
                  ...c,
                  checked: !!checks[c.itemId]
                })),
                samples: (f.samples || []).map((s) => ({ ...s, unavailable: false }))
              }))
            : [];
        const checklist = ((snapshot && snapshot.checklistItems) || []).map((c) => ({
          ...c,
          checked: !!checks[c.itemId]
        }));
        const checkCount = checklist.filter((c) => c.checked).length;
        const total = checklist.length;
        const checkSummaries = (res.checks || []).map((c) => {
          const own = c.checks || {};
          return {
            memberId: c.memberId,
            checkedCount: Object.keys(own).filter((k) => own[k]).length,
            total
          };
        });

        this.setData({
          task: res.task,
          statusLabel: res.task ? STATUS_LABELS[res.task.status] || res.task.status : '',
          applicable: res.applicable,
          unconfigured: !!res.unconfigured,
          readOnly: !!res.readOnly,
          snapshot,
          reasonLabel: snapshot ? REASON_LABELS[snapshot.reason] || '' : '',
          frames,
          checklist,
          checkCount,
          myCheck: checks,
          checkSummaries
        });
      } catch (e) {
        if (['AUTH_DENIED', 'GEN_INVALID'].includes(e.code))
          this.setData({
            task: null,
            snapshot: null,
            frames: [],
            checklist: [],
            checkSummaries: [],
            myCheck: {},
            readOnly: true
          });
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onSampleError(e) {
      const frameIndex = Number(e.currentTarget.dataset.frame);
      const sampleIndex = Number(e.currentTarget.dataset.sample);
      this.setData({
        ['frames[' + frameIndex + '].samples[' + sampleIndex + '].unavailable']: true
      });
    },

    async onToggle(e) {
      if (this.data.readOnly) {
        wx.showToast({ title: '当前为只读，不能修改自查', icon: 'none' });
        return;
      }
      const itemId = e.currentTarget.dataset.item;
      if (!itemId) return;
      try {
        await guidanceSvc.setCheck(this.taskId, itemId, !this.data.myCheck[itemId]);
        this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      }
    }
  })
);
