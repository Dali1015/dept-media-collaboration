# Data Model: CR-001 标准化拍摄指导 MVP

**Feature**: `002-shooting-guidance-mvp` ｜ **Date**: 2026-10-30 ｜ **依据**: [spec.md](./spec.md)、[research.md](./research.md)

本文件只描述新增业务数据与既有文档的增量字段；V1 集合与状态机不改。所有集合沿用「仅云函数可读写」安全规则。

## 集合总览（新增 5 个）

| 集合 | 业务概念 | 关联需求 |
| --- | --- | --- |
| `guidanceTypes` | 活动指导类型 | CR001-FR-001、006 |
| `guidanceTemplates` | 拍摄模板及当前版本 | CR001-FR-001—005、011 |
| `guidanceEnabled` | 每类型唯一启用索引（确定性文档） | CR001-FR-004 |
| `taskGuidanceSnapshots` | 任务发布时的不可变指导快照 | CR001-FR-010—014 |
| `taskCheckStates` | 成员个人自查记录（确定性文档） | CR001-FR-016—018 |

> 集合总数由 V1 的 14 个增至 19 个（含 V1 的 `bindCodes`）。

## 既有集合增量字段

### activities

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| guidanceTypeId | ref(guidanceTypes) \| null | 匹配用指导类型；与原 `form` 分离，不替换活动形式（CR001-FR-006） |

- 录入/编辑时由行政选择；补充工作默认继承原活动 `guidanceTypeId`，可在自身允许阶段调整。
- 类型变化仅影响今后首次发布任务；已发布快照不改（CR001-FR-019/020）。
- 若类型调整同时改变原活动形式/影像范围，仍走 V1 CL-011 复核；仅分类变化不新增审核关卡。

### tasks

无新增字段。任务与快照通过 `taskGuidanceSnapshots._id = taskId` 一一对应。

## guidanceTypes（活动指导类型）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| name | string | 类型名称，可辨认；不预置未确认名录 |
| status | enum | `active` \| `disabled` |
| createdBy / updatedBy | ref(members) | 维护负责人 |
| createdAt / updatedAt | date | 时间事实 |

**约束**：仅影像部负责人可建/改/停用；名称不要求全局唯一，但需可辨认。类型不强行替代活动 `form`。

## guidanceTemplates（拍摄模板）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| typeId | ref(guidanceTypes) | 适用类型 |
| name | string | 模板名称 |
| version | number | 每次保存 +1；快照记录当时版本 |
| status | enum | `draft` \| `enabled` \| `disabled` |
| frames | object[] | 按 `order` 排序的关键画面（见下） |
| createdBy / updatedBy | ref(members) | 维护负责人 |
| enabledAt / disabledAt | date | 启用/停用事实 |
| createdAt / updatedAt | date | 时间事实 |

### frames[]

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| frameId | string | 模板内唯一 |
| order | number | 展示顺序，唯一且 ≥1 |
| title | string | 画面名称 |
| description | string | 拍摄说明 |
| samples | object[] | 至少一张已核验真实样片才可启用 |
| checklistItems | object[] | 自查条目 |

### samples[]

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| sampleId | string | 模板内唯一 |
| fileId | string | 云存储文件 ID；不得存外部私人链接 |
| sourceNote | string | 来源/使用说明（可空） |
| verifiedBy | ref(members) \| null | 确认真实可用的负责人 |
| verifiedAt | date \| null | 确认时间 |

### checklistItems[]

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| itemId | string | 模板内唯一 |
| text | string | 自查条目文字 |

**启用校验**（CR001-FR-003/004）：
1. 模板存在且 `typeId` 指向有效类型；
2. `frames.length ≥ 1`；每个 frame 有 `title`、`description`、`order` 唯一；
3. 每个 frame 至少一张 sample 同时具备 `fileId`、`verifiedBy`、`verifiedAt`；
4. `checklistItems` 的 `itemId` 唯一；
5. 事务内写 `guidanceEnabled[typeId] = { templateId }` 并把模板 `status = enabled`；若该类型原启用模板存在，则同时置为 `disabled`。

**保存语义**：保存可在任意状态执行；`version + 1`。若模板当前为 `enabled`，保存后仍保持启用，快照读取使用保存后的当前版本；历史快照不变。

## guidanceEnabled（唯一启用索引）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| _id | string | 等于 `typeId`（确定性 ID） |
| typeId | ref(guidanceTypes) | 类型 |
| templateId | ref(guidanceTemplates) | 当前唯一启用模板 |
| enabledAt / updatedBy | date / ref(members) | 启用事实 |

**约束**：每类型至多一条文档；启用切换在事务内覆盖；停用时删除该文档（事务内 `delete` 或写入 `templateId: null`，实现阶段选择后置空方案）。匹配只读取该文档，不扫描模板状态。

## taskGuidanceSnapshots（任务指导快照）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| _id | string | 等于 `taskId`（确定性 ID，一任务一快照） |
| taskId / activityId | ref | 任务与活动 |
| applicable | boolean | 是否适用摄影指导（photo/composite+photo） |
| matched | boolean | 是否匹配到启用模板 |
| reason | enum \| null | `no_type` \| `no_enabled_template` \| `type_disabled` \| null；不适用任务不生成快照 |
| typeId / typeName | ref / string | 发布时类型快照 |
| templateId / templateName / templateVersion | ref / string / number | 发布时模板来源与可辨认版本 |
| frames | object[] | 复制当时的 frameId、order、title、description、samples[{sampleId,fileId,sourceNote}]、checklistItems[{itemId,text}] |
| checklistItems | object[] | 便于详情直接读取的扁平清单（与 frames 内条目同源） |
| publishedAt | date | 发布成功时间 |
| generatedBy | ref(members) | 触发发布的负责人 |
| publishAction | string | `publish_first_full_set` \| `change_scope` \| `supplement_accept` |

**不可变约束**：无更新/删除 action；模板维护不触碰快照；快照只在任务首次成功发布时创建。重复发布/重试由既有发布语义阻止，不生成第二份有效快照。

**未匹配**：`matched:false` 时仍保留 `reason`、`typeId/typeName`（若有类型）、`publishedAt`，供详情显示「发布时未配置指导」。

## taskCheckStates（个人自查记录）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| _id | string | `hash(taskId + ':' + memberId)`（确定性 ID） |
| taskId / memberId | ref | 任务与成员 |
| checks | object | `{ [itemId]: boolean }`，只允许快照清单内 itemId |
| history | object[] | 有限追加：`{ itemId, checked, at }`；保留本人更新事实 |
| createdAt / updatedAt | date | 时间事实 |

**可写条件**（CR001-FR-016/017）：
- 任务 `publishStatus = published`；活动 `reviewStatus = accepted` 且 `closeStatus = open`；任务 `status ≠ done`；
- 请求者为该任务当前 `state = active` 的参与成员（退出待批仍为 active）；
- 快照存在且 `matched = true`，`itemId` 属于快照清单；
- 一人一文档，天然不覆盖他人；终态、批准退出、移出、取消后只读或拒绝。

## 状态机

### 模板 guidanceTemplates.status

```text
draft ──启用──> enabled ──停用──> disabled
  ↑                 │                 │
  └──────保存───────┴──────启用───────┘
```

- `draft`/`disabled` 不参与新匹配；`enabled` 参与新匹配。
- 保存不改变状态，仅 `version + 1` 与内容更新。

### 任务指导展示

```text
任务首次发布
 ├─ 不适用（纯 video/editing） → 无快照，详情显示“不适用摄影指导”
 ├─ 适用但无类型/无启用/类型停用 → 快照 matched:false + reason，发布成功
 └─ 适用且匹配 → 快照 matched:true + 完整内容，发布成功
```

### 自查

```text
未检查 ⇄ 已检查（仅 active 成员、任务未完成、活动未关闭未取消）
终态（done/cancelled/removed/exited_approved） → 只读
```

## 与 V1 对象的边界

- 关键画面/清单不是任务，不进入 `tasks`、`requiredTaskIds`、名额、统计或关闭判定。
- 快照与自查不写 `taskParticipants`，不改变参与、完成率与必要集合。
- 指导类型字段不改变 `activity.form` 语义；重大变更仍按 CL-011 处理业务内容变化。
- 样片文件独立于任务原始素材，不扩大原素材位置权限。
