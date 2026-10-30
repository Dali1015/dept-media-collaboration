const {
  OBJECTS,
  canAccessAction,
  getVisibleFields,
  cropDoc,
  isAdmin,
  isImageDirector,
  isAdminDepartment,
  isImageStaff
} = require('../../cloudfunctions/_shared/permission');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

describe('权限矩阵（NFR-007、CL-010/013）', () => {
  test('系统管理员无默认业务数据访问（activity/task/submission 均拒绝）', () => {
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.ACTIVITY)).toBeNull();
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.TASK)).toBeNull();
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.SUBMISSION)).toBeNull();
  });

  test('系统管理员可管理身份与配置对象', () => {
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.MEMBER)).toBe('*');
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.CONFIG)).toBe('*');
    expect(getVisibleFields([ROLES.ADMIN], OBJECTS.INVITATION)).toBe('*');
  });

  test('行政部成员可看活动但不读原始素材位置', () => {
    const doc = { name: 'A', content: { location: 'file://secret', note: 'ok' } };
    const cropped = cropDoc([ROLES.ADMIN_DEPARTMENT], OBJECTS.SUBMISSION, doc);
    expect(cropped.name).toBe('A');
    expect(cropped.content.note).toBe('ok');
    expect(cropped.content.location).toBeUndefined();
  });

  test('影像部负责人可读原始素材位置', () => {
    const doc = { name: 'A', content: { location: 'file://secret' } };
    expect(cropDoc([ROLES.IMAGE_DIRECTOR], OBJECTS.SUBMISSION, doc).content.location).toBe(
      'file://secret'
    );
  });

  test('干事仅看成员姓名与部门，无法看邀请/配置/他人档案', () => {
    expect(getVisibleFields([ROLES.IMAGE_STAFF], OBJECTS.INVITATION)).toBeNull();
    expect(getVisibleFields([ROLES.IMAGE_STAFF], OBJECTS.CONFIG)).toBeNull();
    const member = cropDoc([ROLES.IMAGE_STAFF], OBJECTS.MEMBER, {
      name: '张三',
      department: 'image',
      roles: ['image_staff'],
      status: 'disabled'
    });
    expect(member).toEqual({ name: '张三', department: 'image' });
  });

  test('干事对任务仅见认领/执行所需字段', () => {
    const fields = getVisibleFields([ROLES.IMAGE_STAFF], OBJECTS.TASK);
    expect(fields).toContain('name');
    expect(fields).toContain('quota');
    expect(fields).not.toContain('createdBy');
  });

  test('兼任角色合并显式权限：负责人+干事仍可读素材（负责人权限）', () => {
    const roles = [ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF];
    expect(
      cropDoc(roles, OBJECTS.SUBMISSION, { content: { location: 'x' } }).content.location
    ).toBe('x');
  });

  test('action 权限：行政不能分派/专业审核，能录入/取消', () => {
    const adminDept = [ROLES.ADMIN_DEPARTMENT];
    expect(canAccessAction(adminDept, 'activity.createActivity')).toBe(true);
    expect(canAccessAction(adminDept, 'activity.cancelActivity')).toBe(true);
    expect(canAccessAction(adminDept, 'task.createTask')).toBe(false);
    expect(canAccessAction(adminDept, 'delivery.reviewDeliverable')).toBe(false);
  });

  test('action 权限：负责人可审核/发布/退出审批，不能取消活动或管理成员', () => {
    const director = [ROLES.IMAGE_DIRECTOR];
    expect(canAccessAction(director, 'delivery.reviewDeliverable')).toBe(true);
    expect(canAccessAction(director, 'task.publishFirstFullSet')).toBe(true);
    expect(canAccessAction(director, 'claim.reviewExit')).toBe(true);
    expect(canAccessAction(director, 'activity.cancelActivity')).toBe(false);
    expect(canAccessAction(director, 'member.createMember')).toBe(false);
  });

  test('action 权限：管理员不能获得业务审核权（本身不含审核权）', () => {
    expect(canAccessAction([ROLES.ADMIN], 'delivery.reviewDeliverable')).toBe(false);
    expect(canAccessAction([ROLES.ADMIN], 'stat.query')).toBe(false);
  });

  test('角色判定辅助函数', () => {
    expect(isAdmin([ROLES.ADMIN])).toBe(true);
    expect(isAdminDepartment([ROLES.ADMIN_DEPARTMENT])).toBe(true);
    expect(isImageDirector([ROLES.IMAGE_DIRECTOR])).toBe(true);
    expect(isImageStaff([ROLES.IMAGE_STAFF])).toBe(true);
  });
});
