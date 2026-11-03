# Implementation Plan: 006 三环境隔离

**Date**：2026-11-03；**Spec**：[spec.md](spec.md)；**状态**：准备稿，等待审核，禁止据此执行。
**Branch**：保持main。准备阶段只写本目录，未运行setup-plan、setup-tasks、分支/提交钩子或更新feature.json，依据用户本轮范围覆盖技能默认写入行为。2026-11-03后续授权仅将feature.json路由指向006，未建分支。

## Summary

复用原生微信小程序、现有13个云函数、微信文档库/传统存储及FakeStore。Development离线；新Test环境承接开发联调和测试版；Production保留现有资源和业务。显式构建目标、可信服务端实际环境检查、部署与执行权限隔离共同建立边界。当前云资源/线上版本未经实测（docs/handover.md记载Production约为001+002、19个集合、无joinApplications，仅作TV-08线索），不把main（b383052，含8358115）作为生产基线。

## Technical Context

- 语言/结构：现有CommonJS JavaScript、WXML/WXSS、PowerShell和Node本地工具；不引入新业务框架。
- 依赖：沿用现有Jest/ESLint/Prettier；云函数声明wx-server-sdk ~2.6.3，实际SDK和运行时需TV-01/02核实（不适用，见 README），不顺带升级。
- 存储：独立Test文档库和传统云存储，Production原址保留；不采用PG/SQL迁移。
- 测试：环境保护离线契约测试优先，FakeStore业务回归，获批后在Test做真实联调（不适用，见 README）；不对Production做写入式负向测试。
- 规模：13个既有函数，候选代码20个业务集合；生产实际集合另行核实。
- 性能：不新增未测量的时延、吞吐承诺；探针只处理环境元数据，不访问业务数据。
- 已证实/未证实能力：[research.md](research.md)；NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO。原要求：NC-01（已简化（Nywa 11-03））没有默认数值（已由上述决定取代）。

## Constitution Check

| 原则 | 本轮与后续设计符合方式 | 当前结论 |
| --- | --- | --- |
| I/IX 规格先行、同步变更 | 本轮仅文档，实施/云端各有独立批准门禁 | 文档符合，未授权实施 |
| II 唯一编号与验收 | ENV-001～019→AC01～22→V001～V028→任务 | 已建立追踪 |
| III 模块化 | 环境策略、构建、部署、数据管理分工；13个业务函数职责不变 | 设计符合 |
| IV 最小权限 | 客户端、服务端、部署身份、执行身份四层约束 | TV-01/03/05待验证（不适用，见 README） |
| V 审计和失败 | 先环境拒绝再业务处理；拒绝不写生产审计；逐项发布记录 | 设计符合，未实测 |
| VI 规范 | 复用检查规范，不加新框架，固定版本与产物 | 实施后验证 |
| VII 自动化 | 先证明拒绝路径零云副作用，再Test验证（不适用，见 README） | 全部未执行 |
| VIII Git追踪 | 006文档已由b383052提交并推送；后续实现获批后再建分支提交 | 无自动提交 |
| X 未知事实 | TV登记、NC-01（已简化（Nywa 11-03））、文档证据等级，不编造API或平台变量 | 已明确 |

**门禁结论**：可以交付准备文档，不满足实现/上线门禁；研究未决项不是已经关闭的事实。用户要求同时准备plan/tasks，不代表跳过其前置条件。

## Project Structure

本轮实际创建：spec.md、plan.md、tasks.md、verification.md、research.md、decisions.md、data-model.md、contracts/environment.md、quickstart.md、checklists/requirements.md、README.md。

后续获准后拟修改：
- miniprogram/app.js、utils/config.js、services/cloud.js、services/guidance.js：统一环境上下文和启动保护。
- cloudfunctions/_shared/db.js、serve.js：封闭目标覆盖路径，在请求内核验实际ENV，随后才接触业务资源。
- cloudfunctions/config/logic.js：增加项目自定义只读环境探针；初始化与集合升级拆分。
- cloudfunctions/guidance/logic.js及图片消费页面：同环境文件和既有角色授权；不回写历史快照。
- scripts/sync-shared.js、tests/jest.globalSetup.js、package.json、忽略规则和交接说明：受控本地构建与验证。

拟新增工程文件：
- config/environments.example.json；实际映射config/environments.local.json必须忽略、不包含秘密。
- scripts/environment-policy.js、build-environment.js、deploy-environment.ps1、manage-test-data.js。
- infrastructure/cloud-resources.json：函数、集合、索引、数据库/存储规则版本清单。
- tests/environment/*.test.js、tests/fixtures/environment/：拒绝路径、模拟工具与合成资料。
- docs/environment-isolation.md：获批后的操作手册。
这些名称是项目设计，不是已经存在的脚本或平台命令。

## 1. 环境与构建

| 目标 | 数据/调用 | 允许运行通道 |
| --- | --- | --- |
| Development | FakeStore、模拟接口，不加载真实SDK或凭据 | 本地自动化；不产生可连云的微信业务包 |
| Test（不适用，见 README） | 明确Test环境的13个函数、数据库、存储 | 测试构建的develop/trial |
| Production | 明确现有生产环境，保留业务资料 | 获批生产构建的release |

测试构建在release中拒绝，生产构建在develop/trial中默认拒绝。**这会影响平台审核**，TV-07关闭之前不发布正式版（不适用，见 README）；任何审核专用安全路由须补充设计并经用户批准，不在实现时临时放开生产。

buildProfile、targetEnvId、sourceCommit、resourceInventoryHash、artifactHash等是拟定的项目文件字段，不是微信内置环境变量。平台来源明确的是请求内getWXContext().ENV、客户端envVersion和DYNAMIC_CURRENT_ENV；仍需当前SDK适配验证。

本地登记需明确Test和Production ID、AppID、地域和各自存储资源归属。空值、占位值、相同目标、缺少归属证据一律拒绝。环境ID不是身份凭证；即使隐去ID也不能代替授权。

分别生成build/test/<releaseId>/与build/production/<releaseId>/不可变候选目录，各含前端、13函数、共享代码、依赖/配置清单、校验值。产物不得含凭据、真实个人资料、project.private.config.json或未获批的生产配置。测试构建不加载生产凭据，映射仅用于拒绝错误目标。

默认wx.cloud调用可单次覆写env，因此必须统一调用出口并静态检查绕过；是否采用专属Cloud实例取决于TV-01兼容性（不适用，见 README），失败不能退回默认实例。页面/服务不可从参数或缓存改目标。

## 2. 请求内服务端保护

1. 加载固定构建元数据，初始化SDK到DYNAMIC_CURRENT_ENV；此步骤不得访问业务数据库/存储。
2. 在每次handler上下文内读取getWXContext().ENV；不得在模块外缓存请求身份，不接受event.env、openid或客户端标签作为实际环境。
3. 空环境、local、未知映射或与构建目标不符时，返回项目自定义环境错误；不解析业务成员、不写拒绝审计、不实例化业务操作链。
4. 环境一致后才进入原鉴权与action处理，保留001–005规则。
5. 仅config.environmentInfo（拟新增项目action）在环境校验后返回白名单环境/版本元数据，绕开业务store和审计；不返回openid、密钥或完整运行环境。
6. 客户端握手成功前不调用auth.login/profile或业务接口；这些旧接口不是只读探针。

业务错误与环境错误区别处理，不能因环境错误自动清理生产成员或跨环境登录。初始化SDK/平台自动日志不等于业务数据写入；只允许记录无敏感值的最小环境错误元数据。

## 3. 13函数部署与共享代码

函数名单固定为activity、audit、auth、claim、close、config、delivery、guidance、member、notify、stat、supplement、task；_shared不作为第14个函数部署。

共享源码复制到指定构建目录，构建前检查固定函数名单及入口，构建后检查15个现有共享文件和所有后续新增共享文件一致性；以实际清单/哈希为准，不硬编码15作为永久数量。禁止上传正在由Trae等修改的工作目录，禁止残留旧shared文件混入产物。

每个函数依赖在Test验证后锁定实际版本和清单，不由根目录开发依赖锁文件推断云端依赖。锁文件/云端安装行为经TV-02确定后（不适用，见 README）再选具体方式。

部署wrapper需同时核对操作模式、显式目标、审批记录、文件哈希、配置差异、当前操作者可访问的资源范围。当前官方参数形态见research S05/S06；本机命令适配器要经TV-02锁定（不适用，见 README），不能把文档示例当作本机已执行命令。

禁止省略目标、调用env use改全局默认、交互猜环境、自动--force/--yes、默认删函数重建或覆盖触发器/秘密变量。无法证明配置保留时停止。

Test部署和运行身份仅能访问其tcb环境、SCF命名空间、COS/CLS等对应资源；Production身份单独保管。IAM不足时不以全权账号降级，也不声称保护完成。凭据取得和临时授权方式仅在获批实施阶段决定，不新增公开注册或业务管理员。

## 4. 集合、索引及规则

资源清单包含20个候选集合及相应索引/规则，不将生产历史19与候选20差异自动应用到Production。
- 只读计划先比较真实结构（需另行授权）；现有定义相同则跳过。
- 索引字段顺序、唯一性等参与比较；同名不同定义、异名重复、唯一性冲突均报告并停止。
- 禁止盲调“create相同索引”接口，S11明确可能删除重建；索引变更/删除需独立批准。
- schema应用与首位管理员初始化拆分；Test首次初始化可独立执行（不适用，见 README），生产不重跑initFirstAdmin。
- 数据库客户端read/write保持false；服务端仍受环境、成员和字段权限限制。
- 存储规则独立版本化，规则生效后需重新核验；不能用数据库ADMINONLY推断存储保护。

## 5. 样片与独立云存储

前端上传与读取均使用锁定Test或Production上下文。新文件引用需核验确实属于当前环境及资源，不接受随意字符串替换或仅路径前缀。历史Production快照不重写。

现有直接上传不能证明角色安全。拟在既有guidance职责内增加服务端授权上传/受控读取能力，保持负责人维护、授权影像人员读取、行政只见摘要等原范围。具体采用平台授权上传机制还是中转需TV-05验证（不适用，见 README）；不得凭空发明签名接口、存储角色表达式或新SDK调用。

规则若不支持业务角色判断，不能仅靠前端隐藏按钮放行；无法建立受控访问链即阻塞样片联调。若需新增持久文件元数据集合，应先更新006模型与资源清单，经审核后再实施，不暗中将业务集合扩容。

不复制生产模板/样片引用到Test。测试样片须单独获准用于测试并上传Test；已有原始成果外链不属于云存储隔离自动覆盖范围，Test数据不得包含这些生产链接。

## 6. Test数据生命周期（不适用，见 README）

数据操作必须具有独立Test目标核验、最小权限、显式批次和创建清单。先离线校验虚拟数据包，再获批Test初始化。测试姓名/联系方式/活动内容是虚构；真实参与测试者自身的微信绑定只由Test正常受控流程建立，不从Production复制或从虚拟openid伪造。

seed为可重试、可追踪操作，不能全库覆盖；部分失败记录已建对象。cleanup默认仅预览，核对批次清单与对象标记一致后处理；不匹配停止，不模糊匹配姓名，不删除审计。

数据、数据库ID、文件ID和未完成批次均进入Test清单；清理不得触及其他批次、常驻Test管理账号、审计或Production。完整Test环境重置不是日常cleanup功能，须另行授权和保留审计。

## 7. 备份、恢复与回退

Production备份读取/导出也不是本轮授权。未来需明确审批范围、责任人、加密位置、完整性校验、集合关联ID、对象清单/哈希、权限索引及兼容代码产物；秘密配置仅记录名称和受控恢复方式，不导出到普通清单。

文档库回档可能在源环境生成新集合，因此**禁止把Production回档用作006恢复验收**。先用合成数据验证导出/恢复工具；真实备份只在专用受限恢复空间另行获批后演练，不接入日常Test或小程序。

跨环境恢复、文件引用映射和一致性时点未证实，TV-06保持阻塞（不适用，见 README）；没有合适恢复空间不能用原地恢复替代。真实资料不能流入普通测试数据。不得原样恢复指向生产桶的fileId后访问生产图片。

应用回退只允许同环境的兼容代码版本，不自动还原数据库或跨环境fallback。恢复数据属于另一次单独批准操作，本规格不授权生产恢复写入。

## 8. 分阶段门禁与后续顺序

| 门禁 | 满足条件 | 此后允许范围（仍需相应用户授权） |
| --- | --- | --- |
| G0 文档审核 | 用户审核006，明确获准文件和阶段 | 仅获准的离线实现；云端仍禁用 |
| G1 离线保护（不适用，见 README） | 配置/服务端/命令拒绝路径测试通过，零真实云调用，固定产物 | 准备Test创建/部署计划，不自动创建 |
| G2 Test准入（不适用，见 README） | 用户批准新Test；真实Test归属、TV-03权限已确认；目标与产物已核对 | 仅批准的Test初始化及纯环境探针，用于验证TV-01/02；先不跑业务 |
| G3 Test业务（不适用，见 README） | TV-01/02/04/05关闭，结构规则和虚拟数据检查通过 | Test业务回归、测试版联调 |
| G4 生产候选（不适用，见 README） | TV-06/07/08和NC-01（已简化（Nywa 11-03））关闭，Test回归通过，生产最小补丁/回退/备份证据完整 | 仅提交生产发布审批，不自动部署 |
| G5 单次生产发布（不适用，见 README） | 本次人工批准、完整目标确认、哈希一致、最小权限和差异清单 | 仅本次获准生产治理发布；不迁移清理重建数据 |

TV验证只能使用获批的范围。先G1再G2，禁止为了验证保护而向Production试部署/试写。G2专门允许受控纯探针关闭SDK/CLI实测问题，避免“必须先完成业务验收才能验证环境”的循环依赖。（不适用，见 README）

## 9. 迁移顺序与旧客户端

先新建Test并隔离测试流程，Production不动；随后用Test体验包替换旧测试入口。旧体验包不会自动失效，需记录仍可能连接Production的客户端，不承诺能远程强制退出。（不适用，见 README）

如需生产端拒绝旧客户端，应另行批准最小版本准入规则，验证不影响真实业务；不能凭客户端自报版本作为唯一安全依据。没有这项证据时只可称“新测试入口已隔离”，不能称“所有旧包访问已阻断”。

生产补丁从核实后的线上基线制作，不直接把main的未上线功能一并部署。各阶段回退只撤回该阶段入口/兼容代码，不删除生产或历史记录。

## Complexity Tracking

无新业务框架、无常驻第三业务环境、无生产数据迁移。NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，专用恢复空间不再作为阻塞项。原要求：专用恢复空间是额外受限演练资源，需独立授权/额度；无法提供即阻塞，不伪装成已验收（已由上述决定取代）。接口、字段均在contracts和data-model标注“项目拟定”。
