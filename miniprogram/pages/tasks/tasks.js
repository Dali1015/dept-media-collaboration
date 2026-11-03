const session = require('../../utils/session');
const taskSvc = require('../../services/task');
const activitySvc = require('../../services/activity');
const claimSvc = require('../../services/claim');
const memberSvc = require('../../services/member');
const guidanceSvc = require('../../services/guidance');
const supplementSvc = require('../../services/supplement');
const { callFunction } = require('../../services/cloud');
const { planSaveAndPublish } = require('../../utils/publish-confirm');

const PUBLISH_LABELS = { draft: '草稿', published: '已发布', removed_from_scope: '已移出' };
const CATEGORIES = [
  { value: 'photo', label: '摄影' },
  { value: 'video', label: '摄像' },
  { value: 'editing', label: '剪辑' },
  { value: 'composite', label: '整体小组' }
];
const MODES = [
  { value: 'assigned', label: '直接分派' },
  { value: 'open_claim', label: '开放认领' }
];

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写完整信息',
    ACT_NOT_ACCEPTED: '该活动尚未被承接',
    ACT_NOT_EDITABLE: '当前状态不可编辑',
    ACT_BAD_STATE: '当前状态不可操作',
    TASK_BAD_STATE: '任务状态不允许该操作',
    TASK_NOT_OPEN: '该任务不是开放认领',
    CLAIM_NO_QUOTA: '名额已满',
    CLAIM_DUP: '您已认领该任务',
    CLAIM_ALREADY_PENDING: '已有待审批的退出申请',
    CLAIM_ENDED: '该退出申请已结束',
    GUIDE_BAD_STATE: '所选模板已停用或变更，请重新选择',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

// wx.showModal 的 Promise 包装；调用失败按取消处理（不写入）。
function confirmModal(options) {
  return new Promise((resolve) => {
    wx.showModal(
      Object.assign({}, options, {
        success: (r) => resolve(!!(r && r.confirm)),
        fail: () => resolve(false)
      })
    );
  });
}

function currentActivity(data) {
  return data.activities[data.activityIndex];
}

/** F4：草稿复用键——活动与表单内容完全一致才视为同一次「保存并发布」的重试。 */
function draftKey(built) {
  return JSON.stringify([built.activity._id, built.payload]);
}

// F4（PM 11-03）：重试记忆存本地，离开页面（含页面被销毁、重进小程序）后仍可复用同一份草稿。
// 只存草稿 ID 与表单键，按当前成员隔离；本地存储不可用时退化为仅内存。
const RETRY_STORAGE_KEY = 'tasks.retryDraft';

function readRetryMemory(memberId) {
  try {
    const v = wx.getStorageSync(RETRY_STORAGE_KEY);
    return v && v.memberId && v.memberId === memberId && v.key && v.taskId
      ? { key: v.key, taskId: v.taskId }
      : null;
  } catch (e) {
    return null;
  }
}

function writeRetryMemory(memberId, retry) {
  try {
    if (retry && memberId) wx.setStorageSync(RETRY_STORAGE_KEY, { memberId, ...retry });
    else wx.removeStorageSync(RETRY_STORAGE_KEY);
  } catch (e) {
    // 本地存储失败不影响主流程
  }
}

Page(
  session.withGuard('viewTasks', {
    data: {
      loading: false,
      saving: false,
      activities: [],
      activityIndex: -1,
      activityCards: [],
      workspaceOpen: false,
      activityTasks: [],
      tasks: [],
      staffMembers: [],
      guidanceChoices: [],
      guidanceIndex: 0,
      guidanceSaving: false,
      selectedActivity: null,
      categories: CATEGORIES,
      modes: MODES,
      // 创建任务表单（默认开放认领，干事发布后即可报名）
      name: '',
      categoryIndex: 0,
      deliverables: '',
      modeIndex: 1,
      quota: ''
    },

    onShow() {
      return this.load();
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await taskSvc.listTasks();
        const tasks = (res.tasks || []).map((t) => ({
          ...t,
          publishLabel: PUBLISH_LABELS[t.publishStatus] || t.publishStatus
        }));
        let activities = [],
          staffMembers = [],
          guidanceChoices = [{ _id: null, label: '不使用拍摄模板' }];
        if (this.data.capabilities.manageTasks) {
          const [acts, members, types, templates] = await Promise.all([
            activitySvc.listActivities(),
            memberSvc.listMembers(),
            guidanceSvc.listTypes(),
            guidanceSvc.listTemplates()
          ]);
          activities = (acts.activities || []).filter(
            (a) =>
              a.closeStatus === 'open' &&
              (a.reviewStatus === 'accepted' ||
                (a.type === 'supplement' && a.reviewStatus === 'pending_review'))
          );
          staffMembers = (members.members || []).filter(
            (m) => m.status === 'active' && (m.roles || []).indexOf('image_staff') >= 0
          );
          guidanceChoices = guidanceChoices.concat(
            (templates.templates || [])
              .filter(
                (t) =>
                  t.status === 'enabled' &&
                  (types.types || []).some(
                    (type) => type._id === t.typeId && type.status === 'active'
                  )
              )
              .map((t) => ({
                _id: t._id,
                label:
                  ((types.types || []).find((type) => type._id === t.typeId) || {}).name +
                  ' · ' +
                  t.name
              }))
          );
        }
        const app = getApp();
        const targetId =
          app.globalData.pendingTaskActivityId ||
          (this.data.selectedActivity && this.data.selectedActivity._id);
        delete app.globalData.pendingTaskActivityId;
        const activityIndex = activities.findIndex((a) => a._id === targetId);
        // 任务工作台按活动分块：每块展示任务数量与发布进度，点击进入对应活动。
        const tasksByActivity = {};
        tasks.forEach((t) => {
          const list = tasksByActivity[t.activityId] || (tasksByActivity[t.activityId] = []);
          list.push(t);
        });
        const activityCards = activities.map((a) => {
          const list = tasksByActivity[a._id] || [];
          return {
            ...a,
            taskCount: list.length,
            draftCount: list.filter((t) => t.publishStatus === 'draft').length,
            publishedCount: list.filter((t) => t.publishStatus === 'published').length
          };
        });
        this.setData({
          activities,
          activityCards,
          tasks,
          staffMembers,
          guidanceChoices,
          activityIndex,
          workspaceOpen: activityIndex >= 0
        });
        if (activityIndex >= 0) this.selectActivity(activityIndex);
        else this.setData({ selectedActivity: null, activityTasks: [] });
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    selectActivity(index) {
      const activity = this.data.activities[index] || null;
      const selectedId = activity && activity.guidanceTemplateId;
      const choiceIndex = this.data.guidanceChoices.findIndex(
        (t) => t._id === (selectedId || null)
      );
      const legacyLabel =
        activity && activity.guidanceTypeId && !selectedId
          ? '沿用原活动类型匹配；可在此重新选择'
          : '';
      this.setData({
        activityIndex: index,
        selectedActivity: activity,
        activityTasks: activity ? this.data.tasks.filter((t) => t.activityId === activity._id) : [],
        workspaceOpen: !!activity,
        guidanceIndex: choiceIndex < 0 ? 0 : choiceIndex,
        guidanceLabel:
          choiceIndex < 0
            ? '原选模板已失效，请重新选择'
            : legacyLabel || this.data.guidanceChoices[choiceIndex].label
      });
    },

    onOpenActivity(e) {
      const id = e.currentTarget.dataset.id;
      const index = this.data.activities.findIndex((a) => a._id === id);
      if (index >= 0) this.selectActivity(index);
    },

    onBackToActivities() {
      this.setData({
        workspaceOpen: false,
        selectedActivity: null,
        activityTasks: [],
        activityIndex: -1
      });
    },

    onPickActivity(e) {
      this.selectActivity(Number(e.detail.value));
    },

    async onPickGuidance(e) {
      const activity = currentActivity(this.data);
      const choice = this.data.guidanceChoices[Number(e.detail.value)];
      if (!activity || !choice || this.data.guidanceSaving) return;
      this.setData({ guidanceSaving: true });
      try {
        const patch = await callFunction('activity', 'activity.selectGuidanceTemplate', {
          activityId: activity._id,
          templateId: choice._id
        });
        const activities = this.data.activities.map((a) =>
          a._id === activity._id ? { ...a, ...patch } : a
        );
        this.setData({ activities });
        this.selectActivity(this.data.activityIndex);
        wx.showToast({ title: '模板选择已保存', icon: 'success' });
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ guidanceSaving: false });
      }
    },

    onPickCategory(e) {
      this.setData({ categoryIndex: Number(e.detail.value) });
    },
    onPickMode(e) {
      this.setData({ modeIndex: Number(e.detail.value) });
    },
    onInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    resetForm() {
      this.setRetryDraft(null);
      this.setData({ name: '', categoryIndex: 0, deliverables: '', modeIndex: 1, quota: '' });
    },

    /** F4：记录/清除重试记忆（内存 + 本地存储）。 */
    setRetryDraft(retry) {
      this.retryDraft = retry;
      this.retryMemberId = this.data.currentMemberId;
      writeRetryMemory(this.data.currentMemberId, retry);
    },

    /** F4：当前重试记忆；页面重建后从本地存储恢复。 */
    currentRetry() {
      const memberId = this.data.currentMemberId;
      if (this.retryDraft === undefined || this.retryMemberId !== memberId) {
        // 页面重建或切换身份：按当前成员从本地存储恢复。
        this.retryDraft = readRetryMemory(memberId);
        this.retryMemberId = memberId;
      }
      return this.retryDraft;
    },

    /** F4：上次发布失败留下、仍是草稿的任务（不论表单是否改动），否则 null。 */
    pendingRetryDraft(built) {
      const r = this.currentRetry();
      if (!r) return null;
      const t = (this.data.tasks || []).find((x) => x._id === r.taskId);
      return t && t.publishStatus === 'draft' && t.activityId === built.activity._id ? t : null;
    },

    /** F4：返回可复用的上次草稿（同一活动、表单内容未变、仍在本页任务列表中），否则 null。 */
    reusableDraft(built) {
      const r = this.currentRetry();
      if (!r || r.key !== draftKey(built)) return null;
      return (this.data.tasks || []).find((t) => t._id === r.taskId) || null;
    },

    buildPayload() {
      const d = this.data;
      const act = currentActivity(d);
      if (!act) {
        wx.showToast({ title: '请先在活动列表选择一个活动', icon: 'none' });
        return null;
      }
      if (!d.name) {
        wx.showToast({ title: '请填写任务名', icon: 'none' });
        return null;
      }
      const deliverables = d.deliverables
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!deliverables.length) {
        wx.showToast({ title: '请填写交付物（逗号分隔）', icon: 'none' });
        return null;
      }
      const quota = Number(d.quota);
      if (!Number.isInteger(quota) || quota < 1) {
        wx.showToast({ title: '名额至少为 1', icon: 'none' });
        return null;
      }
      return {
        activity: act,
        pendingSupplement: act.type === 'supplement' && act.reviewStatus === 'pending_review',
        payload: {
          activityId: act._id,
          name: d.name,
          category: CATEGORIES[d.categoryIndex].value,
          deliverables,
          mode: MODES[d.modeIndex].value,
          quota
        }
      };
    },

    async onSave() {
      if (this.data.saving) return; // 防止连点重复创建
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      try {
        let title = '已保存任务草稿';
        if (built.pendingSupplement) {
          await supplementSvc.acceptSupplement(built.activity._id, built.payload);
          title = '已承接并发布补充任务';
        } else {
          // F4：「保存并发布」失败后已留下同内容草稿时，「仅保存草稿」直接复用，不再新建。
          const reuse = this.reusableDraft(built);
          if (!reuse) await taskSvc.createTask(built.payload);
          else if (reuse.publishStatus !== 'draft') title = '该任务已发布';
        }
        wx.showToast({ title, icon: 'success' });
        this.resetForm();
        await this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    // 承接活动后填完拍摄信息直接发布：创建任务并立即发布该活动的全部草稿。
    async onSaveAndPublish() {
      if (this.data.saving) return; // 防止连点重复创建
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      let created = null;
      try {
        if (built.pendingSupplement) {
          await supplementSvc.acceptSupplement(built.activity._id, built.payload);
          wx.showToast({ title: '已承接并发布补充任务', icon: 'success' });
        } else {
          // F4：上次「保存并发布」已建好草稿但发布失败、表单未改时，重试复用该草稿，不再新建。
          const reuse = this.reusableDraft(built);
          if (reuse && reuse.publishStatus !== 'draft') {
            // 该草稿已被发布（如他人一并发布）：无需再次写入。
            this.setRetryDraft(null);
            wx.showToast({ title: '该任务已发布', icon: 'success' });
            this.resetForm();
            await this.load();
            return;
          }
          // F4（PM 11-03）：发布失败后改了表单再发布——现有接口无法修改那份草稿，
          // 不能让旧内容随本次发布一起发出：先说明，确认后旧草稿不进本次发布名单、保留为草稿。
          const stale = reuse ? null : this.pendingRetryDraft(built);
          if (stale) {
            const goOn = await confirmModal({
              title: '表单已改动',
              content:
                '上次发布失败的任务「' +
                stale.name +
                '」已存为草稿，暂不支持修改草稿内容。继续将按当前表单新建「' +
                built.payload.name +
                '」并发布；「' +
                stale.name +
                '」不随本次发布，保留为草稿。',
              confirmText: '继续',
              cancelText: '取消'
            });
            if (!goOn) return; // 取消：不写入，表单保留
          }
          const skipId = reuse ? reuse._id : stale ? stale._id : null;
          const others = skipId ? this.data.tasks.filter((t) => t._id !== skipId) : this.data.tasks;
          // CR004-FR-010：首次发布会一并发布该活动全部草稿，任何写入前先确认名单。
          const plan = planSaveAndPublish(built.activity, others, built.payload.name, undefined, {
            reusedDraft: !!reuse
          });
          if (plan.needConfirm) {
            const ok = await confirmModal({
              title: '确认一并发布',
              content: plan.content,
              confirmText: '发布',
              cancelText: '取消'
            });
            if (!ok) return; // 取消：不创建、不发布，表单保留
          }
          created = reuse ? { taskId: reuse._id } : await taskSvc.createTask(built.payload);
          this.setRetryDraft({ key: draftKey(built), taskId: created.taskId });
          if (built.activity.firstPublishedAt) {
            // 活动已首次发布：新任务走范围新增，直接进入已发布范围。
            await taskSvc.changeScope(
              built.activity._id,
              [created.taskId],
              [],
              '新增任务并直接发布'
            );
          } else {
            // 只发布确认名单中的草稿与新任务，与弹窗所列一致。
            await taskSvc.publishFirstFullSet(
              built.activity._id,
              plan.draftIds.concat(created.taskId)
            );
          }
          wx.showToast({ title: '已创建并发布', icon: 'success' });
        }
        this.resetForm();
        await this.load();
      } catch (e) {
        if (created) {
          // 新任务已存为草稿但发布失败：保留表单，重试时复用该草稿（F4），并刷新草稿列表。
          wx.showToast({
            title: '任务已存为草稿，发布失败：' + friendly(e.code) + '，可直接重试',
            icon: 'none'
          });
          await this.load();
        } else {
          wx.showToast({ title: friendly(e.code), icon: 'none' });
        }
      } finally {
        this.setData({ saving: false });
      }
    },

    // 首次完整发布：一次性发布选中活动的全部草稿任务（CLOSE-004）。
    async onPublishAll() {
      const d = this.data;
      const act = currentActivity(d);
      if (!act) {
        wx.showToast({ title: '请选择已承接活动', icon: 'none' });
        return;
      }
      const draftIds = d.tasks
        .filter((t) => t.activityId === act._id && t.publishStatus === 'draft')
        .map((t) => t._id);
      if (!draftIds.length) {
        wx.showToast({ title: '该活动没有草稿任务', icon: 'none' });
        return;
      }
      try {
        await taskSvc.publishFirstFullSet(act._id, draftIds);
        wx.showToast({ title: '已首次完整发布', icon: 'success' });
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      }
    },

    // 范围新增：活动已首次发布后，将单个草稿任务纳入范围（changeScope added）。
    onAddToScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '纳入范围',
        content: '把「' + t.name + '」纳入必要范围，整体生效',
        editable: true,
        placeholderText: '请填写变更原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await taskSvc.changeScope(t.activityId, [taskId], [], reason);
            wx.showToast({ title: '已纳入范围', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 范围移除：将已发布任务移出范围（changeScope removed），历史不删。
    onRemoveScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '移出范围',
        content: '把「' + t.name + '」移出必要范围，历史保留',
        editable: true,
        placeholderText: '请填写变更原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await taskSvc.changeScope(t.activityId, [], [taskId], reason);
            wx.showToast({ title: '已移出范围', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // R17：直接分派改为按姓名选择干事，立即生效并作为交付责任人。
    onAssign(e) {
      const taskId = e.currentTarget.dataset.id;
      const staff = this.data.staffMembers;
      if (!staff.length) {
        wx.showToast({ title: '暂无可分派的干事', icon: 'none' });
        return;
      }
      const that = this;
      wx.showActionSheet({
        itemList: staff.map((m) => m.name),
        success: (r) => {
          const m = staff[r.tapIndex];
          if (!m) return;
          wx.showModal({
            title: '直接分派',
            content: '将「' + m.name + '」分派为交付责任人？',
            success: async (c) => {
              if (!c.confirm) return;
              try {
                await taskSvc.assignParticipant(taskId, m._id, true);
                wx.showToast({ title: '已分派', icon: 'success' });
                that.load();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
        }
      });
    },

    // R17：移出成员改为按姓名选择，调整留痕（CL-003）。
    onRemoveMember(e) {
      const taskId = e.currentTarget.dataset.id;
      const staff = this.data.staffMembers;
      if (!staff.length) {
        wx.showToast({ title: '暂无可选的干事', icon: 'none' });
        return;
      }
      const that = this;
      wx.showActionSheet({
        itemList: staff.map((m) => m.name),
        success: (pick) => {
          const m = staff[pick.tapIndex];
          if (!m) return;
          wx.showModal({
            title: '调整原因',
            editable: true,
            placeholderText: '请填写调整原因',
            success: async (r2) => {
              if (!r2.confirm) return;
              const reason = (r2.content || '').trim();
              if (!reason) {
                wx.showToast({ title: '请填写原因', icon: 'none' });
                return;
              }
              try {
                await taskSvc.adjustParticipant(taskId, { removeMemberId: m._id, reason });
                wx.showToast({ title: '已移出成员', icon: 'success' });
                that.load();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
        }
      });
    },

    goDelivery() {
      wx.navigateTo({ url: '/pages/delivery/delivery' });
    },

    goGuidance() {
      wx.navigateTo({ url: '/pages/guidance/guidance' });
    },

    goTaskDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (!id) return;
      wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + id });
    },

    // 认领开放任务：先到先得，名额在云端事务内分配（CL-017、NFR-003）。
    onClaim(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '认领任务',
        content: '确认认领「' + t.name + '」？先到先得，名额有限',
        success: async (r) => {
          if (!r.confirm) return;
          try {
            await claimSvc.claimTask(taskId);
            wx.showToast({ title: '认领成功', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 申请退出：占用名额直到审批决定（TASK-007、CL-003）。
    onRequestExit(e) {
      const taskId = e.currentTarget.dataset.id;
      const that = this;
      wx.showModal({
        title: '申请退出',
        editable: true,
        placeholderText: '请填写退出原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await claimSvc.requestExit(taskId, reason);
            wx.showToast({ title: '已提交退出申请', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // R10：负责人从待批列表选择退出申请审批，批准仅释放一次名额（TASK-008、CL-003/006）。
    onReviewExit() {
      const that = this;
      claimSvc
        .listExitRequests({ status: 'pending' })
        .then((res) => {
          const list = res.exitRequests || [];
          if (!list.length) {
            wx.showToast({ title: '暂无待审批退出申请', icon: 'none' });
            return;
          }
          wx.showActionSheet({
            itemList: list.map((r) => (r.taskName || r.taskId) + ' · ' + r.memberId),
            success: (pick) => {
              const req = list[pick.tapIndex];
              if (req) that.decideExit(req._id);
            }
          });
        })
        .catch((err) => wx.showToast({ title: friendly(err.code), icon: 'none' }));
    },

    decideExit(exitRequestId) {
      const that = this;
      wx.showActionSheet({
        itemList: ['批准退出', '拒绝退出'],
        success: (r2) => {
          const approve = r2.tapIndex === 0;
          if (approve) {
            wx.showModal({
              title: '确认批准',
              content: '批准后名额将释放一次，可补员',
              success: async (r3) => {
                if (!r3.confirm) return;
                try {
                  await claimSvc.reviewExit(exitRequestId, 'approved', '');
                  wx.showToast({ title: '已批准退出', icon: 'success' });
                  that.load();
                } catch (err) {
                  wx.showToast({ title: friendly(err.code), icon: 'none' });
                }
              }
            });
          } else {
            wx.showModal({
              title: '拒绝原因',
              editable: true,
              placeholderText: '请填写拒绝原因',
              success: async (r3) => {
                if (!r3.confirm) return;
                const reason = (r3.content || '').trim();
                if (!reason) {
                  wx.showToast({ title: '请填写原因', icon: 'none' });
                  return;
                }
                try {
                  await claimSvc.reviewExit(exitRequestId, 'rejected', reason);
                  wx.showToast({ title: '已拒绝退出', icon: 'success' });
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
  })
);
