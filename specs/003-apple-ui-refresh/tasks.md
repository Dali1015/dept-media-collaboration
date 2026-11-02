# Tasks: 苹果风格界面改版

**Input**: [spec.md](spec.md)、[plan.md](plan.md)，对应 UI-001—008。

## Phase 1: Setup

- [x] T001 记录 `specs/003-apple-ui-refresh/` 规格、方案、契约和检查清单，保留既有品牌资料。

## Phase 2: Foundational

- [x] T002 建立 `miniprogram/styles/tokens.wxss` 与 `miniprogram/app.wxss` 共享视觉层，对应 UI-001/006/007。

## Phase 3: US1 日常浏览

- [x] T003 [US1] 改版 `miniprogram/pages/activities/activities.wxml` 与 WXSS，列表先于长表单，对应 UI-002/004。
- [x] T004 [US1] 改版 `miniprogram/pages/tasks/tasks.wxml` 与 WXSS，操作分组且保留绑定，对应 UI-002/005。
- [x] T005 [US1] 改版 `miniprogram/pages/notifications/`、`statistics/`、`review/`、`delivery/` 展示，对应 UI-001/004。

## Phase 4: US2 录入与详情

- [x] T006 [US2] 改版 `miniprogram/pages/login/`、`admin/`、`guidance/`，补齐持续字段标签，对应 UI-003。
- [x] T007 [US2] 改版 `miniprogram/pages/activities/activity-detail.*` 和 `tasks/task-detail.*`，保留指导异常与只读条件，对应 UI-004/005。

## Phase 5: US3 一致性与可读性

- [x] T008 [US3] 配置 `miniprogram/theme.json`、`app.json` 与 `assets/icons/` 原生导航主题和图标，对应 UI-007/008。
- [x] T009 [US3] 隔离渲染并检查浅深色、320/375/430 宽度、长内容和减少动态偏好，对应 UI-006/007。

## Phase 6: Validation

- [x] T010 核对原有事件与字段，执行业务回归、静态与格式检查，结果写入 `specs/003-apple-ui-refresh/verification.md`，对应 UI-005。

## Dependencies & Strategy

T001 → T002 → T003—T007 → T008 → T009—T010。先共享样式，再逐页改版，最后验证。不同页面可独立执行，本轮由单个代理顺序实现。US1 独立验收活动、任务、通知与统计；US2 独立验收表单和指导详情；US3 验收主题与宽度。可选自动提交钩子不执行，本轮不发布。
