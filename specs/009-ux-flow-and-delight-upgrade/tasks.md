# Tasks: 交互顺手度、视觉精修与五大创新体验升级

**Input**: [spec.md](./spec.md) & [plan.md](./plan.md)

## Phase 1: 规格建档与契约梳理

- [x] T001 生成 `specs/009-ux-flow-and-delight-upgrade/{spec.md,plan.md,tasks.md,checklists/requirements.md}` 并更新 `.specify/feature.json`

## Phase 2: 云函数信息闭环与统计档案增强

- [x] T002 [P] 在 `cloudfunctions/activity/logic.js` 为 `activity.list` 附加 `latestDecision`（FR-004）
- [x] T003 [P] 在 `cloudfunctions/task/logic.js` 为 `task.list` 附加 `activityTime`、`activityPlace`、`contributionCount` 与合规 `latestReturnReason`（FR-004）
- [x] T004 [P] 在 `cloudfunctions/delivery/logic.js` 补全异常、初审、终审通知中的 `taskName` 与退回 `reason`（FR-004）
- [x] T005 [P] 在 `cloudfunctions/guidance/logic.js` 为 `guidance.taskGuidance` 补充活动重点/需求、合规截止日期与退回原因及 `viewer` 标记（FR-003, FR-004）
- [x] T006 [P] 在 `cloudfunctions/stat/logic.js` 为 `stat.query` 增加近 6 月 `trend`、`prevMonth` 与本人隔离的 `personalArchive`（FR-004, FR-011）

## Phase 3: 纯前端公共工具、导航秩序与视觉组件系统

- [x] T007 [P] 新增 `miniprogram/utils/{haptics,schedule,notice-parser,subscribe}.js` 四个独立纯工具模块（FR-006, FR-008, FR-009, FR-010）
- [x] T008 更新 `miniprogram/utils/navigation.js`（业务优先 Tab 顺序与首页规则）及 `miniprogram/utils/session.js`（通知直达退出审批入口）（FR-007, FR-004）
- [x] T009 升级 `miniprogram/styles/tokens.wxss` 与 `miniprogram/app.wxss`（`.search-lens`、`.apple-check`、`.date-badge`、`.flow-stepper`、`.sticky-action-bar`、`.todo-strip`、`.calendar-card`、`.clash-banner`、`.quota-stepper`、语义空状态图标）（FR-003, FR-006, FR-008）

## Phase 4: 活动、审核与详情页改造

- [x] T010 升级 `miniprogram/pages/activities/activities.{wxml,js,wxss}`：日历视图与撞期雷达、粘贴通知拆单、「创建并提交审核」、待办条、补充/取消改 Sheet、表单防误触关闭保护（FR-001, FR-002, FR-005, FR-008, FR-009, FR-010, FR-012）
- [x] T011 升级 `miniprogram/pages/activities/activity-detail.{wxml,js,wxss}`：4 节点流程条、最新审核意见卡片、底部悬浮操作栏（含页面内编辑/变更/补充/取消/审核抽屉）、分享招募入口（FR-003, FR-004, FR-010）
- [x] T012 升级 `miniprogram/pages/review/review.{wxml,js,wxss}`：承接前撞期预警、承接成功一键引导去排班、触感与语义空态（FR-005, FR-008）

## Phase 5: 任务、交付与指导维护页改造

- [x] T013 升级 `miniprogram/pages/tasks/tasks.{wxml,js,wxss}`：首屏待办聚合条（零干事多余请求）、日历与日期铭牌、胶囊与步进器表单、范围/退出改 Sheet、群招募分享卡、退出审批深度跳转（FR-001, FR-002, FR-005, FR-008, FR-010, FR-012）
- [x] T014 升级 `miniprogram/pages/tasks/task-detail.{wxml,js,wxss}`：4 节点流程条、拍摄重点/需求/退回原因展示、底部悬浮操作栏（认领/执行/交付/退出/排班）、转发招募（FR-003, FR-004, FR-010）
- [x] T015 升级 `miniprogram/pages/delivery/delivery.{wxml,js,wxss}`：拆分「开始执行」与异常上报、直接展示退回原因、贡献抽屉一键「贡献并最终送审」、脏表单防误触保护（FR-002, FR-004, FR-005, FR-010）
- [x] T016 升级 `miniprogram/pages/guidance/guidance.{wxml,js,wxss}`：横向类型胶囊、新建类型 Sheet、编辑器自动滚屏、关键画面上移/下移与删前确认、Apple 圆形复选框（FR-001, FR-005, FR-006）

## Phase 6: 通知、统计、成员与登录页改造

- [x] T017 升级 `miniprogram/pages/notifications/notifications.{wxml,js,wxss}`：按类型匹配 5 类双色图标、相对时间文案、精准跳转至退出审批等落点（FR-004, FR-006）
- [x] T018 升级 `miniprogram/pages/statistics/statistics.{wxml,js,wxss}`：当月禁用右翻与「回本月」、完成率仪表盘、6 月趋势柱图、环比对比、干事「我的影像成长档案」与简报复制（FR-005, FR-011）
- [x] T019 升级 `miniprogram/pages/admin/admin.{wxml,js,wxss}` 与 `miniprogram/pages/login/login.js`：替换全部绿方框为 Apple 圆形勾选与胶囊、退回/停用改 Sheet、已停用沉底排序、申请接入订阅消息预留口（FR-001, FR-006, FR-010）

## Phase 7: 自动化测试更新、静态全量核查与文档收尾

- [x] T020 更新 `tests/unit/session.test.js`，新增 `tests/unit/ux-helpers.test.js` 与 `tests/contract/ux-enhancements.test.js`；完成自动化或受限环境说明下的全量静态契约核查并生成 `specs/009-ux-flow-and-delight-upgrade/verification.md`

## 2026-11-23 后续检查与工具集成（用户要求）

- [x] T021 复核 Antigravity 留存改动并运行全量测试、lint、format；更新加入申请退回测试以覆盖新 Sheet 的空原因校验与完整往返流程。
- [x] T022 单独提交本批前后端、工具模块、测试及 009 规格；生成并验证固定构建，保留其他已有整理改动。
- [x] T023 获得本次具体构建的云端更新批准后，从固定产物更新 5 个业务 logic.js 及 13 个构建版本标记；保留云配置、权限及数据。
- [x] T024 微信开发者工具运行新构建，核对登录、导航、日历、表单及统计；真实业务写入、上传手机体验版或正式发布不自动包含。

执行结果：b8dcb6e 已提交，构建 prod-20261123-095524-b8dcb6ee；18 个获准文件增量部署成功，13 函数下载比对一致，工具内复核通过。详见 verification.md。本轮未更新手机体验版。
