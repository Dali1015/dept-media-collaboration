const session = require('../../utils/session');
/**
 * 成员管理页（T023）：管理员审核加入申请、分配角色部门，以及维护既有成员。
 * 只调用云函数封装层（services/*），不接触 openid、不落地明文凭证。
 */

const memberSvc = require('../../services/member');
const authSvc = require('../../services/auth');
const haptics = require('../../utils/haptics');

const ROLE_OPTIONS = [
  { value: 'admin_department', label: '行政部成员' },
  { value: 'image_director', label: '影像部负责人' },
  { value: 'image_staff', label: '影像部干事' }
];

const DEPT_OPTIONS = [
  { value: 'office', label: '行政部' },
  { value: 'image', label: '影像部' }
];

const REJECT_APP_PRESETS = [
  '请使用真实全名后重新申请',
  '申请部门有误，请重新选择',
  '暂非本部门成员，如有疑问请联系管理员'
];

const ROLE_LABELS = ROLE_OPTIONS.reduce((m, r) => {
  m[r.value] = r.label;
  return m;
}, {});
const DEPT_LABELS = DEPT_OPTIONS.reduce((m, d) => {
  m[d.value] = d.label;
  return m;
}, {});

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    AUTH_DISABLED: '账号已停用',
    CONF_BAD_ROLE: '角色或部门不合法',
    GEN_INVALID: '参数不完整或不合法',
    INV_USED: '凭证已被使用',
    GEN_INTERNAL: '操作失败，请重试',
    JOIN_ALREADY_BOUND: '该微信已绑定，请刷新名单',
    JOIN_STALE: '申请已变化，请刷新后重选',
    JOIN_TARGET_UNAVAILABLE: '所选档案无法关联，请重新选择'
  };
  return map[code] || '操作失败，请重试';
}

function decorate(m) {
  return Object.assign({}, m, {
    initial: (m.name || '?').slice(0, 1),
    departmentLabel: DEPT_LABELS[m.department] || m.department,
    roleLabels: (m.roles || [])
      .map((r) => (r === 'admin' ? '系统管理员' : ROLE_LABELS[r] || r))
      .join('、')
  });
}

function computeMemberView(members, memberFilter, memberKeyword) {
  const kw = (memberKeyword || '').trim().toLowerCase();
  const counts = { all: members.length, office: 0, image: 0, disabled: 0 };
  members.forEach((m) => {
    if (m.status === 'disabled') counts.disabled += 1;
    if (m.department === 'office') counts.office += 1;
    if (m.department === 'image') counts.image += 1;
  });
  const filteredMembers = members
    .filter((m) => {
      if (memberFilter === 'office' && m.department !== 'office') return false;
      if (memberFilter === 'image' && m.department !== 'image') return false;
      if (memberFilter === 'disabled' && m.status !== 'disabled') return false;
      if (!kw) return true;
      return [m.name, m.departmentLabel, m.roleLabels].some(
        (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
      );
    })
    .slice()
    .sort((a, b) => {
      const sa = a.status === 'disabled' ? 1 : 0;
      const sb = b.status === 'disabled' ? 1 : 0;
      return sa - sb;
    });
  return { memberCounts: counts, filteredMembers };
}

Page(
  session.withGuard('manageMembers', {
    data: {
      loading: false,
      creating: false,
      adjustSaving: false,
      disableSubmitting: false,
      members: [],
      filteredMembers: [],
      memberFilter: 'all',
      memberKeyword: '',
      memberCounts: { all: 0, office: 0, image: 0, disabled: 0 },
      applications: [],
      linkOptions: [{ value: '', label: '新建成员档案' }],
      selectedCount: 0,
      reviewing: false,
      approvalDepartment: '',
      approvalDepartmentLabel: '',
      approvalRoles: [],
      approvalRoleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: false })),
      showCreate: false,

      // 建档表单
      name: '',
      department: '',
      departmentLabel: '',
      roles: [],
      roleOptions: ROLE_OPTIONS.map((r) => Object.assign({}, r, { checked: false })),
      deptOptions: DEPT_OPTIONS,

      // 调整成员部门与角色底部抽屉
      adjustSheetOpen: false,
      adjustMemberId: '',
      adjustMemberName: '',
      adjustIsSelf: false,
      adjustDepartment: '',
      adjustRoles: [],
      adjustRoleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: false })),

      // 退回申请抽屉
      rejectAppSheetOpen: false,
      rejectAppId: '',
      rejectAppVersion: 0,
      rejectAppName: '',
      rejectAppReason: '',
      rejectAppPresets: REJECT_APP_PRESETS,

      // 停用成员抽屉
      disableSheetOpen: false,
      disableMemberId: '',
      disableMemberName: '',
      disableReason: '',

      queueLoaded: false,
      queueError: ''
    },

    onShow() {
      return this.loadMembers();
    },

    onPullDownRefresh() {
      return this.loadMembers().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    applyMemberView(members, filterArg, keywordArg) {
      const memberFilter = filterArg !== undefined ? filterArg : this.data.memberFilter;
      const memberKeyword = keywordArg !== undefined ? keywordArg : this.data.memberKeyword;
      const { memberCounts, filteredMembers } = computeMemberView(
        members,
        memberFilter,
        memberKeyword
      );
      this.setData({ members, memberFilter, memberKeyword, memberCounts, filteredMembers });
    },

    async loadMembers() {
      this.setData({ loading: true, queueError: '' });
      try {
        const [res, queue] = await Promise.all([
          memberSvc.listMembers(),
          authSvc.listJoinApplications()
        ]);
        const self = this.data.currentMemberId;
        const list = res.members || [];
        const activeAdmins = list.filter(
          (m) => m.status === 'active' && (m.roles || []).indexOf('admin') >= 0
        );
        const lastAdminId = activeAdmins.length === 1 ? activeAdmins[0]._id : null;
        const members = list.map((m) =>
          Object.assign(decorate(m), {
            canDisable: m.status !== 'disabled' && m._id !== self && m._id !== lastAdminId
          })
        );
        const applications = (queue.items || []).map((a) => {
          const prior = this.data.applications.find(
            (p) => p._id === a._id && p.version === a.version
          );
          return {
            ...a,
            departmentLabel: DEPT_LABELS[a.requestedDepartment],
            checked: !!(prior && prior.checked),
            existingMemberId: prior ? prior.existingMemberId : '',
            linkLabel: prior ? prior.linkLabel : '新建成员档案'
          };
        });
        const linkOptions = [{ value: '', label: '新建成员档案' }].concat(
          (queue.unboundMembers || []).map((m) => ({
            value: m._id,
            label: m.name + ' · ' + (DEPT_LABELS[m.department] || '') + ' · ' + m._id.slice(-4)
          }))
        );
        this.applyMemberView(members);
        this.setData({
          applications,
          linkOptions,
          queueLoaded: true,
          selectedCount: applications.filter((a) => a.checked).length
        });
      } catch (e) {
        this.setData({ queueError: '名单加载失败，请刷新重试；当前显示的是上次结果。' });
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onMemberFilterChange(e) {
      haptics.light();
      this.applyMemberView(
        this.data.members,
        e.currentTarget.dataset.filter || 'all',
        this.data.memberKeyword
      );
    },

    onMemberSearchInput(e) {
      this.applyMemberView(this.data.members, this.data.memberFilter, e.detail.value || '');
    },

    onClearMemberSearch() {
      this.applyMemberView(this.data.members, this.data.memberFilter, '');
    },

    onNameInput(e) {
      this.setData({ name: e.detail.value });
    },

    onDeptChange(e) {
      const idx = Number(e.detail.value);
      const d = DEPT_OPTIONS[idx];
      if (d) this.setData({ department: d.value, departmentLabel: d.label });
    },

    onPickCreateDept(e) {
      const val = e.currentTarget.dataset.value;
      const d = DEPT_OPTIONS.find((x) => x.value === val);
      if (d) {
        haptics.light();
        this.setData({ department: d.value, departmentLabel: d.label });
      }
    },

    onRolesChange(e) {
      const selected = e.detail.value || [];
      const roleOptions = this.data.roleOptions.map((r) =>
        Object.assign({}, r, { checked: selected.indexOf(r.value) >= 0 })
      );
      this.setData({ roleOptions, roles: selected });
    },

    onToggleCreateRole(e) {
      const val = e.currentTarget.dataset.value;
      const cur = this.data.roles || [];
      const selected = cur.indexOf(val) >= 0 ? cur.filter((x) => x !== val) : cur.concat(val);
      haptics.light();
      this.setData({
        roles: selected,
        roleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: selected.indexOf(r.value) >= 0 }))
      });
    },

    async onCreate() {
      if (this.data.creating) return;
      const name = (this.data.name || '').trim();
      if (!name) {
        wx.showToast({ title: '请输入姓名', icon: 'none' });
        return;
      }
      if (!this.data.department) {
        wx.showToast({ title: '请选择部门', icon: 'none' });
        return;
      }
      if (!this.data.roles.length) {
        wx.showToast({ title: '请选择角色', icon: 'none' });
        return;
      }

      this.setData({ creating: true });
      try {
        await memberSvc.createMember({
          name,
          department: this.data.department,
          roles: this.data.roles
        });
        haptics.medium();
        wx.showToast({ title: '建档成功', icon: 'success' });
        this.setData({
          showCreate: false,
          name: '',
          department: '',
          departmentLabel: '',
          roles: [],
          roleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: false }))
        });
        this.loadMembers();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ creating: false });
      }
    },

    onToggleCreate() {
      if (this.data.creating) return;
      this.setData({ showCreate: !this.data.showCreate });
    },

    onSelectApplications(e) {
      const ids = e.detail.value || [];
      if (ids.length > 5) {
        wx.showToast({ title: '每批最多选择5人', icon: 'none' });
        this.setData({ applications: this.data.applications.map((a) => ({ ...a })) });
        return;
      }
      this.setData({
        applications: this.data.applications.map((a) => ({ ...a, checked: ids.includes(a._id) })),
        selectedCount: ids.length
      });
    },

    onToggleAppCheck(e) {
      if (this.data.reviewing) return;
      const id = e.currentTarget.dataset.id;
      const target = this.data.applications.find((a) => a._id === id);
      if (!target) return;
      const nextChecked = !target.checked;
      if (nextChecked && this.data.selectedCount >= 5) {
        wx.showToast({ title: '每批最多选择5人', icon: 'none' });
        return;
      }
      haptics.light();
      const applications = this.data.applications.map((a) =>
        a._id === id ? { ...a, checked: nextChecked } : a
      );
      this.setData({
        applications,
        selectedCount: applications.filter((a) => a.checked).length
      });
    },

    onApprovalDeptChange(e) {
      const d = DEPT_OPTIONS[Number(e.detail.value)];
      if (d) this.setData({ approvalDepartment: d.value, approvalDepartmentLabel: d.label });
    },

    onPickApprovalDept(e) {
      if (this.data.reviewing) return;
      const val = e.currentTarget.dataset.value;
      const d = DEPT_OPTIONS.find((x) => x.value === val);
      if (d) {
        haptics.light();
        this.setData({ approvalDepartment: d.value, approvalDepartmentLabel: d.label });
      }
    },

    onApprovalRolesChange(e) {
      const roles = e.detail.value || [];
      this.setData({
        approvalRoles: roles,
        approvalRoleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: roles.includes(r.value) }))
      });
    },

    onToggleApprovalRole(e) {
      if (this.data.reviewing) return;
      const val = e.currentTarget.dataset.value;
      const cur = this.data.approvalRoles || [];
      const roles = cur.indexOf(val) >= 0 ? cur.filter((x) => x !== val) : cur.concat(val);
      haptics.light();
      this.setData({
        approvalRoles: roles,
        approvalRoleOptions: ROLE_OPTIONS.map((r) => ({ ...r, checked: roles.includes(r.value) }))
      });
    },

    onLinkChange(e) {
      const option = this.data.linkOptions[Number(e.detail.value)];
      if (!option) return;
      const id = e.currentTarget.dataset.id;
      this.setData({
        applications: this.data.applications.map((a) =>
          a._id === id ? { ...a, existingMemberId: option.value, linkLabel: option.label } : a
        )
      });
    },

    async onApproveApplications() {
      if (this.data.reviewing) return;
      const selected = this.data.applications.filter((a) => a.checked);
      if (!selected.length || selected.length > 5) {
        wx.showToast({ title: '请选择1至5份申请', icon: 'none' });
        return;
      }
      if (!this.data.approvalDepartment || !this.data.approvalRoles.length) {
        wx.showToast({ title: '请选择最终部门和业务角色', icon: 'none' });
        return;
      }
      this.setData({ reviewing: true });
      try {
        await authSvc.approveJoinApplications({
          items: selected.map((a) => ({
            applicationId: a._id,
            version: a.version,
            ...(a.existingMemberId ? { existingMemberId: a.existingMemberId } : {})
          })),
          department: this.data.approvalDepartment,
          roles: this.data.approvalRoles
        });
        haptics.medium();
        wx.showToast({ title: '审核通过，已自动绑定', icon: 'success' });
        this.setData({
          applications: this.data.applications.filter((a) => !a.checked),
          selectedCount: 0
        });
        await this.loadMembers();
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ reviewing: false });
      }
    },

    onRejectApplication(e) {
      if (this.data.reviewing) return;
      const application = this.data.applications.find((a) => a._id === e.currentTarget.dataset.id);
      if (!application) return;
      this.setData({
        rejectAppSheetOpen: true,
        rejectAppId: application._id,
        rejectAppVersion: application.version,
        rejectAppName: application.name || '',
        rejectAppReason: ''
      });
    },

    onCloseRejectApp() {
      if (this.data.reviewing) return;
      this.setData({ rejectAppSheetOpen: false, rejectAppReason: '' });
    },

    onPickRejectAppPreset(e) {
      this.setData({ rejectAppReason: e.currentTarget.dataset.text || '' });
    },

    onRejectAppReasonInput(e) {
      this.setData({ rejectAppReason: e.detail.value });
    },

    async onConfirmRejectApp() {
      if (this.data.reviewing) return;
      const reason = (this.data.rejectAppReason || '').trim();
      if (!reason || reason.length > 200) {
        wx.showToast({ title: '请填写1至200字原因', icon: 'none' });
        return;
      }
      this.setData({ reviewing: true });
      try {
        await authSvc.rejectJoinApplication({
          applicationId: this.data.rejectAppId,
          version: this.data.rejectAppVersion,
          reason
        });
        haptics.medium();
        wx.showToast({ title: '已退回申请', icon: 'success' });
        this.setData({
          rejectAppSheetOpen: false,
          rejectAppReason: '',
          applications: this.data.applications.filter((a) => a._id !== this.data.rejectAppId)
        });
        await this.loadMembers();
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ reviewing: false });
      }
    },

    // 单层底部抽屉：同屏调整部门与多选业务角色
    onAdjustMember(e) {
      const memberId = e.currentTarget.dataset.id;
      const member = this.data.members.find((m) => m._id === memberId);
      if (!member) return;
      const currentRoles = (member.roles || []).filter((r) => r !== 'admin');
      this.setData({
        adjustSheetOpen: true,
        adjustMemberId: memberId,
        adjustMemberName: member.name || '',
        adjustIsSelf: memberId === this.data.currentMemberId,
        adjustDepartment: member.department || 'office',
        adjustRoles: currentRoles,
        adjustRoleOptions: ROLE_OPTIONS.map((r) => ({
          ...r,
          checked: currentRoles.indexOf(r.value) >= 0
        }))
      });
    },

    onCloseAdjust() {
      if (this.data.adjustSaving) return;
      this.setData({ adjustSheetOpen: false, adjustMemberId: '' });
    },

    onPickAdjustDept(e) {
      haptics.light();
      this.setData({ adjustDepartment: e.currentTarget.dataset.value });
    },

    onToggleAdjustRole(e) {
      if (this.data.adjustIsSelf) return;
      const val = e.currentTarget.dataset.value;
      const cur = this.data.adjustRoles || [];
      const next = cur.indexOf(val) >= 0 ? cur.filter((x) => x !== val) : cur.concat(val);
      haptics.light();
      this.setData({
        adjustRoles: next,
        adjustRoleOptions: ROLE_OPTIONS.map((r) => ({
          ...r,
          checked: next.indexOf(r.value) >= 0
        }))
      });
    },

    async onSaveAdjust() {
      if (this.data.adjustSaving) return;
      const { adjustMemberId, adjustDepartment, adjustRoles, adjustIsSelf, members } = this.data;
      const origin = members.find((m) => m._id === adjustMemberId);
      if (!origin) return;
      const payload = { memberId: adjustMemberId };
      if (adjustDepartment && adjustDepartment !== origin.department) {
        payload.department = adjustDepartment;
      }
      if (!adjustIsSelf) {
        if (!adjustRoles.length) {
          wx.showToast({ title: '请至少选择一个业务角色', icon: 'none' });
          return;
        }
        const origBiz = (origin.roles || [])
          .filter((r) => r !== 'admin')
          .slice()
          .sort()
          .join(',');
        const nextBiz = adjustRoles.slice().sort().join(',');
        if (origBiz !== nextBiz) payload.roles = adjustRoles;
      }
      if (!payload.department && !payload.roles) {
        wx.showToast({ title: '未做修改', icon: 'none' });
        return;
      }
      this.setData({ adjustSaving: true });
      try {
        await memberSvc.updateMember(payload);
        haptics.medium();
        wx.showToast({ title: '已调整', icon: 'success' });
        this.setData({ adjustSheetOpen: false, adjustMemberId: '' });
        await this.loadMembers();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ adjustSaving: false });
      }
    },

    onDisable(e) {
      const memberId = e.currentTarget.dataset.id;
      const member = this.data.members.find((m) => m._id === memberId);
      this.setData({
        disableSheetOpen: true,
        disableMemberId: memberId,
        disableMemberName: member ? member.name : '',
        disableReason: ''
      });
    },

    onCloseDisable() {
      if (this.data.disableSubmitting) return;
      this.setData({ disableSheetOpen: false, disableMemberId: '', disableReason: '' });
    },

    onDisableReasonInput(e) {
      this.setData({ disableReason: e.detail.value });
    },

    async onConfirmDisable() {
      if (this.data.disableSubmitting || !this.data.disableMemberId) return;
      this.setData({ disableSubmitting: true });
      try {
        const reason = (this.data.disableReason || '').trim() || undefined;
        await memberSvc.disableMember(this.data.disableMemberId, reason);
        haptics.medium();
        wx.showToast({ title: '已停用', icon: 'success' });
        this.setData({ disableSheetOpen: false, disableMemberId: '', disableReason: '' });
        await this.loadMembers();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ disableSubmitting: false });
      }
    }
  })
);
