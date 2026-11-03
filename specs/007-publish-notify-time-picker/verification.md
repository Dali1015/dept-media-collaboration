# CR-004 验收记录与追踪

日期：2026-11-03；状态：全部运行用例未执行。O＝离线（FakeStore/Jest），T＝上线后在 Production 上做真机验收（006 Test 相关门禁不适用，Nywa 11-03 决定）。

## 验收用例

| 编号 | 方式 | 场景与期望 | 需求 | 现状 |
| --- | --- | --- | --- | --- |
| CV01 | O | 首次整体发布，全部有效干事各收一条 `task_published` | CR004-FR-001 | 已有合同测试，本轮未运行 |
| CV02 | O | 重复首次发布不产生重复通知 | CR004-FR-001 | 无专门用例 |
| CV03 | O | 范围新增通知全部干事；仅删除不通知 | CR004-FR-002 | 新增已有合同测试；删除场景无用例 |
| CV04 | O | 停用干事不收通知；发布失败无通知 | CR004-FR-003 | 无专门用例 |
| CV05 | O | 直接分派仍发 `task_assigned` | CR004-FR-004 | 已有合同测试，本轮未运行 |
| CV06 | T | 活动时间选择器保存/回显、历史文本保留、红字校验 | CR004-FR-005/006 | 未执行 |
| CV07 | T | 工作台按活动分组；“保存并发布”一并发布全部草稿的行为和提示 | CR004-FR-007 | 未执行 |
| CV08 | T | 新建任务默认开放认领且可切换 | CR004-FR-008 | 未执行 |
| CV09 | T | 通知页显示“任务已发布”及任务名；多干事真机接收 | CR004-FR-001/002 | 未执行 |
| CV10 | O | 首次发布混合模式：全员通知仅含开放认领任务；全为直接分派时无全员通知 | CR004-FR-009 | 已实现（tests/contract/task.scope.test.js CV10 用例），待真机验收 |
| CV11 | O | 范围新增仅直接分派无全员通知；混合时仅列开放认领 | CR004-FR-009 | 已实现（tests/contract/task.scope.test.js CV11 用例），待真机验收 |
| CV12 | T | 干事端通知页不出现他人直接分派任务名 | CR004-FR-009 | 未执行 |
| CV13 | T | “保存并发布”存在其他草稿时弹出确认并列出全部草稿；取消无写入且表单保留；已发布或无草稿时不弹 | CR004-FR-010 | 已实现，待真机验收 |
| CV14 | O | `supplement.accept` 开放认领通知全部有效干事（停用排除、去重、失败回滚）；直接分派不通知全员，发起人仍收 `supplement_accepted` | CR004-FR-011 | 已实现（tests/contract/supplement.test.js CV14 用例），待真机验收 |
| CV15 | T | 补充工作承接后干事真机收到“任务已发布” | CR004-FR-011 | 未执行 |

## 追踪

| 需求 | 验收 | 用例 | 代码位置 |
| --- | --- | --- | --- |
| CR004-FR-001 | AC1、AC2 | CV01、CV02、CV09 | cloudfunctions/task/logic.js `task.publishFirstFullSet` |
| CR004-FR-002 | AC3 | CV03、CV09 | cloudfunctions/task/logic.js `task.changeScope` |
| CR004-FR-003 | AC4 | CV04 | _shared/notify.js `roleRecipients`/`writeNotify`（未改动，被调用） |
| CR004-FR-004 | AC5 | CV05 | cloudfunctions/task/logic.js 直接分派 |
| CR004-FR-005 | AC6、AC7 | CV06 | miniprogram/pages/activities/* |
| CR004-FR-006 | AC8 | CV06 | miniprogram/pages/activities/* |
| CR004-FR-007 | AC9、AC10 | CV07 | miniprogram/pages/tasks/* `onSaveAndPublish` |
| CR004-FR-008 | AC11 | CV08 | miniprogram/pages/tasks/tasks.js `modeIndex` |
| CR004-FR-009 | AC12～AC14 | CV10～CV12 | cloudfunctions/task/logic.js `publishFirstFullSet`、`changeScope`（tasks.md T002～T003、T005～T006） |
| CR004-FR-010 | AC15、AC16 | CV13 | miniprogram/pages/tasks/tasks.js `onSaveAndPublish`（T008） |
| CR004-FR-011 | AC17、AC18 | CV14、CV15 | cloudfunctions/supplement/logic.js `supplement.accept`（T004、T007） |

## 关闭条件

- spec.md总体“变更理由”及R1由用户确认（R2/R3/R4已于2026-11-03决定，由CR004-FR-009～011收紧）；
- tasks.md T001～T012完成，CV10～CV15通过；
- CV01～CV05离线通过（获批运行测试后）；
- CV06～CV09、CV12、CV13、CV15 上线后在 Production 上做真机验收（006 Test 相关门禁不适用，Nywa 11-03 决定）。