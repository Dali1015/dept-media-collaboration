const session = require('../../utils/session');
const taskSvc = require('../../services/task');
const deliverySvc = require('../../services/delivery');
const memberSvc = require('../../services/member');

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
const CATEGORY_LABELS = {
  photo: '摄影',
  video: '摄像',
  editing: '剪辑',
  composite: '整体小组'
};
const REJECT_PRESETS = ['画面曝光或构图不达标', '缺少关键环节画面', '剪辑节奏或字幕需调整'];

function todayString() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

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

function parseContributions(sub) {
  const list =
    sub && sub.content && Array.isArray(sub.content.contributions) ? sub.content.contributions : [];
  return list.map((c, idx) => {
    const body = c && c.content && typeof c.content === 'object' ? c.content : {};
    const note = body.note || '';
    const location = body.location || body.rawUrl || body.storageUrl || '';
    return {
      key: c.submissionId || String(idx),
      contributorName: c.contributorName || c.contributorId || '成员',
      note,
      location,
      fallbackText: !note && !location ? JSON.stringify(body) : ''
    };
  });
}

function decorateSubmission(sub) {
  return {
    ...sub,
    contributions: parseContributions(sub)
  };
}

Page(
  session.withGuard('viewDelivery', {
    data: {
      loading: false,
      submitting: false,
      directorTab: 'tasks',
      staffTab: 'active',
      tasks: [],
      activeTasks: [],
      doneTasks: [],
      pendingReviews: [],
      teacherPending: [],
      members: [],

      // 退回审核原因抽屉
      rejectSheetOpen: false,
      rejectSubId: '',
      rejectTaskName: '',
      rejectReason: '',
      rejectPresets: REJECT_PRESETS,

      // 老师终审登记抽屉
      teacherSheetOpen: false,
      teacherSubId: '',
      teacherTaskName: '',
      teacherConclusion: 'passed',
      teacherName: '',
      teacherReviewDate: todayString(),
      teacherBasis: '',

      // 提交个人贡献抽屉
      contributeSheetOpen: false,
      contributeTaskId: '',
      contributeTaskName: '',
      contributeNote: '',
      contributeLocation: '',

      // 进度反馈抽屉
      progressSheetOpen: false,
      progressTaskId: '',
      progressTaskName: '',
      progressCanUpdateStatus: false,
      progressStatus: '',
      progressAnomaly: '',

      // 追加历史贡献抽屉
      historicalSheetOpen: false,
      historicalTaskId: '',
      historicalTaskName: '',
      historicalMemberId: '',
      historicalNote: '',
      historicalLocation: '',
      historicalRemark: ''
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    async load() {
      this.setData({ loading: true });
      try {
        const res = await taskSvc.listTasks();
        const tasks = (res.tasks || [])
          .filter((t) => t.publishStatus === 'published')
          .map((t) => ({
            ...t,
            statusLabel: STATUS_LABELS[t.status] || t.status,
            categoryLabel: CATEGORY_LABELS[t.category] || t.category
          }));
        const activeTasks = tasks.filter(
          (t) =>
            t.status !== 'done' && t.activityStatus !== 'closed' && t.activityStatus !== 'cancelled'
        );
        const doneTasks = tasks.filter(
          (t) =>
            t.status === 'done' || t.activityStatus === 'closed' || t.activityStatus === 'cancelled'
        );

        let subs = { submissions: [] };
        let members = [];
        if (this.data.capabilities.reviewDeliverables) {
          const [subRes, memRes] = await Promise.all([
            deliverySvc.listSubmissions({}).catch((e) => {
              if (e.code !== 'AUTH_DENIED') throw e;
              return { submissions: [] };
            }),
            memberSvc.listMembers().catch(() => ({ members: [] }))
          ]);
          subs = subRes;
          members = (memRes.members || []).map((m) => ({
            ...m,
            initial: (m.name || '?').slice(0, 1)
          }));
        }
        const all = subs.submissions || [];
        const pendingReviews = all
          .filter(
            (s) =>
              s.submittedById && (s.status === 'pending_review' || s.status === 'director_review')
          )
          .map(decorateSubmission);
        const teacherPending = all
          .filter((s) => s.status === 'teacher_review_pending')
          .map(decorateSubmission);

        let directorTab = this.data.directorTab;
        if (!this.directorTabChosen && this.data.capabilities.reviewDeliverables) {
          if (pendingReviews.length) directorTab = 'pendingReview';
          else if (teacherPending.length) directorTab = 'teacherReview';
          else directorTab = 'tasks';
        }

        this.setData({
          tasks,
          activeTasks,
          doneTasks,
          pendingReviews,
          teacherPending,
          members,
          directorTab
        });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onSwitchDirectorTab(e) {
      this.directorTabChosen = true;
      this.setData({ directorTab: e.currentTarget.dataset.tab });
    },

    onSwitchStaffTab(e) {
      this.setData({ staffTab: e.currentTarget.dataset.tab });
    },

    goTaskDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (id) wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + id });
    },

    onCopyLocation(e) {
      const data = e.currentTarget.dataset.location;
      if (!data || !wx.setClipboardData) return;
      wx.setClipboardData({
        data,
        success: () => wx.showToast({ title: '已复制素材位置', icon: 'success' })
      });
    },

    // 进度反馈抽屉
    onProgress(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      this.setData({
        progressSheetOpen: true,
        progressTaskId: taskId,
        progressTaskName: t.name || '',
        progressCanUpdateStatus: !!(t.viewer && t.viewer.canUpdateStatus),
        progressStatus: t.status || '',
        progressAnomaly: ''
      });
    },

    onCloseProgress() {
      this.setData({ progressSheetOpen: false, progressAnomaly: '' });
    },

    async onSetExecStatus(e) {
      if (this.data.submitting) return;
      const status = e.currentTarget.dataset.status;
      this.setData({ submitting: true });
      try {
        await deliverySvc.reportProgress(this.data.progressTaskId, status, null);
        wx.showToast({ title: '已更新进度', icon: 'success' });
        this.onCloseProgress();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    onAnomalyInput(e) {
      this.setData({ progressAnomaly: e.detail.value });
    },

    async onSubmitAnomaly() {
      if (this.data.submitting) return;
      const anomaly = (this.data.progressAnomaly || '').trim();
      if (!anomaly) {
        wx.showToast({ title: '请填写异常说明', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        await deliverySvc.reportProgress(this.data.progressTaskId, null, anomaly);
        wx.showToast({ title: '已登记异常', icon: 'success' });
        this.onCloseProgress();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 结构化提交个人贡献抽屉（支持成果说明 + 原始素材存放位置）
    onContribute(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      this.setData({
        contributeSheetOpen: true,
        contributeTaskId: taskId,
        contributeTaskName: t ? t.name : '',
        contributeNote: '',
        contributeLocation: ''
      });
    },

    onCloseContribute() {
      this.setData({
        contributeSheetOpen: false,
        contributeNote: '',
        contributeLocation: ''
      });
    },

    onContributeInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    async onSubmitContribute() {
      if (this.data.submitting) return;
      const note = (this.data.contributeNote || '').trim();
      const location = (this.data.contributeLocation || '').trim();
      if (!note) {
        wx.showToast({ title: '请填写成果说明', icon: 'none' });
        return;
      }
      const content = location ? { note, location } : { note };
      this.setData({ submitting: true });
      try {
        await deliverySvc.submitContribution(this.data.contributeTaskId, content);
        wx.showToast({ title: '已提交贡献', icon: 'success' });
        this.onCloseContribute();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 交付责任人最终提交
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

    // 卡片直出审核：批准
    onApproveReview(e) {
      const submissionId = e.currentTarget.dataset.id;
      const sub = this.data.pendingReviews.find((s) => s._id === submissionId);
      if (!sub) return;
      const that = this;
      wx.showModal({
        title: '确认批准',
        content: sub.needsTeacherReview
          ? '「' + (sub.taskName || '') + '」含剪辑成片，初审通过后将转待老师终审。'
          : '确认「' + (sub.taskName || '') + '」交付成果合格？通过后任务即完成。',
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
    },

    // 卡片直出审核：退回原因抽屉
    onOpenRejectSheet(e) {
      const submissionId = e.currentTarget.dataset.id;
      const sub = this.data.pendingReviews.find((s) => s._id === submissionId);
      if (!sub) return;
      this.setData({
        rejectSheetOpen: true,
        rejectSubId: submissionId,
        rejectTaskName: sub.taskName || '',
        rejectReason: ''
      });
    },

    onCloseRejectSheet() {
      this.setData({ rejectSheetOpen: false, rejectSubId: '', rejectReason: '' });
    },

    onPickRejectPreset(e) {
      this.setData({ rejectReason: e.currentTarget.dataset.text || '' });
    },

    onRejectReasonInput(e) {
      this.setData({ rejectReason: e.detail.value });
    },

    async onConfirmReject() {
      if (this.data.submitting) return;
      const reason = (this.data.rejectReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写退回原因', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        await deliverySvc.reviewDeliverable(this.data.rejectSubId, 'reject', reason);
        wx.showToast({ title: '已退回', icon: 'success' });
        this.onCloseRejectSheet();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 老师终审单页表单抽屉（彻底替换 6 层 Modal 套娃）
    onOpenTeacherSheet(e) {
      const submissionId = e.currentTarget.dataset.id;
      const sub = this.data.teacherPending.find((s) => s._id === submissionId);
      if (!sub) return;
      this.setData({
        teacherSheetOpen: true,
        teacherSubId: submissionId,
        teacherTaskName: sub.taskName || '',
        teacherConclusion: 'passed',
        teacherName: '',
        teacherReviewDate: todayString(),
        teacherBasis: ''
      });
    },

    onCloseTeacherSheet() {
      this.setData({ teacherSheetOpen: false, teacherSubId: '', teacherBasis: '' });
    },

    onPickTeacherConclusion(e) {
      this.setData({ teacherConclusion: e.currentTarget.dataset.value });
    },

    onTeacherInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    onPickTeacherDate(e) {
      this.setData({ teacherReviewDate: e.detail.value });
    },

    async onSubmitTeacherReview() {
      if (this.data.submitting) return;
      const d = this.data;
      const teacherName = (d.teacherName || '').trim();
      const actualReviewAt = (d.teacherReviewDate || '').trim();
      const basis = (d.teacherBasis || '').trim();
      if (!teacherName) {
        wx.showToast({ title: '请填写老师姓名', icon: 'none' });
        return;
      }
      if (!actualReviewAt) {
        wx.showToast({ title: '请选择实际审核日期', icon: 'none' });
        return;
      }
      if (!basis) {
        wx.showToast({ title: '请填写依据说明', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        await deliverySvc.registerTeacherReview(
          d.teacherSubId,
          teacherName,
          actualReviewAt,
          d.teacherConclusion,
          basis
        );
        wx.showToast({ title: '已登记终审', icon: 'success' });
        this.onCloseTeacherSheet();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 追加历史贡献（选人而非手填 ID）
    onAppendHistorical(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      this.setData({
        historicalSheetOpen: true,
        historicalTaskId: taskId,
        historicalTaskName: t ? t.name : '',
        historicalMemberId: '',
        historicalNote: '',
        historicalLocation: '',
        historicalRemark: ''
      });
    },

    onCloseHistorical() {
      this.setData({
        historicalSheetOpen: false,
        historicalMemberId: '',
        historicalNote: '',
        historicalLocation: '',
        historicalRemark: ''
      });
    },

    onPickHistoricalMember(e) {
      this.setData({ historicalMemberId: e.currentTarget.dataset.id });
    },

    onHistoricalInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    async onSubmitHistorical() {
      if (this.data.submitting) return;
      const d = this.data;
      if (!d.historicalMemberId) {
        wx.showToast({ title: '请选择实际贡献人', icon: 'none' });
        return;
      }
      const note = (d.historicalNote || '').trim();
      const location = (d.historicalLocation || '').trim();
      const remark = (d.historicalRemark || '').trim();
      if (!note) {
        wx.showToast({ title: '请填写成果说明', icon: 'none' });
        return;
      }
      const content = location ? { note, location } : { note };
      this.setData({ submitting: true });
      try {
        await deliverySvc.appendHistoricalContribution(
          d.historicalTaskId,
          d.historicalMemberId,
          content,
          remark || null
        );
        wx.showToast({ title: '已登记历史贡献', icon: 'success' });
        this.onCloseHistorical();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    }
  })
);
