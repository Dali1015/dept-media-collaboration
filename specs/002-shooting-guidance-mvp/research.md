# Research: CR-001 标准化拍摄指导 MVP

**Date**: 2026-10-30 ｜ **依据**: [spec.md](./spec.md) 0.1.0、`.specify/memory/constitution.md` 1.0.0

## 决策 1：标准样片的存储与引用

- **Decision**: 样片文件存微信云存储，数据库只保存 `fileId`、画面说明、来源备注、核验人与核验时间。
- **Rationale**: 云存储 `fileId` 可直接用于小程序 `<image>` 展示；避免数据库存二进制；快照复制 `fileId` 即可固定历史内容，不依赖源模板后续换图。
- **Alternatives considered**:
  - Base64 存数据库：文档体积大、列表查询与事务成本高，不适合多画面模板。
  - 外链 URL：存在失效、权限与隐私风险，且无法保证历史内容。
- **边界**: 不做自动鉴真/质量评分；负责人显式勾选「已确认真实可用」并记录核验事实。样片暂时不可读由前端 `image` 加载失败提示处理，不重建快照。

## 决策 2：快照采用复制而非引用

- **Decision**: 发布时把模板版本、类型、名称、关键画面顺序、说明、样片 `fileId`、自查条目完整复制到 `taskGuidanceSnapshots`（`_id = taskId`）。
- **Rationale**: CR001-FR-011/012 要求历史不随源模板改名、换图、停用而改变；复制是满足不可变性的最小方案。
- **Alternatives considered**:
  - 快照只存模板 ID + 版本号：仍需模板保留所有历史版本，查询链更长且易被覆盖。
  - 引用模板当前内容：不满足历史不变。

## 决策 3：同一类型单一启用模板

- **Decision**: 新增 `guidanceEnabled` 集合，`_id = typeId`，保存 `{ typeId, templateId, enabledAt }`；启用/切换/停用在同一事务内更新索引与模板状态。
- **Rationale**: 事务内只允许 doc 级操作，确定性索引文档可避免 `where` 查询；并发切换由同一文档写冲突串行化，保证最多一份启用。
- **Alternatives considered**:
  - `where({typeId, status:'enabled'})` 查询：事务不支持 where，且并发下可能读到多个候选。
  - 模板文档存 `enabled` 布尔并依赖查询：无法在事务内保证唯一。

## 决策 4：模板版本与历史

- **Decision**: 模板文档保留单一当前版本，`version` 每次保存 +1；已发布快照保存当时的版本内容。模板维护不删除已被快照引用的样片文件。
- **Rationale**: MVP 不要求模板历史版本回看；快照已满足“发布时内容固定”。避免为每个模板保存全量版本链，控制复杂度。
- **Alternatives considered**:
  - 版本化模板集合（每次保存新文档）：查询与启用索引更复杂，MVP 不需要。
  - 覆盖式保存不留版本：无法在快照中标注可辨认版本，不满足 FR-010。

## 决策 5：发布与快照同事务

- **Decision**: 在 `task.publishFirstFullSet`、`task.changeScope`（新增并发布）与 `supplement.accept` 的既有事务内调用 `guidanceSnapshot.buildForTask`，快照写入失败则整个发布回滚。
- **Rationale**: CR001-FR-013 要求“发布结果与快照同时成立”，禁止半发布；事务内只做 doc 读取 + `setDoc`，符合 R02 约束。
- **Alternatives considered**:
  - 发布后异步补快照：会出现“已发布但无快照”的中间态，且失败无法回滚发布。
  - 发布前预生成：模板并发变化时可能与发布时版本不一致。

## 决策 6：匹配范围与无匹配语义

- **Decision**: 仅 `category = photo` 或 `category = composite` 且交付物包含 `photo` 的任务适用摄影指导；无类型/无启用模板/类型已停用时写 `matched:false` 与 `reason`，发布继续；纯摄像/纯剪辑不生成快照，详情显示“不适用摄影指导”。
- **Rationale**: 对齐 CR001-FR-007/009，不偷偷套用其他类型，不阻断原流程。
- **Alternatives considered**:
  - 所有任务都生成快照：增加无关数据，且“未匹配”语义混淆。
  - 无匹配拒绝发布：违反 FR-009。

## 决策 7：个人自查记录

- **Decision**: `taskCheckStates` 以 `hash(taskId + memberId)` 为确定性 `_id`，保存 `checks` 映射与有限 `history`（itemId、checked、时间）。
- **Rationale**: 成员记录天然隔离，事务内按 ID 读写；重复勾选幂等；不会覆盖他人。终态只读由 action 校验。
- **Alternatives considered**:
  - 任务文档内嵌所有成员自查数组：并发写同一文档冲突频繁，且易覆盖他人。
  - 每个勾选一条记录：查询与去重复杂，MVP 不需要。

## 决策 8：访问资格与字段裁剪

- **Decision**: `guidance.taskGuidance` 在服务端判断：负责人全量；行政仅摘要（模板名、版本、匹配状态）；干事需任务为开放认领或本人曾参与，仅返回该任务快照与本人自查，终态只读。
- **Rationale**: 对齐角色表与 CR001-FR-018；服务端为唯一权限边界。
- **Alternatives considered**:
  - 前端隐藏入口：不满足宪章 IV；不采用。

## 决策 9：测试策略

- **Decision**: 新增 3 组契约测试（模板/发布/自查），并用 FakeStore 强制“事务内禁止 where”；对既有 V1 测试回归验证发布、认领、关闭、统计不受影响。
- **Rationale**: 宪章 VII；R02 已建立的事务约束可在测试中直接暴露违规。
- **Alternatives considered**:
  - 只做手工端到端：无法覆盖并发与失败路径；不允许。

## 未决事项

无。规格清单无 `NEEDS CLARIFICATION`；MVP 细则均来自 spec 的 A-01—A-08 授权范围。真实样片与类型名录属于内容准备，不在方案阶段虚构。
