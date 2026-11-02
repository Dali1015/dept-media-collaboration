const session = require('../../utils/session');
/**
 * 成员管理页（T023）：管理员预建档案、调整角色/部门、停用、发放邀请凭证。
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

// R17：调整成员时常用的固定角色组合（V1 不运行时创建角色）。
const ROLE_PRESETS = [
  { label: '行政部成员', roles: ['admin_department'] },
  { label: '影像部负责人', roles: ['image_director'] },
  { label: '影像部干事', roles: ['image_staff'] },
  { label: '负责人+干事', roles: ['image_director', 'image_staff'] }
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
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

// 给成员记录补上中文标签，方便模板直接展示。
function decorate(m) {
  return Object.assign({}, m, {
    departmentLabel: DEPT_LABELS[m.department] || m.department,
    roleLabels: (m.roles || [])
      .map((r) => (r === 'admin' ? '系统管理员' : ROLE_LABELS[r] || r))
      .join('、')
  });
}

Page(
  session.withGuard('manageMembers', {
    data: {
      loading: false,
      creating: false,
      members: [],

      // 建档表单
      name: '',
      department: '',
      departmentLabel: '',
      roles: [],
      roleOptions: ROLE_OPTIONS.map((r) => Object.assign({}, r, { checked: false })),
      deptOptions: DEPT_OPTIONS,

      // 一次性凭证展示
      issuedToken: ''
    },

    onShow() {
      return this.loadMembers();
    },

    async loadMembers() {
      this.setData({ loading: true });
      try {
        const res = await memberSvc.listMembers();
        const members = (res.members || []).map(decorate);
        this.setData({ members });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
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

    onIssue(e) {
      const memberId = e.currentTarget.dataset.id;
      wx.showModal({
        title: '申请人绑定码',
        content: '请让申请人打开小程序登录页，提供“我的绑定码”。凭证只能由该微信身份使用。',
        editable: true,
        placeholderText: '申请人绑定码',
        success: (r1) => {
          if (!r1.confirm) return;
          const applicantCode = (r1.content || '').trim();
          if (!applicantCode) {
            wx.showToast({ title: '请输入申请人绑定码', icon: 'none' });
            return;
          }
          wx.showModal({
            title: '线下核验人',
            content: '请填写线下已核验该成员身份的核验人姓名。凭证生成后仅显示一次。',
            editable: true,
            placeholderText: '核验人姓名',
            success: (r2) => {
              if (!r2.confirm) return;
              const verifiedBy = (r2.content || '').trim();
              if (!verifiedBy) {
                wx.showToast({ title: '请输入核验人', icon: 'none' });
                return;
              }
              wx.showModal({
                title: '凭证有效期（天）',
                content: '请确认本次凭证的有效天数（1-365），不使用默认值。',
                editable: true,
                placeholderText: '如 7',
                success: async (r3) => {
                  if (!r3.confirm) return;
                  const days = parseInt((r3.content || '').trim(), 10);
                  if (!days || days < 1 || days > 365) {
                    wx.showToast({ title: '有效期须为 1-365 天', icon: 'none' });
                    return;
                  }
                  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
                  try {
                    const r = await authSvc.issueInvitation({
                      targetMemberId: memberId,
                      expiresAt,
                      verifiedAssertion: { verifiedBy },
                      applicantCode
                    });
                    this.setData({ issuedToken: r.token });
                    wx.showToast({ title: '已生成凭证', icon: 'success' });
                  } catch (err) {
                    wx.showToast({ title: friendly(err.code), icon: 'none' });
                  }
                }
              });
            }
          });
        }
      });
    },

    // R17：调整成员部门与角色（AUTH-006/007），后端禁止管理员改自己的角色。
    onAdjustMember(e) {
      const memberId = e.currentTarget.dataset.id;
      const member = this.data.members.find((m) => m._id === memberId);
      if (!member) return;
      const that = this;
      wx.showActionSheet({
        itemList: DEPT_OPTIONS.map((d) => d.label).concat(['部门不变']),
        success: (r1) => {
          const department =
            r1.tapIndex < DEPT_OPTIONS.length ? DEPT_OPTIONS[r1.tapIndex].value : undefined;
          wx.showActionSheet({
            itemList: ROLE_PRESETS.map((p) => p.label).concat(['角色不变']),
            success: async (r2) => {
              const roles =
                r2.tapIndex < ROLE_PRESETS.length ? ROLE_PRESETS[r2.tapIndex].roles : undefined;
              if (!department && !roles) {
                wx.showToast({ title: '未做修改', icon: 'none' });
                return;
              }
              try {
                await memberSvc.updateMember({ memberId, department, roles });
                wx.showToast({ title: '已调整', icon: 'success' });
                that.loadMembers();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
        }
      });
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
    },

    onCopyToken() {
      if (!this.data.issuedToken) return;
      wx.setClipboardData({ data: this.data.issuedToken });
    },

    onClearToken() {
      this.setData({ issuedToken: '' });
    }
  })
);
