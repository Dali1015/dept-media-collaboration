# CR-004 验收记录与追踪

日期：2026-11-03；状态：全部运行用例未执行。O＝离线（FakeStore/Jest），T＝006 Test环境真机。不得在现有共享环境（Production）执行。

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

## 关闭条件

- spec.md“变更理由”及R1/R2/R3由用户确认；
- CV01～CV05离线通过（获批运行测试后），CV06～CV09在006 Test环境通过；
- 并入006 V020/T034回归记录后，方可随003～005进入生产发布审批。