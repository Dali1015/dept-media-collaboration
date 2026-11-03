# 006 三环境隔离规格包

项目：融媒体中心部门对接微信小程序。日期：2026-11-03。
**状态：规格准备完成，等待审核；无业务代码、配置、脚本或云端变更。**
**G1–G5、TV 系列、Test 相关门禁：不适用（Nywa 11-03 决定）；现有离线保护与部署保护代码保留。**
本地基线main/b383052（2026-11-03核实，与origin/main一致）：6ed5afe（005）之后依次为8358115（直接提交main，9个文件：cloudfunctions/task/logic.js、活动/任务/通知页面及tests/contract/task.scope.test.js，由CR-004追认）和b383052（本规格包提交）。006文档已提交并推送至origin/main。本地基线仅描述本地代码，不代表Production部署版本。

## 文件索引

| 文件 | 完整交付内容 |
| --- | --- |
| [spec.md](spec.md) | 19项ENV需求、六个故事、22项验收、范围和成功标准 |
| [plan.md](plan.md) | 三环境架构、构建/服务端/部署/数据/存储/恢复方案、G0～G5门禁 |
| [tasks.md](tasks.md) | 40项依赖排序任务，全部未执行 |
| [verification.md](verification.md) | 28项验收和需求—场景—任务追踪，全部运行用例未执行 |
| [research.md](research.md) | 七类平台能力研究，21个官方来源编号、TV-01～08及NC-01（已简化（Nywa 11-03）） |
| [decisions.md](decisions.md) | 十项设计决策、备选方案、安全边界、Spec Kit作用域例外 |
| [data-model.md](data-model.md) | 仅工程元数据模型，不新建业务集合 |
| [contracts/environment.md](contracts/environment.md) | 拟定环境探针/本地工程操作契约，明确区分平台能力 |
| [quickstart.md](quickstart.md) | 后续获批阶段的阅读、人工操作和验证纪律 |
| [checklists/requirements.md](checklists/requirements.md) | 需求质量16/16满足（Nywa 11-03 决定：不建 Test 环境，上线前做一次数据导出后直接发布到现有正式环境；NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO）。原要求：需求质量13/16满足，三项门禁仍待关闭（已由上述决定取代） |
| [README.md](README.md) | 本索引、依赖、冲突检查和本轮状态 |

## 目标架构

```mermaid
flowchart LR
  D[Development 离线] --> F[FakeStore与模拟接口]
  T[开发联调与Test测试版] --> TC[Test独立云函数]
  TC --> TD[Test数据库]
  T --> TS[Test云存储]
  P[获批正式版] --> PC[现有Production云函数]
  PC --> PD[现有生产数据库]
  P --> PS[现有生产云存储]
```

Development默认无云连接；联调明确选Test。测试版只Test，正式版只Production；任何配置、权限或通道不确定时失败关闭。Production不迁移、清理或重建。

## 与001–005的依赖

| 既有规格 | 006依赖及保护内容 |
| --- | --- |
| [001 V1](../001-media-collaboration-v1/spec.md) | 沿用活动/必要任务、分派认领、退出、审核链、关闭和补充任务，以及审计/数据权限 |
| [002 拍摄指导](../002-shooting-guidance-mvp/spec.md) | 保留负责人维护、标准样片和发布快照；新Test样片独立，生产历史不回填 |
| [003 界面](../003-apple-ui-refresh/spec.md) | 复用既有风格和可访问操作，环境标签不泄漏实现细节或扩大权限 |
| [004 分工](../004-role-workflow-completion/spec.md) | 保留唯一管理员、行政/负责人/干事边界和身份缓存 |
| [005 加入审批](../005-member-join-approval/spec.md) | 沿用申请审核、旧凭证兼容、显式关联、批量原子批准和停用保护，不复制生产绑定到Test |
| [CR-004 发布通知与时间选择器](../007-publish-notify-time-picker/spec.md) | 8358115已在main：首次整体发布/范围新增通知全部有效影像干事、活动时间系统选择器、负责人按活动分组工作台；纳入回归基线，不复制生产通知到Test |

006没有覆盖业务规则的效力。004有旧邀请登录措辞，005已提供现行增量依据；本轮仅指出，不改原文。依据docs/handover.md（交接记录，非本轮实测），Production疑似仍运行约2026-10-31部署的001+002版本：19个集合、未建joinApplications，003～005及8358115均未上线；该说法须在TV-08经单独批准的只读核实后才能作为事实。治理补丁不能直接从main全部发布。

## 命名与工作流

006目录在本地未占用。保留001-spec-history历史分支和既有codex前缀差异，不重命名；远端未实时查询。当前仍main，未执行feature分支钩子，未创建006分支。

用户只允许006文档，因此未运行会写范围外文件的setup/feature/commit命令，也不更新.specify/feature.json。当前只读核实的feature_directory仍为specs/005-member-join-approval；未来执行Spec Kit前必须显式定位006并核对路由，不能默认执行旧feature任务。

2026-11-03后续授权更新：.specify/feature.json（本地忽略文件）的feature_directory已改为specs/006-environment-isolation，branch信息字段记为main；未创建分支、未运行任何Spec Kit脚本或钩子。路由更新不构成implement授权。

## 未决项与实施顺序

- TV-01实际SDK/基础库环境身份、TV-02工具目标和配置保留、TV-03账号/权限、TV-04索引ACL、TV-05存储授权、TV-06恢复、TV-07审核通道、TV-08生产真实基线/旧客户端。
- NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO。原要求：NC-01（已简化（Nywa 11-03））备份保留期、RPO/RTO、责任人和受限恢复空间须人工批准（已由上述决定取代）。
- 顺序：审核006并授权离线实现→先建立拒绝保护和固定产物→单独批准创建Test与最小权限→Test纯探针→结构/存储/虚拟资料→业务回归与入口切换→单独核实生产基线/备份/审核流程→单次生产治理审批。
- 每一云端阶段必须单独授权；不把任务清单当作执行命令。当前不进入任何实现或云操作。

## 完整性与冲突检查

静态检查目标：ENV编号19个、AC22个、V28个、T40个连续且唯一；每需求有场景/用例/任务；本目录及001–005引用存在；任务全未执行；只新增006文档。
内容审查：原业务不变量保留；Development无云、Test独立、Production原址不动；默认环境/旧包/审核/恢复限制已明确，没有未登记的权限放宽或生产数据迁移。
需求质量16/16满足（原三项按 NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO 关闭）；技术能力的D级资料不冒充V级实测。原要求：需求质量13/16满足，三项未满足保留原状（已由上述决定取代）。

2026-11-03静态检查结果：11份Markdown文件；19个需求、22个AC、40个任务、28个验收用例编号连续唯一；19行需求追踪齐全；22个本地链接均可解析；任务无已完成标记；无尾随空格或多余文件尾空行。Git只显示新增006目录，无已跟踪文件修改（准备阶段状态；该目录随后由b383052提交并推送）。该检查仅使用文件读取与编号/链接校验，不调用项目模块、测试或SDK。

## 本轮禁止及事实边界

未运行项目测试、构建、部署工具或云SDK；没有云端查询、创建环境、部署、迁移、清理、索引/规则/存储修改、备份或恢复；未读取凭据/AppSecret/敏感变量值。官方资料仅通过公开网页GET读取。准备阶段本身没有Git提交或推送；规格包随后以b383052提交并推送至origin/main（见Git历史）。

## 事实更正记录

- 2026-11-03：按用户授权更正本地基线（6ed5afe→b383052，补记8358115）、006已提交推送、handover所载生产基线线索（待TV-08）和feature路由；将CR-004（[specs/007](../007-publish-notify-time-picker/spec.md)，8358115追认）纳入001～005回归基线。ENV需求、AC、任务数量与编号均未改变。

## G0 离线实现批准记录（T001）

- **批准**：2026-11-03，Nywa 批准 006 G0，经 Projects Manager 在项目频道「融媒同频 微信小程序」转达：离线实现 Phase 1–4（T001～T020），允许运行本地测试（`npm test`、`sync-shared`，会写各云函数 `shared/` 副本），零云调用，不 push。
- **范围**：环境共享校验与占位登记模板；小程序启动/调用出口的环境锁定与握手；云函数请求内环境核验与 `config.environmentInfo` 纯元数据探针；固定产物构建与校验；部署预览/拒绝与一次性批准消费（执行适配器未启用）；资源差异计划；虚拟数据包与 Test 批次 seed/清理计划工具。代码只在本地按阶段提交。
- **禁止**：任何云端操作（tcb/CloudBase CLI、微信开发者工具上传/部署、建集合、改规则索引、seed/清理真实数据、回档、initFirstAdmin）；触碰现有共享环境（按 Production 对待）；git push/force/reset/rebase；读取或输出 `project.private.config.json`、凭据或敏感变量；修改 001–005 及 CR-004（8358115）业务行为；改动工作区既有的两个 wxss 和 specs/007；新增 npm 依赖。
- **仍未授权**：G1 之后的一切（创建 Test、Test 探针/部署/初始化、生产只读/备份/恢复/发布）。Phase 5 及以后任务不在本次范围。
