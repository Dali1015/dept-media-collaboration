const session = require('../../utils/session');
/**
 * 成员管理页（T023）：管理员审核加入申请、分配角色部门，以及维护既有成员。
 * 只调用云函数封装层（services/*），不接触 openid、不落地明文凭证。
 */

const memberSvc = require('../../services/member');
const authSvc = require('../../services/auth');

// 角色/部门枚举镜像自 _shared/constants.js，仅用于表单展示。
const ROLE_OPTIONS = [
  { value: 'admin_department', label: '行政部成员' },
  { value: 'image_director', label: '影像部负责人' },
  { value: 'image_staff', label: '影像部干事' }
];

const DEPT_OPTIONS = [
  { value: 'office', label: '行政部' },
  { value: 'image', label: '影像部' }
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

// 给成员记录补上中文标签，方便模板直接展示。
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
  const filteredMembers = members.filter((m) => {
    if (memberFilter === 'office' && m.department !== 'office') return false;
    if (memberFilter === 'image' && m.department !== 'image') return false;
    if (memberFilter === 'disabled' && m.status !== 'disabled') return false;
    if (!kw) return true;
    return [m.name, m.departmentLabel, m.roleLabels].some(
      (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
    );
  });
  return { memberCounts: counts, filteredMembers };
}

Page(
  session.withGuard('manageMembers', {
    data: {
      loading: false,
      creating: false,
      adjustSaving: false,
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
      this.setData({ department: d.value, departmentLabel: d.label });
    },

    onRolesChange(e) {
      const selected = e.detail.value || [];
      const roleOptions = this.data.roleOptions.map((r) =>
        Object.assign({}, r, { checked: selected.indexOf(r.value) >= 0 })
      );
      this.setData({ roleOptions, roles: selected });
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

    onApprovalDeptChange(e) {
      const d = DEPT_OPTIONS[Number(e.detail.value)];
      if (d) this.setData({ approvalDepartment: d.value, approvalDepartmentLabel: d.label });
    },

    onApprovalRolesChange(e) {
      const roles = e.detail.value || [];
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
      wx.showModal({
        title: '退回加入申请',
        content: '请填写原因，成员可修改资料后重新申请。',
        editable: true,
        placeholderText: '退回原因（必填，最多200字）',
        success: async (result) => {
          if (!result.confirm || this.data.reviewing) return;
          const reason = (result.content || '').trim();
          if (!reason || reason.length > 200) {
            wx.showToast({ title: '请填写1至200字原因', icon: 'none' });
            return;
          }
          this.setData({ reviewing: true });
          try {
            await authSvc.rejectJoinApplication({
              applicationId: application._id,
              version: application.version,
              reason
            });
            wx.showToast({ title: '已退回申请', icon: 'success' });
            this.setData({
              applications: this.data.applications.filter((a) => a._id !== application._id)
            });
            await this.loadMembers();
          } catch (error) {
            wx.showToast({ title: friendly(error.code), icon: 'none' });
          } finally {
            this.setData({ reviewing: false });
          }
        }
      });
    },

    // 单层底部抽屉：同屏调整部门与多选业务角色（回显既有状态）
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
      this.setData({ adjustSheetOpen: false, adjustMemberId: '' });
    },

    onPickAdjustDept(e) {
      this.setData({ adjustDepartment: e.currentTarget.dataset.value });
    },

    onToggleAdjustRole(e) {
      if (this.data.adjustIsSelf) return;
      const val = e.currentTarget.dataset.value;
      const cur = this.data.adjustRoles || [];
      const next = cur.indexOf(val) >= 0 ? cur.filter((x) => x !== val) : cur.concat(val);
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
        wx.showToast({ title: '已调整', icon: 'success' });
        this.onCloseAdjust();
        await this.loadMembers();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ adjustSaving: false });
      }
    },

    onDisable(e) {
      const memberId = e.currentTarget.dataset.id;
      wx.showModal({
        title: '停用成员',
        content: '停用后该成员立即无法登录，其未使用的凭证会被撤销（不影响已经认领的任务占位）。',
        editable: true,
        placeholderText: '停用原因（可选）',
        success: async (res) => {
          if (!res.confirm) return;
          try {
            await memberSvc.disableMember(memberId, (res.content || '').trim() || undefined);
            wx.showToast({ title: '已停用', icon: 'success' });
            this.loadMembers();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    }
  })
);
