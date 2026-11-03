# Tasks: 融媒体中心部门对接微信小程序 V1

**Input**: 设计文档 `specs/001-media-collaboration-v1/`（plan.md、spec.md、research.md、data-model.md、contracts/）

**Prerequisites**: plan.md、spec.md 已就绪；技术栈 = 原生微信小程序 + 微信云开发

**Tests**: 本项目宪章 VII 强制要求关键业务逻辑自动化测试，故为并发认领、凭证一次性绑定、
自动关闭、权限矩阵、统计口径、自审禁止等关键逻辑生成测试任务（非可选）。

**Organization**: 任务按用户故事分组，每个故事可独立实现与验收。

## 格式约定

`- [ ] [ID] [P?] [Story?] 描述（含文件路径）`
`[P]` = 可并行（不同文件、无未完成依赖）；`[Story]` = 所属用户故事。

**路径根**：`miniprogram/`（前端）、`cloudfunctions/`（云函数）、`tests/`（测试）。

---

## Phase 1: Setup（共享基础设施）

**Purpose**: 项目初始化与结构搭建

- [x] T001 创建项目结构 per plan.md：`miniprogram/`、`cloudfunctions/`、`tests/` 三层目录
- [x] T002 [P] 创建小程序基础文件 `miniprogram/app.js`（含 `wx.cloud.init({ env })`）、`miniprogram/app.json`（页面路由/tabBar）、`miniprogram/app.wxss`、`miniprogram/project.config.json`、`miniprogram/sitemap.json`
- [x] T003 [P] 配置 ESLint + Prettier：仓库根 `.eslintrc.js`、`.prettierrc`，覆盖 `miniprogram/` 与 `cloudfunctions/`（宪章 VI）
- [x] T004 [P] 配置 Jest：`tests/jest.config.js` + 根 `package.json` 测试脚本（`test:unit`/`test:contract`/`test:integration`），mock 云数据库与云调用

---

## Phase 2: Foundational（阻塞前提）

**Purpose**: 所有用户故事开始前必须完成的云函数共享基础设施与数据集合

**⚠️ CRITICAL**: 未完成本阶段前不得开始任何用户故事实现

- [x] T005 创建 `cloudfunctions/_shared/db.js`：云数据库初始化与事务封装（`runTransaction`）
- [x] T006 [P] 创建 `cloudfunctions/_shared/errors.js`：错误码常量 + 统一响应包装（按 `contracts/README.md` 错误码枚举 AUTH_/INV_/ACT_/TASK_/CLAIM_/DEL_/CLOSE_/CONF_/GEN_）
- [x] T007 创建 `cloudfunctions/_shared/auth.js`：鉴权中间件（`code2session`→openid→绑定成员→当前有效角色；对象/字段权限校验，NFR-001/007）
- [x] T008 创建 `cloudfunctions/_shared/permission.js`：角色×对象×字段权限矩阵（CL-010：行政/负责人/干事/管理员可见范围；CL-013 兼任按显式角色合并、禁自审；单一管理员不自动获业务权）
- [x] T009 [P] 创建 `cloudfunctions/_shared/audit.js`：只追加审计写入 helper（CL-015；主体+当时角色+时间+类型+对象+结果+前后内容）
- [x] T010 [P] 创建 `cloudfunctions/_shared/notify.js`：通知生成 helper（按「事件 + 接收人」去重，CL-008）
- [x] T011 创建数据集合初始化清单/脚本 `cloudfunctions/_shared/initCollections.js`：members、invitations、wechatBindings、activities、activityDecisions、tasks、taskParticipants、exitRequests、submissions、teacherReviews、auditLogs、notifications、configs（据 `data-model.md`），并在部署时配置各集合安全规则为「仅云函数可读写、禁止小程序客户端直连」
- [x] T012 [P] 单元测试：权限矩阵裁剪结果 in `tests/unit/permission.test.js`（NFR-007、CL-010/013）
- [x] T013 [P] 单元测试：错误码与响应包装 in `tests/unit/errors.test.js`

- [x] T013a [P] 实现 `cloudfunctions/_shared` 共享代码打包/复制机制（构建脚本或公共层），使各云函数在部署时能引用 `_shared`（auth/errors/permission/audit/notify/db）
- [x] T013b [P] 契约测试：小程序客户端 SDK 直连云数据库被安全规则拒绝 in `tests/contract/db-security.test.js`（S1、NFR-001、宪章 IV）

**Checkpoint**: 基础与共享中间件就绪，用户故事可并行开始

---

## Phase 3: User Story 1 - 内部成员受邀使用与权限管理 (Priority: P1) 🎯 MVP

**Goal**: 管理员预建档案、发放一次性邀请凭证，成员绑微信后依档案角色授权；停用/调角色保留历史。

**Independent Test**: 用预置档案+凭证，验证邀请绑定、越权拒绝、停用与角色调整。

### Tests for User Story 1

- [x] T014 [P] [US1] 契约测试：凭证一次性绑定（重复/并发/撤销/过期均不二次绑定）in `tests/contract/auth.bind.test.js`（AUTH-002/003、CL-004、NFR-002、SC-002）
- [x] T015 [P] [US1] 契约测试：无邀请不可注册、不可自提权 in `tests/contract/auth.deny.test.js`（AUTH-005、NFR-001、SC-001）

### Implementation for User Story 1

- [x] T016 [P] [US1] 实现 `cloudfunctions/auth/index.js` action `login`：`wx.login` code → 云调用 `auth.code2session` 换 openid → 返回绑定状态（AUTH-003）
- [x] T017 [US1] 实现 `cloudfunctions/auth/index.js` action `bindInvitation`：核验凭证到期/撤销/本人核验，事务原子 `unused→used`，绑定已有成员档案（AUTH-003、CL-004、NFR-002）
- [x] T018 [US1] 实现 `cloudfunctions/auth/index.js` action `revokeInvitation`/`rebind`：撤销未用凭证、管理员受控换绑（CL-004、AUTH-007）
- [x] T019 [P] [US1] 实现 `cloudfunctions/member/index.js` action `createMember`：管理员预建档案（AUTH-001、字段见 data-model.md members）
- [x] T020 [US1] 实现 `cloudfunctions/member/index.js` actions `updateMember`/`disableMember`/`listMembers`：角色调整与停用即时生效、保留历史、禁自提权（AUTH-006/007、CL-012/013）
- [x] T021 [US1] 实现 `cloudfunctions/config/index.js` actions `initFirstAdmin`/`update`：首位管理员受控初始化（含线下核验受控引导流程 + 一次性初始化脚本）+ 基础配置维护（CL-016、CFG-001；配置键限 data-model.md configs 范围）
- [x] T022 [US1] 实现 `miniprogram/pages/login/` 与 `miniprogram/services/auth.js`：登录绑定页（前端仅调云函数，不接触 openid）
- [x] T023 [P] [US1] 实现 `miniprogram/pages/admin/` 与 `miniprogram/services/member.js`：管理员建档/角色/启停/凭证发放 UI

**Checkpoint**: 身份与权限闭环可独立演示（MVP）

---

## Phase 4: User Story 2 - 行政录入与影像部审核活动 (Priority: P1)

**Goal**: 行政录入活动对接单，负责人承接/拒绝/要求补充，重大变更留痕复核。

**Independent Test**: 授权行政+负责人录入活动，验证三类审核决定与变更留痕。

### Tests

- [x] T024 [P] [US2] 契约测试：未承接不发任务、补充后重审、重大变更期间禁关闭 in `tests/contract/activity.review.test.js`（ACT-004/005、CL-011）

### Implementation

- [x] T025 [P] [US2] 实现 `cloudfunctions/activity/index.js` actions `createActivity`/`updateActivity`：七类字段录入与重要变更留痕（ACT-001/002/003/005）
- [x] T026 [P] [US2] 实现 `cloudfunctions/activity/index.js` actions `submitReview`/`reviewDecision`：承接/拒绝/要求补充，补充后重提（ACT-004、CL-011）
- [x] T027 [US2] 实现 `cloudfunctions/activity/index.js` actions `submitMajorChange`/`reviewMajorChange`：重大变更复核，原要求不覆盖（CL-011、ACT-005）
- [x] T028 [US2] 实现 `miniprogram/pages/activities/` 与 `miniprogram/services/activity.js`：活动建单/编辑列表
- [x] T029 [US2] 实现 `miniprogram/pages/review/`：负责人审核与重大变更复核 UI

**Checkpoint**: 活动录入+审核可独立演示

---

## Phase 5: User Story 3 - 组织、发布与调整影像任务 (Priority: P1)

**Goal**: 负责人创建整体小组/拆分任务、确定交付责任人、首次完整发布、范围变更、人员调整。

**Independent Test**: 已承接活动，分别准备整体小组与拆分任务，验证创建/发布/人员调整。

### Tests

- [x] T030 [P] [US3] 契约测试：首次完整发布门槛 + 范围变更整体生效 in `tests/contract/task.scope.test.js`（CL-001/002、CLOSE-004、NFR-004）

### Implementation

- [x] T031 [P] [US3] 实现 `cloudfunctions/task/index.js` action `createTask`：整体小组/拆分、交付物种类标记（photo/raw_video/edited_video）、交付责任人（TASK-001/002/003、CL-005/014）
- [x] T032 [US3] 实现 `cloudfunctions/task/index.js` action `publishFirstFullSet`：事务内一次性发布完整必要任务集合，记录 firstPublishedAt（TASK-010、CLOSE-001/004）
- [x] T033 [US3] 实现 `cloudfunctions/task/index.js` action `changeScope`：新增/取消/替换任务整体生效，历史不删（CL-002、NFR-004）
- [x] T034 [US3] 实现 `cloudfunctions/task/index.js` actions `assignParticipant`/`adjustParticipant`：直接分派立即生效、人员调整留痕、移出交付责任人须重指派（TASK-004/009、CL-003/012）
- [x] T035 [US3] 实现 `miniprogram/pages/tasks/` 与 `miniprogram/services/task.js`：任务发布/范围/人员 UI

**Checkpoint**: 任务组织与发布可独立演示

---

## Phase 6: User Story 4 - 自主认领、退出审批与补员 (Priority: P1)

**Goal**: 干事按可信受理次序认领开放任务，退出申请待批占位，批准释放名额并补员。

**Independent Test**: 设剩余名额与合格成员集合，验证并发认领、重复认领、待批退出与名额变化。

### Tests

- [x] T036 [P] [US4] 契约测试：并发认领不超额、不重复占位 in `tests/contract/claim.concurrent.test.js`（TASK-005/006、CL-017、NFR-003、SC-003）
- [x] T037 [P] [US4] 契约测试：退出待批占位、批准仅释放一次、调整/取消结束不再释放 in `tests/contract/exit.test.js`（TASK-007/008、CL-003/006、SC-004）

### Implementation

- [x] T038 [US4] 实现 `cloudfunctions/claim/index.js` action `claimTask`：事务内以可信服务唯一受理次序分配名额，生效时重验资格/状态/名额（TASK-005/006、CL-017、NFR-003）
- [x] T039 [US4] 实现 `cloudfunctions/claim/index.js` actions `requestExit`/`reviewExit`：退出待批占位、批准释放、拒绝保留、调整/取消结束（TASK-007/008、CL-003/006）
- [x] T040 [US4] 实现 `miniprogram/pages/tasks/` 认领/退出 UI 与 `miniprogram/services/claim.js`

**Checkpoint**: 认领与退出闭环可独立演示

---

## Phase 7: User Story 5 - 执行反馈、成果提交与分级审核 (Priority: P1)

**Goal**: 成员反馈进度/异常、提交个人贡献，交付责任人最终提交；普通素材负责人审核，成片初审+老师终审登记。

**Independent Test**: 普通素材任务与成片任务各一，验证提交、退回、重交与分级审核。

### Tests

- [x] T041 [P] [US5] 契约测试：自审拒绝 + 成片仅初审不得完成 + 终审缺必填不得完成 + 修改重审 in `tests/contract/delivery.review.test.js`（CL-013/014、DEL-003—006、SC-006）

### Implementation

- [x] T042 [P] [US5] 实现 `cloudfunctions/delivery/index.js` actions `reportProgress`/`submitContribution`/`finalSubmit`：进度反馈、个人贡献、交付责任人最终提交、版本不覆盖（DEL-001/002、CL-005）
- [x] T043 [US5] 实现 `cloudfunctions/delivery/index.js` action `reviewDeliverable`：普通素材负责人确认 / 成片负责人初审；禁自审（DEL-003/004/006、CL-013）
- [x] T044 [US5] 实现 `cloudfunctions/delivery/index.js` action `registerTeacherReview`：老师终审登记，区分实际老师与登记人，缺必填拒绝（DEL-005、CL-014）
- [x] T045 [US5] 实现 `miniprogram/pages/delivery/` 与 `miniprogram/services/delivery.js`：提交/审核/终审登记 UI

**Checkpoint**: 交付与分级审核可独立演示

---

## Phase 8: User Story 6 - 根据必要任务自动关闭活动 (Priority: P1)

**Goal**: 首次完整发布成功且有效必要任务全部审核完成后自动关闭，无行政二次确认。

**Independent Test**: 首完整集发布前后 + 全完成/未完成/空集合/已取消/待复核，验证自动关闭。

### Tests

- [x] T046 [P] [US6] 契约测试：五类反例（未发布完整/空集合/未完成/已取消/待复核）均不关闭，正例关闭 in `tests/contract/close.test.js`（CLOSE-001—005、CL-006、CL-011、SC-005）

### Implementation

- [x] T047 [US6] 实现 `cloudfunctions/close/index.js` action `judgeAutoClose`：事务内判定「首次完整发布成功 + 已承接未取消 + 无待复核变更 + 有效必要集合非空且全审核完成」并落库（CLOSE-001—005、NFR-004）
- [x] T048 [US6] 在 `cloudfunctions/delivery` 审核完成与 `cloudfunctions/task` 范围变更后触发 `judgeAutoClose`（或配置定时/消息触发），保证竞争互斥（NFR-004）

**Checkpoint**: 自动关闭闭环可独立演示

---

## Phase 9: User Story 7 - 行政直接取消活动并保留历史 (Priority: P1)

**Goal**: 行政直接取消未正常关闭活动，停止未完成工作、保留已完成事实与历史。

**Independent Test**: 未开始/已执行/有成果的活动各一，验证取消结果与历史保存。

### Tests

- [x] T049 [P] [US7] 契约测试：取消与关闭/认领/提交竞争互斥、历史保留、取消不重开 in `tests/contract/cancel.test.js`（CL-006、ACT-006/007、NFR-004/006、SC-007）

### Implementation

- [x] T050 [US7] 实现 `cloudfunctions/activity/index.js` action `cancelActivity`：事务内标取消、停止未完成任务、保留已完成事实与部分成果、已关闭则拒绝（ACT-006/007、CL-006）
- [x] T051 [US7] 在 `miniprogram/pages/activities/` 增加取消入口

**Checkpoint**: 取消闭环可独立演示

---

## Phase 10: User Story 8 - 变更历史、进度查看与系统内通知 (Priority: P1)

**Goal**: 授权查看进度、系统内通知去重、审计只追加与按权限裁剪。

**Independent Test**: 预置事件集，验证授权查看、审计完整性与通知去重。

### Tests

- [x] T052 [P] [US8] 契约测试：通知按事件+接收人去重 + 审计只追加 + 越权裁剪 in `tests/contract/audit.notify.test.js`（CL-008/015、LOG-001—003、NOTIFY-001、NFR-005/007）

### Implementation

- [x] T053 [P] [US8] 实现 `cloudfunctions/notify/index.js` action `list`：按权限返回通知摘要（NOTIFY-001、CL-008）
- [x] T054 [P] [US8] 实现 `cloudfunctions/audit/index.js` action `query`：按时间/人/类型/对象查询，字段按 CL-010 裁剪，只追加不删（LOG-001—003、CL-015）
- [x] T055 [US8] 在 `cloudfunctions/activity`、`cloudfunctions/task` 增加进度查看 action（行政看 V1 进度，干事看开放与本人范围，VIEW-001、CL-010）
- [x] T056 [US8] 实现 `miniprogram/pages/notifications/` 与 `miniprogram/services/notification.js`

**Checkpoint**: 查看与通知可独立演示

---

## Phase 11: User Story 9 - 已关闭活动的独立关联补充工作 (Priority: P2)

**Goal**: 已关闭活动的新需求走独立补充任务，原状态与完成时间不变。

**Independent Test**: 以固定完成时间的已关闭活动为前置，验证补充录入、承接与独立完成。

### Tests

- [x] T057 [P] [US9] 契约测试：补充工作不改原关闭状态与完成时间 in `tests/contract/supplement.test.js`（SUP-001—005、SC-008）

### Implementation

- [x] T058 [US9] 实现 `cloudfunctions/supplement/index.js` actions `create`/`accept`：行政录入、负责人承接后发布（原活动须已关闭，SUP-001/002/003、CL-011）
- [x] T059 [US9] 在 `miniprogram/pages/activities/` 增加补充需求入口与 `miniprogram/services/supplement.js`

**Checkpoint**: 补充工作可独立演示

---

## Phase 12: User Story 10 - 基础工作统计 (Priority: P2)

**Goal**: 活动/任务/完成情况/成员参与四类统计，按北京自然月、先裁剪授权再汇总。

**Independent Test**: 用 SC-011 固定数据集核对统计结果。

### Tests

- [x] T060 [P] [US10] 契约测试：SC-011 固定数据口径逐项一致 in `tests/contract/stat.test.js`（STAT-001、CL-009、SC-011）

### Implementation

- [x] T061 [US10] 实现 `cloudfunctions/stat/index.js` action `query`：活动/任务/完成率/参与按自然月口径，先按权限裁剪再汇总（STAT-001、CL-009、NFR-007）
- [x] T062 [US10] 实现 `miniprogram/pages/statistics/` 与 `miniprogram/services/stat.js`

**Checkpoint**: 统计可独立演示

---

## Phase 13: Polish & Cross-Cutting Concerns

**Purpose**: 跨故事收尾与端到端验证

- [x] T063 [P] 跨函数集成测试：范围变更/取消/关闭竞争的事务一致性 in `tests/integration/consistency.test.js`（NFR-004）
- [ ] T064 按 `quickstart.md` 执行 12 条端到端验证场景并记录结果（**未执行**：需真实微信云环境与已部署集合）
  - 2026-11-03证据备注：[docs/verification-checklist.md](../../docs/verification-checklist.md) 阶段3记载2026-10-31在现有共享云环境完成真机验收，12项中11项通过；3.5“并发认领不超额”仅部分通过（已验证重复认领拦截CLAIM_DUP，未用第二干事身份验证名额耗尽）。因3.5未闭合且本场景以邀请凭证流程为前提（默认准入已由005取代），T064保持未勾选；补测纳入006 Test环境回归（V020/T034）。
- [x] T065 [P] 权限矩阵与错误码集中复核，`tests/unit/permission.test.js` 与 `tests/unit/errors.test.js` 全绿（宪章 VI/IV）
- [x] T066 安全加固复核：凭证明文不入日志不入库、秘密不入普通日志、无公开注册入口（CL-004、宪章 IV）
- [x] T067 [P] 复核所有云函数业务 action 均已接入 `_shared/audit` 与 `_shared/notify`，覆盖 US2—US7 每次业务变更（C1、LOG/NOTIFY/NFR-005）

**验证证据（2026-10-30）**：`npm test` 24 个套件 / 141 项测试全绿；`npm run lint` 通过；
R01—R17 均有对应回归测试（entry、identity-bootstrap、store、state-guards、review-loop、historical-audit、stat-beijing 等）。
T064 与真实云数据库安全规则仍需在部署环境执行，不在本地测试范围内。

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: 无依赖，立即开始
- **Foundational (Phase 2)**: 依赖 Setup，**阻塞所有用户故事**
- **User Stories (Phase 3+)**: 均依赖 Foundational 完成
- **Polish (Phase 13)**: 依赖目标用户故事完成

### User Story Dependencies

- **US1 (P1)**: 依赖 Foundational；是 US2—US10 的身份/权限基础（但各故事可用预置身份独立测试）
- **US2 (P1)**: 依赖 Foundational + US1 的成员/角色；活动是 US3 任务的前置
- **US3 (P1)**: 依赖 US2（需已承接活动）；US4 认领依赖 US3 任务
- **US4 (P1)**: 依赖 US3
- **US5 (P1)**: 依赖 US3/US4（需任务与成员）
- **US6 (P1)**: 依赖 US3（完整任务集）+ US5（审核完成判定）
- **US7 (P1)**: 依赖 US2（活动）+ US3（任务）；与 US6 关闭竞争互斥
- **US8 (P1)**: 横切，依赖 US1（权限）+ 各事件发生方；实现可提前
- **US9 (P2)**: 依赖 US2/US6（原活动已关闭）
- **US10 (P2)**: 依赖 US2/US3/US5（需活动/任务/完成事实）

### 并行机会

- Phase 1/2 内所有 `[P]` 任务可并行（不同文件）
- Foundational 完成后，US1 与 US8（纯横切）可先行；US2→US3→US4→US5→US6 为主干依赖链
- 各故事内 `[P]` 契约测试可先写并先失败，再实现
- US9、US10 为 P2，可在 P1 主干稳定后并行推进

### 每故事内顺序

测试（先写、先失败）→ 云函数 backend action → 前端 services/pages → checkpoint 独立验证

---

## 实施策略

### MVP First（US1）

1. Phase 1 Setup → 2. Phase 2 Foundational（关键阻塞）→ 3. Phase 3 US1 → 4. **STOP & VALIDATE** US1 独立验收（凭证绑定/越权拒绝）

### 增量交付

1. Setup + Foundational → 基础就绪
2. US1 → 独立验收 → 演示（MVP：身份与权限）
3. US2→US3→US4→US5→US6 → 逐故事独立验收 → 演示（核心协作闭环）
4. US7 → 取消闭环 → US8 → 审计通知 → US9/US10 → 补充与统计
5. Polish + quickstart 端到端验证

### 提交约定

每个任务或逻辑组完成后提交，提交说明关联需求编号（宪章 VIII）。