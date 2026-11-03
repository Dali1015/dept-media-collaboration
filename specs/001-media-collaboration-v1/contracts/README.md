> CR-003（2026-11-02）新增申请准入契约见 [auth.md](../../005-member-join-approval/contracts/auth.md)。login 未绑定响应增加本人 application，旧凭证 API 继续兼容，默认页面不再要求逐人发码。原业务 action 契约保持。

> 2026-11-03 注记：本文 `auth.login(code)` 与 `bindInvitation { token, code }` 中依赖 `code` 经 code2session 换取 openid 的描述已被取代：现行实现由平台上下文 `cloud.getWXContext()` 取得 OPENID（`_shared/db.js` `getCallerOpenid`），`code` 不参与身份判定，默认准入以 005 契约为准。以下原文未改写。

# 云函数接口契约（contracts/）

**特性**：`001-media-collaboration-v1` ｜ **日期**：2026-10-29
**契约形态**：本项目的小程序与后端通过微信云开发 `wx.cloud.callFunction({ name, data })` 交互。
因此「对外契约」即云函数的 `action`、入参、出参、权限前置与错误码。本文件定义这些契约，
供前端 `services/*` 封装、云函数实现与 `tests/contract/*` 契约测试共同依据。

> 字段与状态语义以 `data-model.md` 为准；业务规则与许可以 `spec.md` 为准。本文件不写业务逻辑实现。

## 通用约定

- **调用方式**：`wx.cloud.callFunction({ name: '<function>', data: { action: '<action>', ...payload } })`。
- **统一响应**：`{ ok: boolean, data?: object, error?: { code: string, message: string } }`。
  - `ok: false` 时 `error.code` 为稳定错误码，前端据此提示，不依赖服务器本地文案。
- **鉴权**：除 `auth.login` 外，所有 `action` 在云函数入口经 `_shared/auth` 校验 openid → 绑定成员 → 当前有效角色与对象/字段权限（CL-010/013、NFR-001/007）。
- **单一事件**：所有变更接口在成功时在同一事务/幂等流程内写入审计与通知（除纯查询外），遵循 CL-008/015。
- **错误码前缀**：`AUTH_*`（身份/权限）、`INV_*`（凭证）、`ACT_*`（活动）、`TASK_*`（任务）、`CLAIM_*`（认领/退出）、`DEL_*`（交付/审核）、`CLOSE_*`（关闭）、`CONF_*`（配置）、`GEN_*`（通用）。

## 契约清单

### auth（登录与凭证）

| action | 前置权限 | 入参 | 出参（成功 data） | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `login` | 无 | `{}`（openid 由平台注入） | `{ bound: boolean, memberId?, bindCode?, bindCodeExpiresAt? }` | `AUTH_NOT_BOUND`（未绑定） | AUTH-003、R04 |
| `issueInvitation` | 管理员 | `{ targetMemberId, expiresAt, verifiedAssertion, applicantCode }` | `{ invitationId, token }`（token 仅返回一次） | `INV_UNVERIFIED`（绑定码缺失/过期/无效） | AUTH-002、CL-004、R04 |
| `bindInvitation` | 无（凭证+核验） | `{ token, code }` | `{ memberId }` | `INV_USED/EXPIRED/REVOKED/UNVERIFIED/ALREADY_BOUND` | AUTH-003、CL-004、NFR-002、R04 |
| `revokeInvitation` | 管理员 | `{ invitationId, reason }` | `{}` | `AUTH_DENIED`、`INV_USED` | AUTH-002、CL-004 |
| `rebind` | 管理员 | `{ memberId, code, reason }` | `{}` | `AUTH_DENIED` | CL-004、AUTH-007 |

### member（成员档案/角色/启停）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `createMember` | 管理员 | `{ name, department, roles }` | `{ memberId }` | `AUTH_DENIED`、`CONF_BAD_ROLE` | AUTH-001、CL-016 |
| `updateMember` | 管理员 | `{ memberId, department?, roles? }` | `{}` | `AUTH_DENIED`（含自提权 CL-013） | AUTH-006、AUTH-007、CL-012 |
| `disableMember` | 管理员 | `{ memberId, reason }` | `{}` | `AUTH_DENIED` | AUTH-007、CL-012 |
| `listMembers` | 管理员 | `{ filter? }` | `{ members: [...] }` | `AUTH_DENIED` | VIEW-001、CL-010 |

### activity（活动对接/审核/取消）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `list` | 行政部/负责人 | `{ filter? }` | `{ activities: [...] }` | `AUTH_DENIED` | VIEW-001、CL-010 |
| `createActivity` | 行政部 | `{ name, form, time, place, host, externalContact, mediaRequirement, ...补充 }` | `{ activityId }` | `AUTH_DENIED` | ACT-001/002/003 |
| `updateActivity` | 行政部 | `{ activityId, fields, reason? }`（重要变更带前后内容） | `{}` | `ACT_NOT_EDITABLE`（已关闭/终态） | ACT-005、CL-007、CL-011 |
| `submitReview` | 行政部 | `{ activityId }` | `{}` | `ACT_BAD_STATE` | ACT-004、CL-011 |
| `reviewDecision` | 负责人 | `{ activityId, decision, reason }` | `{}` | `AUTH_DENIED`、`ACT_BAD_STATE` | ACT-004、CL-011 |
| `submitMajorChange` | 行政部 | `{ activityId, before, after, reason }` | `{}` | `ACT_NOT_EDITABLE` | ACT-005、CL-011 |
| `reviewMajorChange` | 负责人 | `{ activityId, decision, reason }` | `{}` | `AUTH_DENIED`、`ACT_BAD_STATE` | CL-011 |
| `cancelActivity` | 行政部 | `{ activityId, reason }` | `{}` | `ACT_NOT_EDITABLE`（已关闭拒绝） | ACT-006/007、CL-006 |

### task（任务/发布/范围/人员）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `list` | 行政部/负责人/干事 | `{ filter? }` | `{ tasks: [...] }` | `AUTH_DENIED` | VIEW-001、CL-010 |
| `createTask` | 负责人 | `{ activityId, name, category, deliverables, mode, quota, ... }` | `{ taskId }` | `ACT_NOT_ACCEPTED`、`AUTH_DENIED` | TASK-001/002/003、CL-014 |
| `publishFirstFullSet` | 负责人 | `{ activityId, taskIds(完整必要集合) }` | `{}` | `AUTH_DENIED`、`ACT_BAD_STATE` | TASK-010、CLOSE-004、CL-001 |
| `changeScope` | 负责人 | `{ activityId, added?, removed?, replaced?, reason }` | `{}` | `ACT_NOT_EDITABLE`（已关闭/取消） | TASK-010、CL-002、NFR-004 |
| `assignParticipant` | 负责人 | `{ taskId, memberId, asDeliverOwner? }` | `{}` | `TASK_BAD_STATE` | TASK-004、CL-003 |
| `adjustParticipant` | 负责人 | `{ taskId, removeMemberId, addMemberId?, newDeliverOwnerId?, reason }` | `{}` | `TASK_BAD_STATE` | TASK-009、CL-003、CL-012 |

### claim（认领/退出）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `claimTask` | 干事（有资格） | `{ taskId }` | `{ participantId }` | `CLAIM_NO_QUOTA`、`CLAIM_DUP`、`TASK_BAD_STATE` | TASK-005/006、CL-017、NFR-003 |
| `requestExit` | 任务成员 | `{ taskId, reason }` | `{ exitRequestId }` | `CLAIM_ALREADY_PENDING` | TASK-007、CL-003 |
| `reviewExit` | 负责人 | `{ exitRequestId, decision, reason }` | `{}` | `AUTH_DENIED`、`CLAIM_ENDED` | TASK-008、CL-003、CL-006 |

### delivery（进度/提交/审核/终审）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `reportProgress` | 任务成员 | `{ taskId, status?, anomaly? }` | `{}` | `DEL_NO_OWNER` | DEL-001、CL-005 |
| `submitContribution` | 任务成员 | `{ taskId, content }` | `{ submissionId, version }` | `DEL_BAD_STATE` | DEL-002、CL-005 |
| `finalSubmit` | 交付责任人 | `{ taskId }` | `{ submissionId, version }` | `DEL_NO_OWNER`（非责任人） | DEL-002、CL-005 |
| `reviewDeliverable` | 负责人（非自审） | `{ submissionId, result, reason }` | `{}` | `DEL_SELF_REVIEW`（CL-013）、`DEL_BAD_STATE` | DEL-003/004/006、CL-013/014 |
| `registerTeacherReview` | 负责人 | `{ submissionId, teacherName, actualReviewAt, conclusion, basis }` | `{}` | `DEL_MISSING_FIELD` | DEL-004/005、CL-014 |

### close / supplement / stat / config / notify / audit

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `close.judgeAutoClose` | 内部/触发器 | `{ activityId }` | `{ closed: boolean }` | `CLOSE_BLOCKED`（未满足） | CLOSE-001—005、NFR-004 |
| `supplement.create` | 行政部 | `{ originActivityId, requirement }` | `{ supplementActivityId }` | `ACT_NOT_CLOSED`（原活动须已关闭） | SUP-001/003 |
| `supplement.accept` | 负责人 | `{ supplementActivityId, taskSpec }` | `{ taskId }` | `AUTH_DENIED` | SUP-003 |
| `stat.query` | 行政/负责人（权限裁剪） | `{ month? }` | `{ activities, tasks, completionRate, participation }` | `AUTH_DENIED` | STAT-001、CL-009、VIEW-001 |
| `config.initFirstAdmin` | 项目所有者受控引导（`BOOTSTRAP_TOKEN`） | `{ bootstrapToken, basis, memberId?, name?, department? }` | `{ memberId }` | `AUTH_DENIED`、`CONF_ALREADY_INIT` | CL-016、CFG-001、R03 |
| `config.update` | 管理员 | `{ key, value, reason }` | `{}` | `AUTH_DENIED`、`CONF_BAD_KEY` | CFG-001、CL-016 |
| `notify.list` | 登录成员 | `{ cursor? }` | `{ items: [...] }` | `AUTH_DENIED` | NOTIFY-001、CL-008 |
| `audit.query` | 按权限裁剪 | `{ time?, actor?, type?, object? }` | `{ items: [...] }` | `AUTH_DENIED` | LOG-001—003、CL-015 |

## 错误码汇总（稳定枚举）

| 前缀 | 代表码 | 语义 |
| --- | --- | --- |
| AUTH_ | `AUTH_NOT_BOUND` / `AUTH_DENIED` / `AUTH_DISABLED` | 未绑定 / 无权限 / 已停用 |
| INV_ | `INV_USED` / `INV_EXPIRED` / `INV_REVOKED` / `INV_UNVERIFIED` | 凭证已用/过期/撤销/未核验 |
| ACT_ | `ACT_NOT_EDITABLE` / `ACT_BAD_STATE` / `ACT_NOT_ACCEPTED` / `ACT_NOT_CLOSED` | 活动不可改/状态不符/未承接/非已关闭 |
| TASK_ | `TASK_BAD_STATE` / `TASK_NOT_OPEN` | 任务状态不符/未开放 |
| CLAIM_ | `CLAIM_NO_QUOTA` / `CLAIM_DUP` / `CLAIM_ALREADY_PENDING` / `CLAIM_ENDED` | 无名额/重复/已有待批/已结束 |
| DEL_ | `DEL_NO_OWNER` / `DEL_SELF_REVIEW` / `DEL_BAD_STATE` / `DEL_MISSING_FIELD` | 无责任人/自审/状态不符/缺必填 |
| CLOSE_ | `CLOSE_BLOCKED` | 不满足关闭条件 |
| CONF_ | `CONF_BAD_KEY` / `CONF_ALREADY_INIT` / `CONF_BAD_ROLE` | 非法配置项/已初始化/非法角色 |
| GEN_ | `GEN_INVALID` / `GEN_CONFLICT` / `GEN_INTERNAL` | 参数非法/并发冲突/内部错误 |

## 契约测试覆盖要求

`tests/contract/*` 至少逐条覆盖：一次凭证绑定不可重复（NFR-002）、并发认领不超额不重复占位（NFR-003）、
退出批准只释放一次（TASK-008）、自审拒绝（CL-013）、自动关闭五类反例与正例（CLOSE-*、SC-005）、
越权查询被裁剪/拒绝（NFR-007、SC-001）。
具体用例在 `tasks.md` 拆解，实现阶段执行。
