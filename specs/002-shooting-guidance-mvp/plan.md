# Implementation Plan: CR-001 标准化拍摄指导 MVP

**Branch**: `002-shooting-guidance-mvp` | **Date**: 2026-10-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-shooting-guidance-mvp/spec.md`（CR-001，26 条 CR001-FR）

## Summary

在既有 V1 协作闭环上增加「按活动类型组织的摄影指导」：影像部负责人维护指导类型、模板与真实标准样片；
行政在活动/补充需求维护入口选择指导类型；适用任务首次发布时自动匹配当时唯一启用模板，并在同一事务内固定完整快照；
任务成员在原任务详情阅读说明、样片与自查条目，独立记录本人「未检查/已检查」状态。
指导与自查只作辅助，不改变分派、认领、退出、成果审核、自动关闭、统计与补充工作规则。

技术路线沿用 V1：**原生微信小程序 + 微信云开发**。新增云函数 `guidance` 承担类型、模板、启用状态、快照读取与自查；
任务发布类 action 在既有事务内写入快照；样片存云存储 fileID，数据库只记录引用与来源事实。

## Technical Context

- **Language/Version**: 前端 JavaScript（原生微信小程序基础库 ≥ 2.x，ES2015+）；云函数 Node.js 16/18（微信云开发运行时）
- **Primary Dependencies**: 微信云开发（`wx.cloud` SDK：`callFunction`/云数据库/云存储/云存储上传）；无第三方运行时框架
- **Storage**: 微信云开发云数据库（文档型集合，事务仅支持单文档操作）；标准样片使用云存储文件，数据库保存 `fileId`、说明、核验人与核验时间
- **Testing**: Jest 单元/契约/集成测试 + FakeStore；关键事务约束由 FakeStore 强制（仅 doc 级操作）
- **Target Platform**: 微信小程序（微信客户端内运行）；服务端为微信云开发环境
- **Project Type**: 微信小程序（前端 + 云函数后端）
- **Performance Goals**: 低频内部协作；发布时按任务数量逐项生成快照，不设高吞吐目标；正确性与快照一致性优先
- **Constraints**:
  - 快照必须与任务发布同事务成功或失败，禁止半发布（CR001-FR-013）
  - 同一活动类型最多一份启用模板；匹配只读启用索引，不随机选择（CR001-FR-004）
  - 已发布快照内容不可随源模板更新；样片文件不被模板维护删除（CR001-FR-011/012）
  - 自查仅当前有效任务成员可改本人记录；终态只读（CR001-FR-017）
  - 指导、快照、自查不得改变任务计数、必要集合、认领名额、完成率与关闭条件（CR001-FR-021/024）
  - 不实现培训系统、AI 鉴真/生成、自动审核、评分、完整云盘、订阅消息
- **Scale/Scope**: 沿用 V1 内部成员规模；新增 5 个集合、1 个云函数、1 个维护页、1 个任务详情页；26 条新增需求

## Constitution Check

*GATE: 基于 `.specify/memory/constitution.md` 1.0.0 逐条核对。Phase 0 与 Phase 1 完成后复评。*

| 原则 | 方案满足方式 | 状态 |
| --- | --- | --- |
| I. 规格驱动，明确需求后编码 | 本 plan 直接依据 CR-001 spec 0.1.0；清单无 NEEDS CLARIFICATION；不新增未确认业务 | 通过 |
| II. 需求编号与可验证验收 | 数据模型、契约、测试均关联 CR001-FR-001—026 与 CR001-US01—US04 场景 | 通过 |
| III. 模块化、低耦合、高内聚 | 新增独立 `guidance` 云函数与 `pages/guidance`、`pages/tasks/task-detail`；发布集成点仅在 task/supplement 事务内调用快照 helper | 通过 |
| IV. 身份认证、权限隔离与数据安全 | 全部 action 在云函数鉴权；指导/快照/自查按角色与任务访问资格裁剪；样片仅返回授权任务范围 | 通过 |
| V. 关键操作审计与异常处理 | 类型/模板/启用/停用/自查写审计；快照失败使发布事务回滚，不伪报成功 | 通过 |
| VI. 统一代码规范与可维护性 | 沿用 ESLint + Prettier、统一 action 命名与错误码；快照生成抽为共享 helper | 通过 |
| VII. 关键业务逻辑自动化测试 | 模板启用校验、单一启用、快照不可变、无匹配、自查隔离、原流程回归均有契约测试 | 通过 |
| VIII. Git 版本管理与变更追踪 | 分支 `002-shooting-guidance-mvp`；提交关联 CR001-FR 编号 | 通过 |
| IX. 需求、规格与设计同步变更 | 规格已入库；设计、数据模型、契约、任务同批生成；实现前不改原 V1 行为 | 通过 |
| X. AI 决策边界与事实确认 | MVP 细则均来自 spec 的已授权 A-01—A-08；不新增类型名录、样片内容或评分规则 | 通过 |

> 无违反必须说明的复杂度；Complexity Tracking 无需填写。

## Project Structure

### Documentation (this feature)

```text
specs/002-shooting-guidance-mvp/
├── plan.md              # 本文件（$speckit-plan 输出）
├── research.md          # Phase 0 输出（关键设计决策）
├── data-model.md        # Phase 1 输出（新增集合与字段）
├── quickstart.md        # Phase 1 输出（可运行验证指南）
├── contracts/README.md  # Phase 1 输出（guidance 与发布集成契约）
├── spec.md              # 需求规格（既有）
├── checklists/          # 质量清单（既有）
└── tasks.md             # Phase 2 输出（$speckit-tasks 生成）
```

### Source Code (repository root)

```text
cloudfunctions/
├── _shared/
│   ├── constants.js          # 新增 COLLECTIONS 与状态枚举
│   ├── permission.js         # 新增 guidance action 角色与对象字段矩阵
│   ├── ids.js                # 新增模板/快照/自查确定性 ID
│   └── guidanceSnapshot.js   # 发布时快照生成（事务内纯 doc 操作）
├── guidance/
│   ├── index.js              # makeMain(actions, 'guidance')
│   ├── logic.js              # 类型/模板/启用/快照读取/自查
│   └── package.json
├── task/logic.js             # 首次完整发布/范围新增时生成快照
└── supplement/logic.js       # 补充任务承接发布时生成快照

miniprogram/
├── services/guidance.js      # 新增 guidance 封装
├── pages/guidance/           # 负责人维护类型/模板/样片/启停
├── pages/tasks/task-detail.* # 原任务详情：指导、样片、自查
├── pages/tasks/tasks.*       # 任务行进入详情；活动页选择指导类型
└── app.json                  # 注册新页面

tests/
├── contract/guidance.template.test.js
├── contract/guidance.publish.test.js
├── contract/guidance.check.test.js
└── contract/db-security.test.js  # 集合数 14 → 19
```

**Structure Decision**: 沿用 V1 的单仓库「小程序前端 + 云函数后端」结构；新增能力集中在 `guidance` 云函数与两个页面，发布集成只在既有事务内追加快照写入，不改变既有 action 契约语义。

## Design Decisions

1. **活动指导类型**：活动文档新增 `guidanceTypeId`（可空），与原 `form` 字段分离；行政在活动录入/编辑与补充需求入口选择，补充默认继承原活动类型。
2. **单一启用**：`guidanceEnabled` 集合以 `typeId` 为确定性文档 ID，保存唯一启用模板；启用/切换/停用在同一事务内更新该索引。
3. **模板版本**：模板文档 `version` 每次保存递增；启用时校验每个关键画面至少一张已核验真实样片；发布时读取模板文档完整内容并复制。
4. **快照不可变**：`taskGuidanceSnapshots` 以 `taskId` 为确定性 ID，复制文字、顺序、`fileId`、版本与来源；发布后无更新入口，模板维护不触碰快照。
5. **无匹配可发布**：无类型、无启用模板、类型停用或任务不适用时，适用任务记录 `matched:false` 与原因摘要；不阻断原发布。
6. **自查**：`taskCheckStates` 以「taskId + memberId」派生 ID；仅当前 active 且活动未关闭未取消、任务未完成时可改；终态只读。
7. **权限裁剪**：干事仅访问有资格任务的快照与本人自查；行政仅匹配摘要；负责人可维护并查看成员自查；纯管理员无默认业务权。
8. **样片**：客户端 `wx.cloud.uploadFile` 上传后提交 `fileId`；负责人显式勾选「已确认真实可用」并记录核验人/时间；不做 AI 鉴真或自动质量判断。

## Complexity Tracking

无宪章违反项，无需填写。
