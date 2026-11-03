# 006 技术研究与待验证事项

> 说明：本文中按 Test 环境、TV 系列和 G1–G5 门禁写的内容均不适用，见 README（Nywa 11-03 决定）。

日期：2026-11-03。只读取本地代码和公开官方文档；未登录/调用云管理接口，未运行CLI、SDK或项目测试。文档描述能力不等于当前账号、套餐、部署或wx-server-sdk ~2.6.3已经实测支持。

检索工具连接失败后，通过无凭据HTTP GET直接读取下列官方网页。只引用成功读取且具有对应正文的页面；状态200但只有导航/空页面不作为证据。未保存网页、凭据或敏感变量。

## 证实等级

- L：本地静态源码事实，不能代表线上。
- D：官方文档证实一般能力，不代表本机版本、账号授权或线上可用。
- V：当前项目指定环境实测。本轮没有任何V级证据。
- P：拟采用的项目设计，不能冒充平台API或已实现功能。
- TV：必须在相应阶段验证的事项；无法验证则失败关闭。

## 官方来源与核实结论

| 来源 | 文档已证实的能力及边界 |
| --- | --- |
| [S01 微信客户端初始化](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/reference-sdk-api/init/client.init.html) | 可明确指定环境；默认实例可被单次调用的env覆盖，也支持专属环境实例。因此仅修改app.js不足以防止其他调用绕过。具体基础库兼容性待TV-01。 |
| [S02 微信云函数初始化](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/reference-sdk-api/init/server.init.html) | DYNAMIC_CURRENT_ENV指向函数所在环境，文档注明SDK v1.1.0起支持。调用参数仍可覆盖目标，项目须封闭此绕过路径。 |
| [S03 getWXContext](https://developers.weixin.qq.com/miniprogram/dev/wxcloud/reference-sdk-api/utils/Cloud.getWXContext.html) | ENV表示当前函数环境；本地调试可能为local；必须在exports.main请求上下文内读取，不能在模块初始化时缓存调用上下文。~2.6.3实际返回待TV-01。 |
| [S04 小程序账号信息](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/account-info/wx.getAccountInfoSync.html) | envVersion含develop/trial/release。文档同时说明提审默认使用开发版，不能假定审核始终为release；Nywa 11-03 决定 Production 接受正式版、体验版、开发版（见 decisions.md ADR-009 更新），TV-07 不再阻塞正式发布。原要求：TV-07阻塞正式发布（已由上述决定取代）。 |
| [S05 微信开发者工具CLI](https://developers.weixin.qq.com/miniprogram/dev/devtools/cli.html) | 云函数部署/下载支持显式--env目标；目录和项目路径另有参数。云函数部署与小程序上传不是同一个目标选择。可视化工具的实际选择行为、版本和项目状态待TV-02。 |
| [S06 CloudBase CLI全局选项](https://docs.cloudbase.net/cli-v1/global-options) | 当前文档提供-e/--env-id，旧--envId为兼容别名；--config-file选择配置，--mode会加载对应.env；--yes会跳过确认。本项目不依赖隐含默认、不读取通用.env来猜目标。 |
| [S07 CLI默认环境](https://docs.cloudbase.net/cli-v1/envs/use) | 全局默认、项目cloudbaserc.json、命令行环境目标存在优先级。S06和S07对省略后的最终交互描述有差异；006不依赖任何省略行为。 |
| [S08 函数部署](https://docs.cloudbase.net/cli-v1/functions/deploy) | 可指定函数和--dir；--force可能覆盖配置与触发器。环境变量处理有CLI版本差异，旧版可能整体覆盖。禁止自动采用--force或空变量配置，必须锁定工具版本和保留策略。 |
| [S09 CAM访问管理](https://docs.cloudbase.net/cam/access-manage) | 有环境资源级授权，完整部署还涉及SCF命名空间、COS及CLS等资源。只限制tcb资源或只隐藏按钮不足以隔离。当前微信账号是否可配置相应策略、执行角色和关联资源范围待TV-03。 |
| [S10 文档库索引](https://docs.cloudbase.net/database/data-index) | 官方说明控制台支持单字段、组合、地理和唯一索引；字段顺序影响语义。不是SQL/PG迁移方案。 |
| [S11 Manager SDK数据库](https://docs.cloudbase.net/api-reference/manager/node/database) | updateCollection支持索引操作，但同名创建可能先删后建，多项操作可能部分成功。它不是项目现用wx-server-sdk的现成接口，也不是安全幂等保证。适配器与实际权限待TV-04。 |
| [S12 数据库基础权限](https://docs.cloudbase.net/database/data-permission) | 集合可设客户端无权限。本地buildSecurityRules声明不等于线上已应用；管理端仍须角色与环境保护。 |
| [S13 云存储规则](https://docs.cloudbase.net/storage/security-rules) | 传统存储有文件级规则；规则约束客户端，不约束服务端和控制台。规则更新生效有延迟，必须等待后复核，不能用固定等待替代验证。 |
| [S14 云存储基础权限](https://docs.cloudbase.net/storage/data-permission) | 私有读取与直接公开URL展示并不等价；不能为显示图片开放公共权限。该文档区分传统和PG模式，本项目不迁移PG。 |
| [S15 获取存储规则](https://docs.cloudbase.net/cli-v1/storage/classic/rules-get)、[S16 更新存储规则](https://docs.cloudbase.net/cli-v1/storage/classic/rules-update) | 当前CLI文档有传统存储规则读取/更新；实际安装版支持情况和结构待TV-02/05。不要把数据库ACL作为存储规则。 |
| [S17 存储下载](https://docs.cloudbase.net/cli-v1/storage/classic/download)、[S18 存储列表](https://docs.cloudbase.net/cli-v1/storage/classic/list) | 有文件/目录下载及列表能力；不证明一键备份全环境、对象版本回溯、元数据保全或一致性快照。备份校验与恢复待TV-06。 |
| [S19 数据库回档](https://docs.cloudbase.net/database/backup) | 传统文档库描述自动备份和生成新集合回档；可用时间以控制台为准。不是跨环境恢复或不写生产的保证，不能据此在Production试回档。套餐保留窗口不冒充项目承诺。 |
| [S20 数据导出](https://docs.cloudbase.net/cli-v1/db/nosql/dump)、[S21 CLI回档](https://docs.cloudbase.net/cli-v1/db/nosql/restore) | 导出与时间点回档是不同能力；restore参数描述原/新集合映射，不证明可指定另一环境作为恢复目的地。跨环境恢复链需单独验证。 |

所有链接只支持对应一般能力结论；没有引用营销描述推定当前套餐可用。未确认函数运行时版本、当前计费、生产部署版本或控制台权限。

## 本地事实（L级）

- app.js经utils/config.js取得空CLOUD_ENV，传入undefined；没有明确的三环境映射。
- services/cloud.js沿用默认上下文；guidance.uploadSample直接上传，模板接收fileId时未核验环境。
- 13个index.js均复用shared/serve，规范db.js使用DYNAMIC_CURRENT_ENV；本地13份db/serve副本哈希与规范相同。
- 13个函数依赖声明为wx-server-sdk ~2.6.3，各自没有package-lock；不得由声明推断云端实际安装版本。
- sync-shared.js只复制本地代码；npm pretest和Jest globalSetup会调用它，因此本轮没有运行测试。
- 集合清单为20；历史文档曾记生产19，不能据此自动补建生产集合或断言线上缺失。
- auth.login可能写绑定码；拒绝路径可能写审计；initFirstAdmin会在初始化守卫之前尝试建集合，不是只读探针。
- 未发现完整部署目标门禁、索引/存储规则部署清单、备份恢复流程；001–005和本地main不代表线上版本。
- 本地main/b383052在005之后含8358115（发布通知全部干事等，见CR-004）；docs/handover.md记载Production约为10-31部署的001+002、19个集合、无joinApplications。两者均为本地/交接资料，不是V级实测，需TV-08关闭。

## G0 本机版本证据（T002，2026-11-03，L级）

获准范围内只读取本机文件元数据/包清单，**未执行**任何 tcb/cloudbase 或微信开发者工具 CLI 命令（含 `--version`/`--help`，PM 禁止执行这些 CLI），未读取 `project.private.config.json`、登录态或凭据，未连接云。

| 项目 | 本机证据 | 结论与边界 |
| --- | --- | --- |
| Node.js | `node -v` → v24.16.0 | 仅本地工具/测试运行时；不代表云函数运行时（TV-01/02） |
| Jest | node_modules/jest/package.json → 29.7.0 | 离线测试框架，沿用既有依赖，未新增依赖 |
| CloudBase CLI | 全局 npm 目录 `@cloudbase/cli/package.json` → 3.8.10；PATH 中有 `tcb.ps1`、`cloudbase.ps1` | 只证明已安装；参数形态、默认环境优先级、`--force` 与环境变量保留行为**未本机验证**，TV-02 离线部分未关闭 |
| 微信开发者工具 | 安装目录 `cli.bat` 存在；安装目录内主程序 package.json 标注 Stable v2.02.2608080 | 只证明已安装；CLI 帮助未读取，`--env` 等显式目标行为待 TV-02 |
| 小程序基础库 | project.config.json（已跟踪部分）`libVersion` 2.32.3 | 本地编译设置，不代表真机/审核版本；`wx.cloud` 单次 env 覆写与专属实例行为待 TV-01 |
| wx-server-sdk | 13 个函数 package.json 声明 `~2.6.3`；仓库及各函数下**没有**安装 `wx-server-sdk` | 无法在本机静态核对实际版本；`getWXContext().ENV`/`local` 语义待 TV-01 在获批 Test 探针中验证 |
| 触发器/函数配置 | 13 个函数目录内无 `config.json`；`config` 函数读取运行变量名 `BOOTSTRAP_TOKEN`（仅名称） | 线上触发器、运行变量现状未核实（TV-02/TV-08） |

TV-01/02 离线部分：本次实现的离线适配器测试只证明项目代码在“SDK 返回空/local/不符 ENV”时失败关闭，以及部署包装不会调用任何 CLI；**不证明**平台实际返回值或 CLI 行为。TV-01、TV-02 状态保持未关闭。

## T015 最小权限与部署保留设计（2026-11-03，离线设计，未在平台核实）

资源清单见 `infrastructure/cloud-resources.json`（只记录名称与设计，不含任何秘密值）。

| 资源 | Test 部署身份 / 运行角色 | Production | 核实状态 |
| --- | --- | --- | --- |
| tcb 环境 | 仅 Test 单环境授权 | 单独保管，仅 G5 获批的一次性发布 | TV-03 待核实 |
| SCF 函数 | 仅 Test 命名空间 13 函数代码更新；不删除重建 | 同左，限 Production | TV-02/TV-03 |
| COS 存储 | 仅 Test 存储桶 | 仅 Production 存储桶；不试写 | TV-03/TV-05 |
| CLS 日志 | 只读 | 只读 | TV-03 |

- 禁止全权账号、通配资源与跨环境隐含权限；IAM 不足时不降级为全权账号，也不宣称保护完成。
- 部署只更新函数代码；环境变量（清单只记名称，如 BOOTSTRAP_TOKEN）、触发器、超时与内存必须保留；无法证明保留时停止，不推送空变量清单，不读取/输出变量值。
- TV-02（CLI 参数与行为）、TV-03（IAM 资源级限制）未关闭前 `autoDeploy=false`，`scripts/deploy-environment.ps1` 只提供预览与差异计划，执行适配器不启用。
- 索引定义待 TV-04，清单中 `indexes` 暂为空；不把候选 20 集合与生产历史 19 集合的差异自动应用到 Production。

## 待验证登记

| 编号 | 待验证内容 | 所需证据与阻塞阶段 |
| --- | --- | --- |
| TV-01 | 现用SDK/基础库的ENV、local、DYNAMIC_CURRENT_ENV和明确环境实例行为 | 离线适配器测试后，获批Test用无业务副作用探针验证；真实云业务联调前必须关闭。 |
| TV-02 | 本机CloudBase/微信CLI版本、显式目标及参数优先级；可视化工具选择；安装依赖、环境变量和触发器保留策略 | 实施获准后先看帮助/版本和只读计划；Test指定目录部署证据。未通过不开放自动部署。 |
| TV-03 | 账号能否创建独立Test；部署身份和执行角色能否同时限制tcb/SCF/COS/CLS及相关能力 | 用户提供批准后的控制台元数据和脱敏策略审查；不向Production试写。没有足够隔离则不启用测试自动化，不能用全权账号降级。 |
| TV-04 | 当前文档库索引和ACL的可读差异接口、幂等适配、异步状态与唯一索引冲突 | 单独获批Test临时合成集合验证；相同定义必须跳过，变更/删除必须独立审批；未关闭不执行批量业务结构应用。 |
| TV-05 | 传统存储模式/资源归属、角色级受控上传读取、现有SDK授权方式、规则生效与文件ID识别 | Test独立文件和角色矩阵；无受控可行路径则阻塞相关界面，禁止公开读写兜底。 |
| TV-06 | 当前套餐备份窗口、导出范围、对象完整性、加密与专用恢复空间的真实恢复链 | 先以合成资料验证工具；真实备份演练另行批准，不能用同环境回档冒充跨环境恢复。不适用：NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，不阻塞生产发布。原要求：未满足阻塞生产发布门禁（已由上述决定取代）。 |
| TV-07 | 平台审核、开发/体验/正式通道与同一候选包的安全环境映射 | 核对实际提审流程并经用户批准；Nywa 11-03 决定 Production 接受正式版、体验版、开发版（见 decisions.md ADR-009 更新），不再阻塞正式发布。原要求：当前默认拒绝非release的生产构建，不能保证能通过审核。未解决禁止正式发布；不得临时放开生产（已由上述决定取代）。 |
| TV-08 | Production准确资源归属、线上版本和仍使用旧体验包的人群 | 用户核实的控制台只读记录与发布清单；本轮不查云。不适用（Nywa 11-03 决定：不建 Test 环境，上线前做一次数据导出后直接发布到现有正式环境）；上线前只读盘点见 release.md。原要求：关闭前不制作或部署生产补丁（已由上述决定取代）。 |

## 用户政策待确认

**NC-01（已简化（Nywa 11-03））**：上线前导出一次数据库，不另定 RPO/RTO；不再阻塞恢复指标和Production发布。Nywa 11-03 决定：不建 Test 环境，上线前做一次数据导出后直接发布到现有正式环境。原要求：备份保留期限、RPO、RTO、备份责任人及受限恢复空间。没有默认数值，不把平台默认保留窗口视为用户承诺。该问题阻塞恢复指标和Production发布，不阻止编写本轮文档（已由上述决定取代）。

## 研究完成状态

七类指定研究均有官方资料或明确的待验证边界；文档研究已完成，当前项目实测没有进行。006是带门禁的准备稿，不满足“全部技术疑点已消除”的实现入口条件。
