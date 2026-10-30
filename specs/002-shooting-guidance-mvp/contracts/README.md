# 云函数接口契约：CR-001 标准化拍摄指导

**特性**: `002-shooting-guidance-mvp` ｜ **日期**: 2026-10-30
**形态**: 沿用 V1 `wx.cloud.callFunction({ name, data: { action, ...payload } })`。
本文件只定义新增/增量契约；V1 契约语义不变（见 `../../001-media-collaboration-v1/contracts/README.md`）。

## 通用约定

- 鉴权：除既有开放 action 外，均由云函数入口解析 openid → 绑定成员 → 角色与对象/字段权限。
- 响应：`{ ok: true, data }` 或 `{ ok: false, error: { code, message } }`。
- 事务：云开发事务只支持 doc 级操作；本特性所有事务内读写均按确定性 ID 进行。
- 审计：类型/模板/启用/停用/自查成功写审计；发布快照由发布 action 的审计覆盖，快照失败使发布事务回滚。

## guidance（类型、模板、快照、自查）

| action | 前置权限 | 入参 | 出参 | 主要错误 | 关联 |
| --- | --- | --- | --- | --- | --- |
| `createType` | 影像部负责人 | `{ name }` | `{ typeId }` | `AUTH_DENIED`、`GUIDE_TYPE_INVALID` | CR001-FR-001/005 |
| `listTypes` | 行政部/负责人 | `{ filter? }` | `{ types: [...] }` | `AUTH_DENIED` | CR001-FR-006 |
| `saveTemplate` | 影像部负责人 | `{ templateId?, typeId, name, frames }` | `{ templateId, version, status }` | `GUIDE_TEMPLATE_INVALID`、`GUIDE_TYPE_INVALID` | CR001-FR-002/011 |
| `listTemplates` | 影像部负责人 | `{ typeId?, status? }` | `{ templates: [...] }` | `AUTH_DENIED` | CR001-FR-001—005 |
| `enableTemplate` | 影像部负责人 | `{ templateId }` | `{ version }` | `GUIDE_MISSING_SAMPLE`、`GUIDE_TEMPLATE_INVALID` | CR001-FR-003/004 |
| `disableTemplate` | 影像部负责人 | `{ templateId }` | `{}` | `GUIDE_BAD_STATE` | CR001-FR-004 |
| `taskGuidance` | 干事/负责人/行政（按任务资格裁剪） | `{ taskId }` | `{ applicable, task, snapshot?, myCheck?, checks? }` | `AUTH_DENIED`、`GUIDE_NOT_MATCHED` | CR001-FR-015—018 |
| `setCheck` | 干事（当前有效任务成员） | `{ taskId, itemId, checked }` | `{}` | `GUIDE_NOT_MATCHED`、`GUIDE_ITEM_INVALID`、`GUIDE_BAD_STATE` | CR001-FR-016/017 |

### 入参要点

- `frames`: `[{ frameId?, order, title, description, samples: [{ sampleId?, fileId, sourceNote?, verified? }], checklistItems: [{ itemId?, text }] }]`
  - 服务端补全缺失的 `frameId`/`sampleId`/`itemId`；校验 `order` 唯一、每个关键画面启用时至少一张已核验样片。
  - 样片核验身份由服务端记录：客户端只传 `verified: true`，服务端写入 `verifiedBy`（当前负责人）与 `verifiedAt`，不得伪造核验人。
- `taskGuidance` 出参：
  - 负责人：`snapshot` 全量 + `checks`（该任务所有成员自查记录）。
  - 干事：`snapshot` 全量（仅授权任务）+ `myCheck`（本人记录）；终态返回 `readOnly: true`。
  - 行政：`snapshot` 仅 `{ matched, reason, typeName, templateName, templateVersion, publishedAt }`；不返回 `frames`/`checks`/`myCheck`。
- `setCheck`：`checked` 为布尔；仅快照 `checklistItems` 内 `itemId` 有效。

### 匹配与快照（内部行为，非独立 action）

- 适用任务：`category = photo`，或 `category = composite` 且 `deliverables` 含 `photo`。
- 发布时读取 `activities.guidanceTypeId` → `guidanceEnabled[typeId]` → 模板文档；复制完整内容到 `taskGuidanceSnapshots[taskId]`。
- 未匹配原因：`no_type`（活动无类型）、`no_enabled_template`（索引不存在）、`type_disabled`（类型停用）。
- 触发器：`task.publishFirstFullSet`、`task.changeScope`（新增并发布）、`supplement.accept`，均在原事务内完成。

## V1 action 增量

| action | 增量 | 说明 |
| --- | --- | --- |
| `activity.createActivity` | 可选 `guidanceTypeId` | 行政选择指导类型；不影响原必填字段与审核流 |
| `activity.updateActivity` | 可选 `fields.guidanceTypeId` | 仅分类变化不新增复核；若同时改变形式/影像范围仍按 CL-011 |
| `supplement.create` | 可选 `guidanceTypeId` | 缺省继承原活动类型；不改原活动 |
| `task.publishFirstFullSet` | 无新增入参 | 同事务写入各适用任务快照 |
| `task.changeScope` | 无新增入参 | 新增并发布的任务各自生成快照 |
| `supplement.accept` | 无新增入参 | 补充任务发布时按补充活动类型匹配 |

## 权限与字段裁剪

| 对象 | 负责人 | 干事 | 行政 | 纯管理员 |
| --- | --- | --- | --- | --- |
| 类型/模板维护 | 全量读写 | 无 | 仅 `listTypes`（选择用） | 无 |
| 任务快照 | 全量 | 授权任务全量 + 本人自查 | 仅匹配摘要 | 无 |
| 成员自查明细 | 全量（只读他人） | 仅本人 | 无 | 无 |

## 错误码增量

| 错误码 | 语义 |
| --- | --- |
| `GUIDE_TYPE_INVALID` | 类型不存在/已停用/名称非法 |
| `GUIDE_TEMPLATE_INVALID` | 模板字段、顺序或条目非法 |
| `GUIDE_MISSING_SAMPLE` | 启用时关键画面缺少已核验真实样片 |
| `GUIDE_BAD_STATE` | 模板状态或任务状态不允许该操作 |
| `GUIDE_NOT_MATCHED` | 任务无匹配指导，不能勾选自查 |
| `GUIDE_ITEM_INVALID` | 自查条目不属于该快照 |

## 契约测试覆盖要求

- 模板：启用校验、单一启用、切换并发、保存版本递增、审计。
- 发布：匹配/无类型/无启用/停用/不适用五类结果；快照与任务发布同事务；模板更新后旧快照不变、新任务用新版本；补充任务独立匹配。
- 自查：两名成员隔离、代勾拒绝、终态只读、行政无明细、纯管理员拒绝。
- 回归：V1 认领、退出、交付审核、自动关闭、统计测试保持通过。
