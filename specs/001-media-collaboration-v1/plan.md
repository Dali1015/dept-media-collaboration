> CR-003（2026-11-02）身份准入的现行增量方案见 [plan.md](../005-member-join-approval/plan.md)：默认申请审核、自动建档绑定，增加受保护的 joinApplications 集合。下文凭证路径保留作兼容，未修改其他业务方案。

# Implementation Plan: 融媒体中心部门对接微信小程序 V1

**Branch**: `001-media-collaboration-v1` | **Date**: 2026-10-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-media-collaboration-v1/spec.md`（规格 0.3.0，CL-001—CL-017 已确认/依统一授权采纳）

## Summary

实现融媒体中心内部成员（行政部、影像部负责人、影像部干事、系统管理员）之间的活动对接与拍摄协作闭环：
行政录入活动对接单 → 影像部负责人承接/拒绝/要求补充 → 组织并发布影像任务（整体小组或拆分）→
干事认领或被执行派 → 反馈与交付成果 → 分级审核（普通素材负责人确认、剪辑成片负责人初审 + 老师线下终审登记）→
首次完整必要任务集合全部审核完成后自动关闭活动；取消走行政直接取消并保留历史；已关闭活动新增需求走独立补充工作。

技术路线已由用户在方案阶段确认：**原生微信小程序 + 微信云开发**。可信服务端校验、并发名额一致性、
审计追加与通知去重均由云函数（服务端）实现；前端只做展示与调用封装，不作为权限边界。

## Technical Context

- **Language/Version**: 前端 JavaScript（原生微信小程序基础库 ≥ 2.x，ES2015+）；云函数 Node.js 16/18（微信云开发运行时）
- **Primary Dependencies**: 微信云开发（`wx.cloud` SDK：`callFunction`/云数据库/云存储/云调用 `auth.code2session`）；前端无第三方运行时框架
- **Storage**: 微信云开发云数据库（文档型集合，支持事务与条件更新）；业务不存储大文件，素材位置仅记录文本/引用
- **Testing**: 云函数单元测试与契约测试用 Jest + mock 云数据库；前端关键纯逻辑（权限矩阵、口径计算）用 Jest + `miniprogram-simulate`
- **Target Platform**: 微信小程序（微信客户端内运行）；服务端为微信云开发环境
- **Project Type**: 微信小程序（前端 + 云函数后端）
- **Performance Goals**: 业务交互为低频内部协作，无高吞吐目标；并发认领须保证名额一致性（正确性目标优于吞吐，见 NFR-003）
- **Constraints**:
  - 所有业务权限与状态一致性必须在云函数服务端校验（NFR-001、宪章 IV）
  - 一次性邀请凭证绑定、并发认领、自动关闭必须为原子/事务操作，禁止产生重复绑定、超额占位或矛盾状态（NFR-002/003/004）
  - 审计只追加不改写、通知按“事件+接收人”去重、统计先裁剪授权再汇总（CL-015、CL-008、CL-009、NFR-005/007）
  - 不实现微信订阅消息、公开注册、老师登录、完整云盘、绩效评分等排除能力
- **Scale/Scope**: 仅融媒体中心内部成员（行政部 + 影像部）；V1 范围为规格中 10 个用户故事、57 条编号需求。规模数字未调研，方案不虚构容量（见 spec Assumptions）

## Constitution Check

*GATE: 基于 `.specify/memory/constitution.md` 1.0.0 逐条核对。Phase 0 与 Phase 1 完成后需复评。*

| 原则 | 方案满足方式 | 状态 |
| --- | --- | --- |
| I. 规格驱动，明确需求后编码 | 本 plan 直接依据已确认的 spec 0.3.0；未决项已清零，技术选型经用户确认 | 通过 |
| II. 需求编号与可验证验收 | 数据模型、云函数契约、任务均关联 AUTH/ACT/TASK/DEL/CLOSE/SUP/LOG/NOTIFY/STAT/VIEW/CFG/NFR 编号，验收条目对应 SC-001—SC-012 | 通过 |
| III. 模块化、低耦合、高内聚 | 云函数按业务边界拆分为 12 个有界上下文（见目录结构），DB 集合按实体划分，前端 pages/components/services 分层 | 通过 |
| IV. 身份认证、权限隔离与数据安全 | 云函数内统一鉴权中间件；对象+字段权限矩阵（CL-010、CL-013）；秘密不落库不入日志；凭证明文禁入日志 | 通过 |
| V. 关键操作审计与异常处理 | audit 集合只追加；关键操作失败不报成功、不丢旧史（CL-015、NFR-006） | 通过 |
| VI. 统一代码规范与可维护性 | 云函数统一目录/命名/错误码约定，ESLint + Prettier，公共鉴权与错误处理封装 | 通过 |
| VII. 关键业务逻辑自动化测试 | 并发认领、凭证一次性绑定、自动关闭判定、统计口径等关键逻辑必须有 Jest 单元/契约测试 | 通过 |
| VIII. Git 版本管理与变更追踪 | 全程 Git；提交关联需求编号；`.gitignore` 排除秘密与生成物 | 通过 |
| IX. 需求、规格与设计同步变更 | 后续业务变更先改 spec 再改 plan/data-model/contracts/tasks | 通过 |
| X. AI 决策边界与事实确认 | 技术栈（云开发、原生小程序）由用户确认；本方案不擅自新增业务规则 | 通过 |

> 无违反必须说明的复杂度；Complexity Tracking 无需填写。

## Project Structure

### Documentation (this feature)

```text
specs/001-media-collaboration-v1/
├── plan.md              # 本文件（$speckit-plan 输出）
├── research.md          # Phase 0 输出（技术选型决策）
├── data-model.md        # Phase 1 输出（云数据库集合与状态机）
├── quickstart.md        # Phase 1 输出（可运行验证指南）
├── contracts/           # Phase 1 输出（云函数接口契约）
├── spec.md              # 需求规格（既有）
├── checklists/          # 质量清单（既有）
└── tasks.md             # Phase 2 输出（$speckit-tasks 生成，plan 不创建）
```

### Source Code (repository root)

```text
miniprogram/                    # 原生微信小程序前端
├── app.js / app.json / app.wxss
├── pages/
│   ├── login/                  # 首次登录绑定（邀请凭证）
│   ├── activities/             # 活动列表/详情/录入
│   ├── review/                 # 活动审核/重大变更复核
│   ├── tasks/                  # 任务管理/发布/认领/退出
│   ├── delivery/               # 成果提交与审核
│   ├── notifications/          # 系统内通知
│   ├── statistics/             # 基础统计
│   └── admin/                  # 成员/角色/凭证/基础配置
├── components/                 # 跨页复用组件
├── services/                   # 前端封装 wx.cloud.callFunction（按模块）
└── utils/                      # 权限裁剪、日期、常量

cloudfunctions/                 # 云函数（可信服务端边界，按有界上下文拆分）
├── auth/                       # 登录、code2session、一次性凭证绑定/撤销/换绑
├── member/                     # 成员档案、部门、固定角色分配、启停
├── activity/                   # 活动对接单、审核决定、重大变更复核、取消
├── task/                       # 任务创建、首次完整发布、范围变更、人员调整
├── claim/                      # 自主认领（并发名额）、退出申请与审批
├── delivery/                   # 进度反馈、贡献提交、最终提交、审核、老师终审登记
├── close/                      # 自动关闭判定（事务）
├── supplement/                 # 已关闭活动独立补充工作
├── notify/                     # 通知生成与查询
├── audit/                      # 审计记录（多数由其他函数内置写入）
├── stat/                       # 基础统计（先裁剪授权再汇总）
├── config/                     # 基础配置、首位管理员受控初始化
└── _shared/                    # 共享鉴权/权限矩阵/错误码/审计工具（各函数公共依赖）

tests/
├── unit/                       # 关键业务逻辑单元测试（Jest）
├── contract/                   # 云函数契约测试
└── integration/                # 跨函数事务一致性测试
```

**Structure Decision**：采用「miniprogram/ + cloudfunctions/」的微信云开发标准布局。云函数按业务有界上下文拆分
（而非单函数路由），以满足宪章 III 的模块化与低耦合；共享鉴权、权限矩阵与错误处理收敛在 `cloudfunctions/_shared` 供各函数复用。
大文件素材不进入本项目，仅记录位置，因此无需 `cloudstorage` 目录依赖。

## 关键架构决策（摘要，详见 research.md）

1. **认证**：`wx.login` + 云调用 `auth.code2session` 得到 openid → 与一次性邀请凭证核验绑定已有成员档案；全部在云函数内完成，前端不接触 openid。
2. **权限**：每个云函数入口先经过共享鉴权中间件，按「角色 × 对象 × 字段」权限矩阵裁剪（CL-010/CL-013）；单一管理员不自动获得业务读取权。
3. **并发一致性**：认领名额用云数据库事务 + 条件原子更新实现「可信服务唯一受理次序」，生效时重验资格与名额（CL-017、NFR-003）。
4. **自动关闭**：在 cloudfunctions/close 中以事务完成「全部有效必要任务审核完成」判定与关闭落库，避免范围变更/取消/关闭之间的竞争（CLOSE-*、NFR-004）。
5. **审计与通知**：审计只追加；通知按「业务事件 + 接收人」去重，业务成功结果与通知记录在同一事务内写入或先业务后通知并幂等重试。
