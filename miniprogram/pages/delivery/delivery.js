const session = require('../../utils/session');
const taskSvc = require('../../services/task');
const deliverySvc = require('../../services/delivery');
const memberSvc = require('../../services/member');
const subscribe = require('../../utils/subscribe');
const haptics = require('../../utils/haptics');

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

function confirmDiscard(onConfirm) {
  if (typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
    wx.showModal({
      title: '放弃未提交内容？',
      content: '当前已填写内容尚未提交，关闭后将不会保留。',
      confirmText: '放弃并关闭',
      cancelText: '继续填写',
      success: (r) => {
        if (r && r.confirm) onConfirm();
      }
    });
    return;
  }
  onConfirm();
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
      contributeIsOwner: false,
      contributeAlsoFinal: false,

      // 异常上报抽屉
      progressSheetOpen: false,
      progressTaskId: '',
      progressTaskName: '',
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
      haptics.light();
      this.setData({ directorTab: e.currentTarget.dataset.tab });
    },

    onSwitchStaffTab(e) {
      haptics.light();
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
        success: () => {
          haptics.light();
          wx.showToast({ title: '已复制素材位置', icon: 'success' });
        }
      });
    },

    // 一键开始执行（从异常上报中分离）
    async onQuickStartExec(e) {
      if (this.data.submitting) return;
      const taskId = e.currentTarget.dataset.id;
      if (!taskId) return;
      this.setData({ submitting: true });
      try {
        await deliverySvc.reportProgress(taskId, 'executing', null);
        haptics.medium();
        wx.showToast({ title: '已开始执行', icon: 'success' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 独立异常上报抽屉
    onProgress(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      this.setData({
        progressSheetOpen: true,
        progressTaskId: taskId,
        progressTaskName: t.name || '',
        progressAnomaly: ''
      });
    },

    onCloseProgress() {
      if (this.data.submitting) return;
      const close = () => this.setData({ progressSheetOpen: false, progressAnomaly: '' });
      if ((this.data.progressAnomaly || '').trim()) {
        confirmDiscard(close);
        return;
      }
      close();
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
        haptics.medium();
        wx.showToast({ title: '已上报异常', icon: 'success' });
        this.setData({ progressSheetOpen: false, progressAnomaly: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 提交个人贡献抽屉（责任人支持一键同步最终提交）
    onContribute(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      const isOwner = !!(t && t.viewer && t.viewer.canFinalSubmit);
      const singlePerson = !t || (t.quota || 1) <= 1;
      this.setData({
        contributeSheetOpen: true,
        contributeTaskId: taskId,
        contributeTaskName: t ? t.name : '',
        contributeNote: '',
        contributeLocation: '',
        contributeIsOwner: isOwner,
        contributeAlsoFinal: isOwner && singlePerson
      });
    },

    onCloseContribute() {
      if (this.data.submitting) return;
      const close = () =>
        this.setData({
          contributeSheetOpen: false,
          contributeNote: '',
          contributeLocation: ''
        });
      if ((this.data.contributeNote || '').trim() || (this.data.contributeLocation || '').trim()) {
        confirmDiscard(close);
        return;
      }
      close();
    },

    onContributeInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    onToggleContributeFinal() {
      haptics.light();
      this.setData({ contributeAlsoFinal: !this.data.contributeAlsoFinal });
    },

    async onSubmitContribute() {
      if (this.data.submitting) return;
      const note = (this.data.contributeNote || '').trim();
      const location = (this.data.contributeLocation || '').trim();
      if (!note) {
        wx.showToast({ title: '请填写成果说明', icon: 'none' });
        return;
      }
      const alsoFinal = !!(this.data.contributeIsOwner && this.data.contributeAlsoFinal);
      const content = location ? { note, location } : { note };
      this.setData({ submitting: true });
      let contribSaved = false;
      try {
        if (alsoFinal) await subscribe.requestSubscribe(['deliveryReview']);
        await deliverySvc.submitContribution(this.data.contributeTaskId, content);
        contribSaved = true;
        if (alsoFinal) {
          await deliverySvc.finalSubmit(this.data.contributeTaskId);
        }
        haptics.medium();
        wx.showToast({ title: alsoFinal ? '已提交并送审' : '已提交贡献', icon: 'success' });
        this.setData({ contributeSheetOpen: false, contributeNote: '', contributeLocation: '' });
        await this.load();
      } catch (err) {
        if (contribSaved && alsoFinal) {
          wx.showToast({
            title: '个人贡献已保存，最终提交失败，请单独点击「最终提交」',
            icon: 'none'
          });
          this.setData({ contributeSheetOpen: false, contributeNote: '', contributeLocation: '' });
          await this.load();
        } else {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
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
          await subscribe.requestSubscribe(['deliveryReview']);
          try {
            await deliverySvc.finalSubmit(taskId);
            haptics.medium();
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
            haptics.medium();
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
      if (this.data.submitting) return;
      const close = () =>
        this.setData({ rejectSheetOpen: false, rejectSubId: '', rejectReason: '' });
      if ((this.data.rejectReason || '').trim()) {
        confirmDiscard(close);
        return;
      }
      close();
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
        haptics.medium();
        wx.showToast({ title: '已退回', icon: 'success' });
        this.setData({ rejectSheetOpen: false, rejectSubId: '', rejectReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 老师终审单页表单抽屉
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
      if (this.data.submitting) return;
      const close = () =>
        this.setData({ teacherSheetOpen: false, teacherSubId: '', teacherBasis: '' });
      if ((this.data.teacherName || '').trim() || (this.data.teacherBasis || '').trim()) {
        confirmDiscard(close);
        return;
      }
      close();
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
        haptics.medium();
        wx.showToast({ title: '已登记终审', icon: 'success' });
        this.setData({ teacherSheetOpen: false, teacherSubId: '', teacherBasis: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    // 追加历史贡献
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
      if (this.data.submitting) return;
      this.setData({
        historicalSheetOpen: false,
        historicalMemberId: '',
        historicalNote: '',
        historicalLocation: '',
        historicalRemark: ''
      });
    },

    onPickHistoricalMember(e) {
      haptics.light();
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
        haptics.medium();
        wx.showToast({ title: '已登记历史贡献', icon: 'success' });
        this.setData({
          historicalSheetOpen: false,
          historicalMemberId: '',
          historicalNote: '',
          historicalLocation: '',
          historicalRemark: ''
        });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    }
  })
);
