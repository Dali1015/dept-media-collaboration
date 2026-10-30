# 数据模型（data-model.md）

**特性**：`001-media-collaboration-v1` ｜ **日期**：2026-10-29
**存储**：微信云开发云数据库（文档型集合）。本文件描述业务数据概念到数据库集合的映射、字段、关系与状态转换，
不包含实现代码、索引 DDL 或迁移脚本（属于 tasks.md 与实现阶段）。

> 约定：每份文档含 `_id`（自动）、`createdAt`、`updatedAt`（如适用）。审计与来源性字段按 CL-015 只追加，
> 业务历史身份（当时部门/角色）在参与/审计记录中冗余保存，不回写受历史影响的主体字段（CL-009、CL-012）。

## 集合总览

| 集合 | 业务概念（spec Key Entities） | 关联需求 |
| --- | --- | --- |
| `members` | 内部成员档案 | AUTH-001、AUTH-006、AUTH-007、CL-016 |
| `bindCodes` | 未绑定身份的短期绑定码（R04） | AUTH-003、CL-004 |
| `invitations` | 邀请凭证 | AUTH-002、AUTH-003、AUTH-008、CL-004、NFR-002 |
| `wechatBindings` | 微信身份绑定 | AUTH-003、CL-004 |
| `activities` | 活动对接单 / 独立补充工作 | ACT-001—007、SUP-001—005 |
| `activityDecisions` | 活动审核决定与重大变更复核 | ACT-004、ACT-005、CL-007、CL-011 |
| `tasks` | 影像任务（整体小组/拆分/补充任务） | TASK-001—010、DEL-* |
| `taskParticipants` | 分派与参与记录 | TASK-004—009、CL-003、CL-009 |
| `exitRequests` | 退出申请与结果 | TASK-007—008、CL-003、CL-006 |
| `submissions` | 成果提交及审核版本 | DEL-001—007、CL-005、CL-014 |
| `teacherReviews` | 线下老师终审登记 | DEL-004、DEL-005、CL-014 |
| `auditLogs` | 审计记录 | LOG-001—003、CL-015、NFR-005 |
| `notifications` | 系统内通知 | NOTIFY-001、CL-008 |
| `configs` | 系统基础配置 | CFG-001、CL-016 |

## 集合字段

### members（内部成员档案）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| name | string | 姓名（管理员核验） |
| department | string | 部门，限于 CL-016 的部门名录（行政部/影像部） |
| roles | string[] | 固定角色子集：`admin`/`admin_department` 对应「行政部成员」/`image_director` 对应「影像部负责人」/`image_staff` 对应「影像部干事」；允许多个（兼任，CL-013） |
| status | enum | `active` \| `disabled` |
| disabledAt / disabledReason | date / string | 停用事实与原因（AUTH-007） |
| bindingOpenid | string | 当前有效微信身份（绑定/换绑事务内维护，R02/R04） |

> 角色命名仅为方案内约定，最终以实现任务确认的常量表为准；「固定角色」范围见 CL-016，V1 不允许运行时创建角色。

### bindCodes（短期绑定码，R04）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| openid | string | 未绑定微信身份（服务端注入） |
| code | string | 8 位短期码，管理员发放凭证时录入 |
| expiresAt | date | 15 分钟有效；过期后登录刷新 |

> 文档 `_id` 由 openid 派生（确定性 ID）；绑定码只证明「实际申请人微信身份」，不替代线下核验。

### invitations（邀请凭证）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| targetMemberId | ref(members) | 目标成员档案（AUTH-002） |
| targetOpenid | string | 发放时申请人绑定码对应的 openid；绑定只允许该身份（R04） |
| tokenHash | string | 凭证token摘要；**不得存明文**（CL-004） |
| expiresAt | date | 明确未来到期时间，发放时由管理员确认（AUTH-008） |
| verifiedAssertion | object | 本人核验记录（核验人、方式、时间） |
| status | enum | `unused` \| `used` \| `revoked` \| `expired`（CL-004） |
| issuedBy | ref(members) | 发放管理员 |
| usedAt / revokedAt | date | 使用/撤销事实 |

### wechatBindings（微信身份绑定）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| memberId | ref(members) | 成员档案 |
| openid | string | 微信身份标识（服务端换取，前端不可见） |
| status | enum | `active` \| `revoked`（换绑后旧绑定即时失效） |
| issuedInvitationId | ref(invitations) | 关联的一次性凭证 |
| boundAt / revokedAt / revokeReason | date | 绑定/换绑事实（CL-004） |

**唯一性约束**：一名成员至多一条 `active` 绑定；一个 openid 至多绑定一名成员（CL-004）。由云函数事务保证。

### activities（活动对接单 / 独立补充工作）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| type | enum | `original` \| `supplement`（补充工作，SUP-*） |
| originActivityId | ref(activities) | 仅补充工作：已关闭原活动 |
| name / form / time / place / host | string/date | 名称、形式、时间、地点、主办部门（ACT-002） |
| externalContact | object | 外部对接信息 |
| mediaRequirement | string | 影像需求 |
| shootingFocus / mediaUsage / deliverDeadline / attachmentNote | string | 补充信息：拍摄重点、素材用途、交付截止、附件说明（ACT-003） |
| reviewStatus | enum | 活动审核状态（见状态机） |
| majorChangeStatus | enum | 重大变更复核（见状态机） |
| firstPublishedAt | date | 首次完整必要集合发布成功时间（CLOSE-001/004） |
| closeStatus | enum | `open` \| `closed` \| `cancelled`（CLOSE-*、ACT-006） |
| closedAt / cancelledAt | date | 终态时间 |
| requiredTaskIds | string[] | 已创建的必要任务 ID 集合；自动关闭在事务内按 ID 读取（R02） |
| createdBy | ref(members) | 录入行政成员 |

### activityDecisions（活动审核决定与重大变更复核）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| activityId | ref(activities) | 关联活动 |
| kind | enum | `review`（承接/拒绝/补充）\| `major_change`（重大变更复核） |
| decision | enum | review: `accept`/`reject`/`need_more`；major_change: `approved`/`rejected` |
| reason | string | 必填原因（CL-011、CL-015） |
| before / after | object | 变更前后内容（LOG-002、ACT-005） |
| decidedBy | ref(members) | 决策负责人 |
| decidedAt | date | 决策时间 |

### tasks（影像任务）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| activityId | ref(activities) | 所属活动（原活动或补充任务） |
| name | string | 任务名 |
| category | enum | `photo`(摄影)/`video`(摄像)/`editing`(剪辑)/`composite`(整体小组)（TASK-001/002，可组合） |
| deliverables | enum[] | `photo`/`raw_video`/`edited_video` 财产品种类（CL-014） |
| mode | enum | `assigned`（直接分派）\| `open_claim`（开放认领） |
| required | boolean | 是否必要任务（CL-002、TASK-010） |
| quota | number | 名额上限；不得低于当前占位人数（CL-017） |
| status | enum | 任务执行状态（见状态机） |
| publishStatus | enum | `draft` \| `published` \| `removed_from_scope`（TASK-010、CL-002） |
| deliverOwnerId | ref(members) | 交付责任人（CL-005，须为当前任务成员） |
| firstPublishedAt | date | 首次发布月份归属（CL-009） |
| activeParticipantMemberIds | string[] | 当前有效占位成员（名额与并发认领的互斥依据，R02） |
| allTimeParticipantMemberIds | string[] | 曾参与成员（自审拒绝 CL-013 判定） |
| pendingExitRequestIds | string[] | 当前待批退出申请 ID（取消/调整时按 ID 处理） |
| exitRequestSeq | number | 退出申请序号（确定性文档 ID） |
| submissionSeq | number | 提交版本序号（确定性文档 ID，R07） |
| currentFinalSubmissionId | string | 当前有效最终提交版本（R07） |
| finalSubmissionIds | string[] | 历史最终提交版本（旧版本置 superseded） |
| contributionSubmissionIds | string[] | 个人贡献记录 ID 集合（最终提交快照来源，R10） |
| createdBy | ref(members) | 创建负责人 |

### taskParticipants（分派与参与记录）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| taskId | ref(tasks) | 任务 |
| memberId | ref(members) | 成员 |
| roleAtJoin | object | 首次成功加入时的部门/角色快照（CL-009） |
| state | enum | `active` \| `exited_approved` \| `removed` \| `ended_by_cancel`（区分当前成员与历史参与） |
| isDeliverOwner | boolean | 是否当前交付责任人标记（冗余便于查询） |
| joinedAt / leftAt | date | 参与事实 |
| history | object[] | 同一成员再次加入前的历史参与快照（CL-009） |

> 文档 `_id` 由「taskId + memberId」派生（确定性 ID），保证同一任务同一成员并发加入只有一条当前记录（R02）。

> 历史参与去重口径：「成员—任务组合」至多计一次历史参与，退出后再加入不重复计次（CL-009）。

### exitRequests（退出申请与结果）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| taskId | ref(tasks) | 任务 |
| memberId | ref(members) | 申请人 |
| participantId | ref(taskParticipants) | 对应参与记录（确定性 ID；审批时按 ID 更新，R02） |
| status | enum | `pending` \| `approved` \| `rejected` \| `ended_by_adjust` \| `ended_by_cancel`（CL-003、CL-006） |
| reason | string | 申请/拒绝原因（CL-015） |
| decidedBy | ref(members) | 审批负责人 |
| decidedAt | date | 审批时间 |

**约束**：同一成员同一任务至多一件 `pending` 申请（CL-003）；批准仅释放一次名额（TASK-008）。

### submissions（成果提交及审核版本）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| taskId | ref(tasks) | 任务 |
| version | number | 递增版本号；不覆盖旧版本（CL-005、DEL-006） |
| contributorId | ref(members) | 实际贡献成员（个人贡献留痕） |
| submittedById | ref(members) | 最终提交人（交付责任人，DEL-002） |
| content | object | 个人贡献：素材位置、交付说明、引用等；最终提交：`{ contributions: [...] }` 快照（R10） |
| status | enum | 审核状态（见状态机）；`superseded` 表示被更新的最终版本取代（R07） |
| reviewBy / reviewAt / reviewResult / reviewReason | ... | 负责人审核（普通素材）或初审（成片） |
| parentVersionId | ref(submissions) | 修改自的上一版本 |

### teacherReviews（线下老师终审登记）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| submissionId | ref(submissions) | 针对的成片版本 |
| teacherName / teacherIdentity | string | 可辨认老师姓名/身份 |
| actualReviewAt | date | 实际审核时间 |
| conclusion | enum | `passed` \| `failed`（CL-014） |
| basis | string | 依据说明或已有记录引用 |
| recordedBy | ref(members) | 登记负责人（与老师区分） |
| recordedAt | date | 登记时间 |

### auditLogs（审计记录，只追加）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| actorId | ref(members) | 操作主体 |
| roleAtOp | object | 操作时角色快照（CL-012/013） |
| type | enum | 见 CL-015 的重要操作清单 |
| objectType / objectId | string/ref | 业务对象 |
| result | enum | `success`/`denied`/`failed` |
| before / after | object | 关键变更前后内容 |
| reason | string | 必要原因（CL-015） |
| occurredAt | date | 时间 |

> **只追加**：无原地编辑/删除接口；纠错通过追加一条关联原记录的 `correction` 说明（CL-015、NFR-005/006）。

### notifications（系统内通知）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| eventId | string | 业务事件唯一标识（去重键：eventId + recipientId） |
| recipientId | ref(members) | 接收人 |
| type | enum | 分派/认领/退出审批/审核结果/活动取消等（CL-008） |
| summary | object | 按权限裁剪的必要摘要 |
| createdAt | date | 产生时间 |

### configs（系统基础配置）

| 字段 | 类型 | 说明/约束 |
| --- | --- | --- |
| key | string | 配置键（限定范围，CL-016） |
| value | object | 配置值 |
| updatedBy / updatedAt | ref/date | 修改事实（审计） |

**允许配置项**（CL-016）：内部成员档案及启停、部门名录、四种固定角色分配、凭证发放参数；**不开放**任意角色创建/权限矩阵改写/审核链/自动关闭条件/统计公式的通用配置。

## 关系图（文字）

```text
members 1 ──< invitations (targetMemberId)
members 1 ──< wechatBindings (memberId)
members 1 ──< activities (createdBy)
activities 1 ──< activityDecisions
activities 1 ──< tasks (activityId)
activities 1 ──< activities (originActivityId, 仅补充)
tasks 1 ──< taskParticipants
tasks 1 ──< exitRequests
tasks 1 ──< submissions
submissions 1 ──< teacherReviews (仅成片)
（auditLogs、notifications 通过 objectId / 事件id 关联业务对象，不设外键强制）
```

## 状态机（业务语义，非完整技术状态）

### 活动 activity

`draft` →（行政提交）→ `pending_review` →（负责人）→ `accepted` \| `rejected`(可改后重提) \| `need_more`(补充后重提)
　　· `accepted` 后才可正式发布任务（CL-011）
`accepted` 下可进入重大变更：`major_change_pending`（禁止新范围发布与自动关闭）→ `approved` \| `rejected`（保留原要求）
`closeStatus`: `open` → `closed`（自动，CLOSE-*）\| `cancelled`（行政直接取消，终态，不可重开）

### 任务 task（publishStatus）

`draft` →（首次/整体发布）→ `published`；范围变更可将任务 `published` ↔ `removed_from_scope`（新增任务即为 published）。
`draft` 不计入「已发布任务」统计（CL-009）。

### 任务 task（执行 status，含成果）

`pending_arrange` / `pending_exec` → `executing` →（交付责任人最终提交）→ `pending_review`（普通素材）\|
`director_review` → `teacher_review_pending`（含成片）→ `done`；任一不通过 → `returned`（重交走新版本）。
成员不能手动置为 `done`（CL-005、DEL-*）。

### 退出 exitRequests

`pending` → `approved`(释放名额) \| `rejected`(保留成员) \| `ended_by_adjust` \| `ended_by_cancel`。

### 凭证 invitations

`unused` → `used`（一次性绑定）\| `revoked` \| `expired`；已使用/撤销/过期均不可再绑定（CL-004）。

## 需要实现阶段细化（不在本文件内虚构）

- 各集合的具体索引策略与一致性校验项（在 `tasks.md` 拆解）。
- 云数据库事务在各临界路径（认领、凭证绑定、自动关闭）上的具体写法。
- 权限矩阵「角色 × 对象 × 字段」的完整表格（poi文件在 `_shared/permission.js`，契约测试锁定）。