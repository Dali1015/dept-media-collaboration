# Tasks: CR-001 标准化拍摄指导 MVP

**Input**: `specs/002-shooting-guidance-mvp/`（plan.md、spec.md、research.md、data-model.md、contracts/、quickstart.md）

**Prerequisites**: V1 已实现并通过 141 项测试；本特性只新增指导能力，不改 V1 业务规则。

**Tests**: 宪章 VII 要求关键逻辑自动化测试，以下测试任务为必需项。

**Organization**: 按 4 个用户故事分阶段，每个故事可独立实现与验收。

## 格式约定

`- [ ] [ID] [P?] [Story?] 描述（含文件路径）`

---

## Phase 1: Setup（共享基础设施增量）

**Purpose**: 常量、错误码、权限、确定性 ID 与集合清单。

- [x] T001 [P] 在 `cloudfunctions/_shared/constants.js` 新增 5 个集合（`guidanceTypes`、`guidanceTemplates`、`guidanceEnabled`、`taskGuidanceSnapshots`、`taskCheckStates`）与模板/匹配/自查状态枚举；集合总数 14 → 19
- [x] T002 [P] 在 `cloudfunctions/_shared/errors.js` 新增 `GUIDE_TYPE_INVALID`、`GUIDE_TEMPLATE_INVALID`、`GUIDE_MISSING_SAMPLE`、`GUIDE_BAD_STATE`、`GUIDE_NOT_MATCHED`、`GUIDE_ITEM_INVALID`
- [x] T003 [P] 在 `cloudfunctions/_shared/permission.js` 新增 guidance 对象字段矩阵与 `ACTION_ROLES`（负责人维护、干事自查、行政摘要、管理员无默认权）
- [x] T004 [P] 在 `cloudfunctions/_shared/ids.js` 新增 `checkStateId(taskId, memberId)` 等确定性 ID（快照 `_id = taskId`、启用索引 `_id = typeId`）
- [x] T005 更新 `tests/contract/db-security.test.js` 集合清单与数量断言为 19

**Checkpoint**: 常量、权限、错误码就绪。

---

## Phase 2: Foundational（阻塞前提）

**Purpose**: guidance 云函数骨架、快照共享 helper、活动类型字段。

- [x] T006 创建 `cloudfunctions/guidance/index.js`（`makeMain(actions, 'guidance')`）、`package.json`（`wx-server-sdk ~2.6.3`）
- [x] T007 创建 `cloudfunctions/_shared/guidanceSnapshot.js`：适用性判断（photo 或 composite+photo）、匹配 `activities.guidanceTypeId → guidanceEnabled → 模板`、复制完整快照；仅 doc 级操作，供 task/supplement 事务调用
- [x] T008 在 `cloudfunctions/activity/logic.js` 的 `createActivity`/`updateActivity` 支持可选 `guidanceTypeId`（校验类型存在且 active；不改变原必填与审核流）
- [x] T009 在 `cloudfunctions/supplement/logic.js` 的 `supplement.create` 支持可选 `guidanceTypeId`，缺省继承原活动；不修改原活动
- [x] T010 在 `miniprogram/app.json` 注册 `pages/guidance/guidance` 与 `pages/tasks/task-detail`

**Checkpoint**: 新云函数与共享 helper 可被后续故事引用。

---

## Phase 3: User Story 1 - 维护按活动类型组织的真实拍摄指导（P1）

**Goal**: 负责人维护类型与模板、上传真实样片、启用/停用；同类型唯一启用。

**Independent Test**: 无样片模板启用被拒；补已核验样片后可启用；同类型切换后仅一份启用。

### Tests

- [x] T011 [P] [US1] 契约测试：模板启用校验、单一启用、保存版本递增、审计 in `tests/contract/guidance.template.test.js`

### Implementation

- [x] T012 [US1] 实现 `guidance.createType`/`listTypes`（`cloudfunctions/guidance/logic.js`），类型名称必填、负责人权限、审计
- [x] T013 [US1] 实现 `guidance.saveTemplate`：校验 `typeId`、frames 顺序唯一、checklist itemId 唯一；补全 frameId/sampleId/itemId；`version + 1`；审计
- [x] T014 [US1] 实现 `guidance.enableTemplate`：每关键画面至少一张 `fileId + verifiedBy + verifiedAt` 样片；事务内写 `guidanceEnabled[typeId]` 并将原启用模板置 disabled；审计
- [x] T015 [US1] 实现 `guidance.disableTemplate`：事务内清空启用索引并置 disabled；审计
- [x] T016 [US1] 实现 `guidance.listTemplates`（负责人）并按需裁剪字段
- [x] T017 [P] [US1] 创建 `miniprogram/services/guidance.js`：类型/模板/启用/停用封装
- [x] T018 [US1] 创建 `miniprogram/pages/guidance/guidance.*`：类型列表、模板编辑、关键画面与自查条目、`wx.chooseMedia` + `wx.cloud.uploadFile` 样片、核验勾选、启用/停用

**Checkpoint**: 负责人可在页面上完成模板准备与启用；US2 可开始。

---

## Phase 4: User Story 2 - 发布摄影任务时匹配并固定指导快照（P1）

**Goal**: 适用任务首次发布时自动匹配唯一启用模板并同事务固定完整快照；无匹配仍可发布。

**Independent Test**: 有模板/无类型/无启用/停用/不适用五类任务发布结果正确；模板更新后旧快照不变。

### Tests

- [x] T019 [P] [US2] 契约测试：匹配/无类型/无启用/停用/不适用、快照不可变、模板 V1/V2 对照、补充任务独立匹配 in `tests/contract/guidance.publish.test.js`

### Implementation

- [x] T020 [US2] 在 `cloudfunctions/task/logic.js` 的 `publishFirstFullSet` 事务内为每个适用任务调用 `guidanceSnapshot.buildForTask`；快照失败使整体发布回滚
- [x] T021 [US2] 在 `cloudfunctions/task/logic.js` 的 `changeScope` 事务内为新增并发布任务生成各自快照
- [x] T022 [US2] 在 `cloudfunctions/supplement/logic.js` 的 `supplement.accept` 事务内为补充任务生成快照（按补充自身类型）
- [x] T023 [US2] 在 `miniprogram/pages/activities/activities.*` 增加指导类型选择器（新建/编辑），提交 `guidanceTypeId`
- [x] T024 [US2] 在补充需求录入流程增加类型选择（默认继承原活动类型）

**Checkpoint**: 发布即产生快照；原发布、关闭与补充规则不变。

---

## Phase 5: User Story 3 - 原任务详情阅读指导并个人自查（P1）

**Goal**: 成员在原任务详情查看指导与样片，独立记录本人自查；终态只读。

**Independent Test**: 两名成员勾选互不覆盖；代勾拒绝；行政仅摘要；终态只读。

### Tests

- [x] T025 [P] [US3] 契约测试：访问裁剪、两名成员隔离、代勾/终态拒绝、行政摘要、不适用提示 in `tests/contract/guidance.check.test.js`

### Implementation

- [x] T026 [US3] 实现 `guidance.taskGuidance`：负责人全量 + 成员自查；干事授权任务快照 + 本人记录；行政仅摘要；返回 `readOnly` 与 `applicable`
- [x] T027 [US3] 实现 `guidance.setCheck`：事务内校验任务/活动/参与状态、快照匹配、itemId 属于清单；写入 `taskCheckStates` 与 history；审计
- [x] T028 [US3] 创建 `miniprogram/pages/tasks/task-detail.*`：任务信息、指导来源/版本、关键画面与样片（`image binderror` 提示不可读）、自查勾选
- [x] T029 [US3] 在 `miniprogram/pages/tasks/tasks.*` 增加进入任务详情入口；干事只看到授权任务
- [x] T030 [US3] 在 `miniprogram/services/guidance.js` 增加 `taskGuidance`/`setCheck` 封装

**Checkpoint**: 指导在任务详情可用，自查与审核/完成互不替代。

---

## Phase 6: User Story 4 - 增加指导但保留原协作闭环（P1）

**Goal**: 证明指导不改变 V1 分派、认领、退出、审核、关闭、统计与补充规则。

### Tests

- [x] T031 [P] [US4] 回归测试：有指导/未匹配/自查全未完/全完成四种条件下，认领名额、退出、提交审核、自动关闭结论与 V1 一致 in `tests/contract/guidance.regression.test.js`
- [x] T032 [P] [US4] 集成测试：模板保存/停用与任务发布并发，快照版本不混用、先停用不参与新匹配 in `tests/integration/guidance-consistency.test.js`
- [x] T033 [US4] 统计回归：指导条目与自查不增加活动/任务/参与/完成率 in `tests/contract/stat.test.js`（新增断言）

**Checkpoint**: V1 全部既有测试仍通过。

---

## Phase 7: Polish & Cross-Cutting

- [x] T034 [P] 更新 `specs/002-shooting-guidance-mvp/quickstart.md` 验证步骤与实现差异（若实现调整）
- [x] T035 全量 `npm test`、`npm run lint`、`npm run format:check` 通过；修复回归
- [x] T036 更新 `specs/002-shooting-guidance-mvp/tasks.md` 勾选与验证证据
- [x] T037 提交并推送 002 分支（关联 CR001-FR 编号）

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)** → 用户故事。
- **US1** 必须先完成（US2 依赖类型/模板/启用索引）。
- **US2** 完成后 US3 才能有快照可读；US3 的页面可先用预置快照开发。
- **US4** 横切回归，建议在 US2/US3 实现后执行。
- 每完成一个逻辑组提交 Git（中文说明，关联 CR001-FR）。

### Parallel Opportunities

- T001—T004 可并行（不同共享文件）。
- T011 与 T012—T016 可并行（测试先行）。
- T019 与 T020—T022 可并行（测试先行）；T023/T024 前端可并行。
- T025 与 T026/T027 可并行；T028/T029/T030 前端可并行。
- T031—T033 可在 US2/US3 完成后并行。

## Implementation Strategy

1. 完成 Phase 1/2，跑通现有 141 项测试（确保增量不破坏 V1）。
2. 完成 US1（模板可启用）→ 提交。
3. 完成 US2（发布快照）→ 提交。
4. 完成 US3（详情与自查）→ 提交。
5. 完成 US4 回归与 Polish → 全量验证、提交、推送。

**MVP 范围**：US1 + US2（模板维护 + 发布快照），已能保证“发布即有指导或明确未匹配”；US3 提供执行期阅读与自查，是完整业务闭环的必需部分。

**验证证据（2026-10-30）**：`npm test` 29 个套件 / 162 项测试全绿；`npm run lint` 通过。
新增回归：`guidance.template.test.js`、`guidance.publish.test.js`、`guidance.check.test.js`、
`guidance.regression.test.js`、`integration/guidance-consistency.test.js`；既有 V1 测试全部保持通过。
真实样片内容、云存储可读性与云数据库安全规则需在部署环境验证，不在本地测试范围。
