# CR-004 实施任务（收紧变更 CR004-FR-009～011）

依据 spec.md“已批准变更要求”（2026-11-03 Nywa决定）与 verification.md。本清单不构成执行授权：编码、运行测试/同步脚本、部署均需单独授权；不得在现有共享环境（Production）验证。宪章VII要求关键逻辑先写测试并观察失败。

## Phase 1 准备

- [ ] T001 获得实现授权后，从main建立实现分支（命名按授权确定），确认 `.specify/feature.json` 指向的特性与本次工作一致或显式指定 specs/007-publish-notify-time-picker

## Phase 2 测试先行（应先失败）

- [x] T002 [P] [US4] 在 tests/contract/task.scope.test.js 新增：首次整体发布混合模式时全员通知只含开放认领任务；全为直接分派时不写全员通知（CV10）
- [x] T003 [P] [US4] 在 tests/contract/task.scope.test.js 新增：范围新增仅直接分派不发全员通知、混合时只列开放认领（CV11）
- [x] T004 [P] [US4] 在 tests/contract/supplement.test.js 新增：开放认领承接通知全部有效干事、停用排除、重复去重、失败无通知；直接分派不发全员通知且 `supplement_accepted` 保持（CV14）

## Phase 3 实现

- [x] T005 [US4] 在 cloudfunctions/task/logic.js `task.publishFirstFullSet` 按 `mode === TASK_MODE.OPEN_CLAIM` 过滤通知摘要的 taskIds/taskNames，过滤后为空则不调用全员 writeNotify（CR004-FR-009）
- [x] T006 [US4] 在 cloudfunctions/task/logic.js `task.changeScope` 对新增任务做同样过滤，且仅在存在开放认领新增任务时才查询 roleRecipients 并通知（CR004-FR-009）
- [x] T007 [US4] 在 cloudfunctions/supplement/logic.js `supplement.accept` 事务外取 `roleRecipients(store, ['image_staff'])`，任务为开放认领时在同一事务内写 `task_published` 通知（eventId 采用 `task_published:<补充活动ID>`，摘要含活动ID/名称、任务ID/名称），保留原 `supplement_accepted`（CR004-FR-011）
- [x] T008 [US4] 在 miniprogram/pages/tasks/tasks.js `onSaveAndPublish`：活动未首次发布且有其他草稿时，在 createTask 之前以 wx.showModal 列出将发布的全部草稿名（含新任务），取消则直接返回不写入；名单过长时截断并注明总数（CR004-FR-010）
- [x] T009 [P] [US4] 为 T008 的待发布草稿名单计算抽出纯函数并补单元测试（若页面逻辑可测），否则在 verification.md 记录手工用例 CV13
- [x] T010 [P] 更正 cloudfunctions/auth/logic.js 第273行过时注释：openid 由平台上下文 `cloud.getWXContext()` 取得（见 _shared/db.js `getCallerOpenid`），不经 code2session；同时在注释或 verification.md 记录 `auth.rebind` 的 `args.code` 回退会被当作openid（风险R7），不改变行为

## Phase 4 验证与收尾

- [x] T011 获授权后运行 sync-shared（如涉及 _shared）与 Jest 全量测试，记录结果至 verification.md（CV10、CV11、CV14 及原 CV01～CV05）——6a5d64d 全量通过（654 项）
- [ ] T012 上线后在 Production 上做真机验收：CV12、CV13、CV15（006 Test 相关门禁不适用，Nywa 11-03 决定）

## 依赖

T001→T002～T004（并行）→T005～T008→T009～T010→T011→T012。T010与功能无依赖，可随时并行。