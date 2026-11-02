# Tasks: 身份与协作分工补全

## Setup
- [x] T001 建立 `specs/004-role-workflow-completion/` 规格、方案、契约与验收，保留旧 UI。
- [x] T002 在 `tests/contract/role-workflow.test.js` 与 `tests/unit/session.test.js`、`tests/unit/page-bindings.test.js`、`tests/integration/role-pages.test.js` 锁定后台权限与前端分流失败场景。

## US1 身份工作台
- [x] T003 [US1] 实现 `cloudfunctions/_shared/profile.js`、`auth/logic.js` 当前身份与可信能力。
- [x] T004 [US1] 实现 `miniprogram/utils/session.js`、`custom-tab-bar/` 与现有页面守卫和显隐。

## US2 唯一管理员
- [x] T005 [US2] 调整 `cloudfunctions/_shared/auth.js` 与 `member/logic.js` 所有者权限和普通角色授予边界。
- [x] T006 [US2] 修复 `cloudfunctions/auth/logic.js` 微信并发绑定，并更新管理员页面角色选项。

## US3 指导和人员安排
- [x] T007 [US3] 修改 `cloudfunctions/activity/logic.js`、`supplement/logic.js`、`_shared/guidanceSnapshot.js` 指导职责及快照校验。
- [x] T008 [US3] 修改 `miniprogram/pages/activities/`、`tasks/` 和相关 services，负责人选择模板与完整补充安排。
- [x] T009 [US3] 修改 `cloudfunctions/_shared/permission.js` 和 `task/logic.js` 成员编号、本人操作提示与终态分派保护。

## US4 报名和通知
- [x] T010 [US4] 修改相关云函数与 `_shared/notify.js`，补齐受影响人通知并保留去重。
- [x] T011 [US4] 修改 `miniprogram/pages/notifications/`、`delivery/` 和任务页面，使操作与通知可读且符合身份。

## Validation
- [x] T012 同步 `specs/001-media-collaboration-v1/spec.md` 与 `specs/002-shooting-guidance-mvp/spec.md` 的变更规则及受影响旧测试。
- [x] T013 执行全量回归、静态、格式、原生编译和四身份隔离验证，记录 `specs/004-role-workflow-completion/verification.md`。

依赖：T001 → T002 → 后台身份与权限 → 页面与业务选择 → 通知 → T012—T013。不同页面可独立处理，本轮由单个代理实施；可选自动提交钩子不执行，不部署或发布。

## 切页体验修复（CR002-FR-012）
- [x] T014 用会话和真实页面测试复现重复身份加载、表单被清空、慢业务请求阻塞首屏。
- [x] T015 复用已确认身份，后台刷新与并发合并，保留页面；统一处理服务端拒绝和缓存失效。
- [x] T016 验证角色撤回、停用、网络失败和迟到响应，执行回归并记录交付。
