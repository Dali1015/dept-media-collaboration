# 006 环境隔离验收方案

日期：2026-11-03；状态：**验收设计，全部运行时用例未执行**。文档创建、官方资料读取及静态一致性检查不是业务测试，也不是云端验收。

## 目标及授权

- O：离线模拟，使用FakeStore/模拟SDK/模拟CLI；真实网络调用计数必须为零。
- T：仅获批独立Test环境；需G2或G3，不得把默认环境当Test。（不适用，见 README）
- R：另行批准的专用受限恢复空间，不能是Production或日常Test。
- P-read：Production只读基线或受控备份读取；上线前只读盘点与导出一次数据库按 release.md 第 1、3 步执行，由 PM/Nywa 另行批准（NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO）。原要求：需另外批准的Production只读基线或受控备份读取；本轮未批准（已由上述决定取代）。
- P-deploy：仅G5人工批准的本次治理发布，不执行负向试写、迁移、清理或数据库恢复。（不适用，见 README）

所有负向Production场景在O中验证拒绝。平台权限从获批只读策略审查和Test资源证据核验，不通过实际向Production部署/写入来证明拒绝。真实业务可能同时产生记录，因此不能只用生产总数未变化判定无污染。

## 验收矩阵

每个用例记录：执行人、时间、审批引用、Git/产物哈希、目标及实际环境、操作范围、期望、实际、证据路径和结论。下表所有状态统一为“未执行”。

| 用例 | 范围 | 前置、动作及必须观察到的结果 | 需求 |
| --- | --- | --- | --- |
| V001 | O | Development运行正常业务测试；只有FakeStore/模拟接口，真实SDK/网络调用为零 | ENV-001 |
| V002 | O | 缺失/占位/无效ID、相同Test/Production、缺资源归属时构建和启动拒绝，无默认连接 | ENV-002/004 |
| V003 | O→T（T 不适用，见 README） | Nywa 11-03 决定（ADR-009）：Production 接受 develop、trial、release 三种版本。Test develop/trial→Test；获批正式包release只指向Production，未获G5不实际连接生产。原要求：Test develop/trial→Test；Test release、Production develop/trial默认拒绝；获批正式包release只指向Production，未获G5不实际连接生产（已由上述决定取代） | ENV-003/013 |
| V004 | O | 篡改页面参数、二维码、缓存、event.env和单次SDK env；不能改变目标或放开权限，零错误目标请求 | ENV-004/005 |
| V005 | O→T（T 不适用，见 README） | actual ENV与构建不符；store、成员解析、审计和存储调用全部为零；Test实测用Test目标与不匹配的非生产占位期望值 | ENV-005 |
| V006 | O | ENV缺失、local、unknown及请求外缓存上下文全部拒绝真实云业务访问；原FakeStore路径继续离线 | ENV-001/005 |
| V007 | O→T（T 不适用，见 README） | 纯环境握手成功只读白名单元数据；失败时不调用auth.login/profile、业务和审计，不泄露openid/变量值 | ENV-013/018 |
| V008 | O | 13函数入口、全部共享文件及依赖与清单哈希匹配；残留shared/缺函数/混入私人配置时拒绝构建 | ENV-006/018 |
| V009 | O | 省略部署目标、默认环境冲突、产物/命令目标不符、以Test模式指定Production时，子进程/SDK执行次数为零 | ENV-004/006 |
| V010 | O＋T策略审查（T 不适用，见 README） | Test部署身份与执行角色的tcb/SCF/COS/CLS等资源范围均局限Test；禁止全权或跨环境隐含权限；Production不做试写 | ENV-007 |
| V011 | O | 未批准、批准目标/哈希/范围不符、批准被撤销或已消费时拒绝；产物变化必须重新批准，不能以--yes替代 | ENV-012 |
| V012 | O→T（T 不适用，见 README） | 第N个函数失败、触发器/运行配置差异或秘密变量保留策略不明时停止，记录已成功和失败；不自动发前端、不删除重建 | ENV-006/018 |
| V013 | O→T（T 不适用，见 README） | 合成Test集合重复应用相同索引/规则实际无DDL；异名重复/同名不同定义/唯一冲突返回差异并停止；不盲调先删后建API | ENV-008/014 |
| V014 | T（不适用，见 README） | 候选集合按清单存在，客户端直连读写被拒；授权云函数按001～005处理；规则版本与证据一致 | ENV-008/017 |
| V015 | O→T（T 不适用，见 README） | Test上传/保存/读取仅接受Test文件；Production fileId用合成字符串测试并在解析前拒绝，不实际请求生产文件；未知归属拒绝 | ENV-009 |
| V016 | T（不适用，见 README） | 负责人、干事、行政、未绑定、停用者分别验证上传/读取/删除；权限与原职责一致；规则生效后复核，不公开权限修图 | ENV-009/017 |
| V017 | O | 数据包扫描及人工抽查只有虚构个人/业务内容，不含真实openid/邀请/凭据/生产链接；真实测试者绑定由Test正常流程另建 | ENV-010/018 |
| V018 | O | seed/cleanup指定Production、缺批次/缺清单、目标元数据错误时，在SDK加载和审计前拒绝，云调用为零 | ENV-011 |
| V019 | T（不适用，见 README） | seed重试不重复创建；部分失败可追踪；cleanup预览后仅删准确清单内本批对象/文件，其他批次/常驻账号/审计保留 | ENV-011 |
| V020 | O→T（T 不适用，见 README） | 对照001～005及CR-004执行身份申请/旧凭证/角色/分派认领/退出/指导快照/审核/关闭/补充工作及身份缓存回归，并含8358115的首次发布/范围新增通知全部有效影像干事、活动时间选择器，全部适用项通过 | ENV-017 |
| V021 | O＋T证据（T 不适用，见 README） | Test运行/脚本不触发Production写调用；目标路由、身份权限、执行清单和日志共同证明无本次测试来源生产操作，不依赖全库计数 | ENV-002/007/017 |
| V022 | O＋P-read | NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO（release.md 第 3 步）；不将秘密导出进普通清单。原要求：NC-01（已简化（Nywa 11-03））及读取授权已批准；备份覆盖关联ID、对象、文件引用、索引规则、代码版本，已加密且哈希/数量/一致性时点可核验；不将秘密导出进普通清单（已由上述决定取代） | ENV-015/018 |
| V023 | O→R | NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，恢复演练不作为上线前提。原要求：先合成资料验证工具，真实备份只在受限恢复空间验证；保持关联ID，重建副本文件映射，不访问生产桶，达到获批RPO/RTO；TV-06未知保持阻塞（不适用，见 README）（已由上述决定取代） | ENV-015 |
| V024 | O→T（T 不适用，见 README） | 同环境回退到兼容代码，数据无自动回滚；Test故障不切Production；不兼容组合拒绝 | ENV-016 |
| V025 | T＋记录（T 不适用，见 README） | 新体验包明确进入Test；记录旧包停止使用/替换范围和未阻断风险；未单独验证前不宣称旧包失效 | ENV-019 |
| V026 | O＋审核记录 | （不适用，见 README）Nywa 11-03 决定（ADR-009）：Production 接受 develop、trial、release 三种版本。原要求：按TV-07核实审核通道和候选包映射；安全方案经人工批准并证明审核不访问生产；不能临时放开develop/trial生产连接（已由上述决定取代） | ENV-003/012 |
| V027 | P-read＋候选审查 | 核实线上代码/SDK/资源；不自动补建第20集合。Nywa 11-03 决定：本次直接发布 main 全部已验收提交（含 003–005、CR-004、006），具体功能清单列入上线方案由 Nywa 一并审批。原要求：核实线上代码/SDK/资源，制作最小治理补丁；不因main合并带入未上线业务（已由上述决定取代） | ENV-017 |
| V028 | O＋证据审查 | 每项验收区分D/L/V等级；审批/目标/版本/差异/执行结果齐全，日志产物不含密钥/AppSecret/敏感变量值，未执行项不标通过 | ENV-018 |

## 需求—场景—任务追踪

| 需求 | AC | V | 实施任务 |
| --- | --- | --- | --- |
| ENV-001 | 01、03 | 001、006 | T004～010 |
| ENV-002 | 02、05、16 | 002、021 | T005、T021、T027 |
| ENV-003 | 04 | 003、026 | T006～008、T032 |
| ENV-004 | 02、08 | 002、004、009 | T004～008、T013～014 |
| ENV-005 | 07 | 004～006 | T009～010、T022 |
| ENV-006 | 08、11 | 008、009、012 | T011～014、T025 |
| ENV-007 | 09 | 010、021 | T015、T021、T027 |
| ENV-008 | 05、12 | 013、014 | T016、T023 |
| ENV-009 | 06、09 | 015、016 | T008、T024～025 |
| ENV-010 | 14 | 017 | T017～019、T026 |
| ENV-011 | 13、15 | 018、019 | T018～020、T026 |
| ENV-012 | 10 | 011、026 | T013～014、T032～033、T037 |
| ENV-013 | 04、07、22 | 003、007 | T006～010、T022、T027 |
| ENV-014 | 12、16 | 013、014 | T016、T023 |
| ENV-015 | 17、18 | 022、023 | T028～031 |
| ENV-016 | 19 | 024 | T029、T033、T036 |
| ENV-017 | 05、16、20 | 014、016、020、027 | T023～024、T030、T034、T036～037 |
| ENV-018 | 22 | 007、008、017、022、028 | T011～016、T030、T038～040 |
| ENV-019 | 21 | 025 | T035～036 |

## 分阶段通过条件

- 文档：编号、依赖、门禁、证据等级齐全；不是运行验收通过。
- 离线：所有保护与业务离线回归通过，真实云调用为零，方可申请G2（G2 不适用，见 README）。
- Test：TV-01～05相应关闭、规则与虚拟数据合规、所有适用T用例通过，方可申请生产候选评审。（不适用，见 README）
- 生产候选：TV-06/07/08、NC-01（已简化（Nywa 11-03））及V020/V022～028要求全部满足；独立批准生产基线读取/备份/恢复。（不适用，见 README）
- 单次生产发布：取得G5且仅执行获批操作。没有批准时本阶段保持“未执行”，不影响如实交付Test成果。（不适用，见 README）

## 备份恢复判定细则

备份成功不等于恢复成功；Test合成数据演练不等于真实生产备份可恢复。平台同环境回档生成新集合仍是源环境写入，不允许以此满足V023。

恢复空间必须独立授权、限制人员/网络/凭据，不接入日常小程序或Test；演练产物含真实资料时遵循获批保留/销毁流程。未核实完整恢复能力、文件映射，不勾选相关验收；RPO/RTO 按 NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO。原要求：未核实完整恢复能力、文件映射或RPO/RTO，不勾选相关验收（已由上述决定取代）。

## 本轮证据状态

已完成：本地只读复核、公开官方资料核实、006文档静态编号/路径/追踪检查。
未执行：测试、构建、CLI、云端只读查询、创建环境、部署、数据库/存储/规则操作、备份导出、恢复、微信真机与审核验证。
历史35套件/265项记录仅为既有交付证据，本轮没有重跑，不作为006已通过证明。

## 测试口径决定（PM 于 11-03 决定）

决定人：Projects Manager（Nywa 指定的本项目对接人及日常决策人）；日期：2026-11-03。由测试 bot 记录。本节只规定离线验收的断言口径，不改变上文任何用例状态（仍为"未执行"），也不授权任何云端操作。

1. **零云调用**：用 mock 拦截 wx-server-sdk 和 wx.cloud，断言调用次数为 0（V001 及所有 O 类用例）。
2. **错误码**：ENV_* 错误码仍是候选，不断言具体值；只断言拒绝发生在业务读写（store、成员解析、审计、存储）之前。
3. **占位 ID**：空值、空白字符串、undefined、TODO、模板字样（如 your-env-id、xxx）一律视为占位，均须拒绝（V002）。
4. **全局 SDK 旁路**：在测试内扫描源码中的 `wx.cloud.` 与 `cloud.init`，只允许出现在封装层（V004、T008）。
5. **秘密混入**：采用文件名黑名单（project.private.config.json、.env*）加内容关键字扫描（V008）。
6. **批准记录离线模拟**：使用带审批人、时间和范围的结构化记录；命令行"已批准=true"一律拒绝（V011）。
7. **V017**：放在 tests/environment/test-data.test.js；测试数据只允许以 `test_` 开头的 openid 和示例域名。
8. **运行通道**：Nywa 11-03 决定（ADR-009）：Production 接受 develop、trial、release 三种版本。不做审核演示模式；V003 只测离线部分（不适用，见 README）。原要求：按 ADR-009，Production 默认拒绝开发版和体验版，不做审核演示模式；V003 只测离线部分，标"待 TV-07"（已由上述决定取代）。
9. **环境握手**：只按规格（contracts/environment.md §2）列出的 5 个字段断言：profile、actualEnvId、buildTargetEnvId、sourceVersion、resourceInventoryHash，多出字段一律拒绝；如需新增字段，须先在项目频道提出。
10. **文件归属**：TV-05 关闭前（不适用，见 README）只断言"拒绝"（V015）。
11. **V024**："兼容版本"未定义前标"未验证"，不判通过。
12. **V020 分两步**：先按当前代码实际行为做回归基线；CR-004 收紧（4482ec4，CR004-FR-009～011）实现后，再按 FR-009～011 验收。task.scope 中"首次完整发布向全部影像干事发送通知"（直接分派任务通知 3 名干事）的测试由开发按 AC14 修改。

## G0 离线验收执行记录（测试 bot，2026-11-03）

本节为追加记录，不改上文任何行；上文验收矩阵"未执行"状态只对 T/R/P 部分继续有效。本节只记录离线（O）部分的实际执行结果；未运行或未通过的项不写为通过。未进行任何云端操作。

### 基线与执行

- 验收基线：`290e0e1`（feat(env): 006 Phase 4 虚拟测试数据工具 (T017-T020)），对应开发提交 ca625f4、46234a0、88d9afe、c4c8e49、290e0e1。
- 运行前：HEAD=290e0e1；`git status --short` 只有两处 wxss 行尾改动（activities.wxss、tasks.wxss，非本轮）。
- 第 1 次（仓库工作区，15:29:34～15:30:37 北京时间，Node v24.16.0）：`npm test` 43/43 套件、520/520 通过；`npm run lint` 无输出、退出码 0；`npm run format:check` 全部符合。工作区第一处新改动的时间为 15:31:54，晚于本次运行结束，因此本次运行对应干净的 290e0e1。
- 第 2 次（复核，15:35 北京时间）：用 `git archive 290e0e1` 导出到临时目录，复用仓库的 node_modules，`sync-shared` 后运行 jest/eslint/prettier。结果 43/43 套件、520/520 通过，0 失败、0 跳过；lint 退出码 0；format 退出码 0。
- 分目录计数（第 2 次）：unit 5 个文件/51 项，contract 26/182，integration 4/34，以上合计 35/267；environment 8/253（test-data 65、startup 44、deploy 40、policy 33、build 28、runtime 18、schema-plan 15、probe 10）。
- 运行后（约 15:45 北京时间复查）：HEAD 已前进到 061f4f6。开发者在测试运行后提交了 ebe2480（docs，PM 11-03 决定）和 061f4f6（fix，批准时效、批次格式、探针收紧、Production 三通道）。工作区另有他人未提交的 007/CR-004 改动（cloudfunctions/task/logic.js、tests/contract/task.scope.test.js、specs/007-publish-notify-time-picker/tasks.md）和 wxss 行尾改动。本轮验收仍以 290e0e1 为准，ebe2480 和 061f4f6 未验收，待补验。
- 原 267 项回归：`git diff 4482ec4 290e0e1 -- tests/contract tests/unit tests/integration tests/helpers/fake-store.js tests/helpers/role-workflow.js` 为空，计数仍为 267 且全部通过。jest.config.js 只新增 setupFiles（离线适配器）和 environment 目录的 testMatch。

### 离线用例结论（只针对 O 部分）

| 用例 | 结论 | 依据（测试） |
| --- | --- | --- |
| V001 | 通过 | startup.test.js V001：wx.cloud.init/callFunction/uploadFile 计数为 0；未注入适配器时拒绝 |
| V002 | 通过 | policy.test.js 和 startup.test.js 的占位表：空、空白、undefined、TODO、your-env-id、xxx、尖括号；runtime.test.js 覆盖服务端构建目标 |
| V004 | 通过 | startup.test.js V004：页面参数、缓存、调用方 env 不改变目标；上下文冻结；源码旁路扫描 |
| V006 | 通过 | runtime.test.js：ENV 缺失、空、local、unknown 时业务读写为 0；每次请求重读 ENV |
| V008 | 通过 | build.test.js：13 个函数、清单哈希、篡改拒绝、私人配置与秘密内容扫描 |
| V009 | 通过 | deploy.test.js V009、policy.test.js：适配器和客户端构造为 0 |
| V011 | 通过（24h 限制见下） | deploy.test.js V011：结构化批准、"已批准=true" 拒绝、一次性、哈希变化须重新批准 |
| V017 | 部分 | test-data.test.js V017 通过；数据包含 wechatBindings 绑定，与 PM 11-03 第 6 项"test_ 虚拟绑定只用于离线"不符（缺陷 G0-D1） |
| V018 | 通过 | test-data.test.js V018：SDK 加载、子进程和适配器计数为 0 |
| V003 | 部分（离线） | startup.test.js V003 通道矩阵；Production 改为接受开发版、体验版、正式版，待开发修改后补验；TV-07 未关闭（不适用，见 README） |
| V005 | 通过（离线） | runtime.test.js：ENV 不符时 database/collection/uploadFile/callFunction/action 均为 0；Test 实测待 T022（不适用，见 README） |
| V007 | 部分（离线） | probe.test.js/startup.test.js：5 个字段，失败时不调用 auth.login/profile；探针多余输入的拒绝待补验 |
| V012 | 部分（离线） | deploy.test.js V012：失败或结果未知时停止并记录；触发器、运行配置、秘密变量保留差异没有离线用例 |
| V013 | 通过（离线） | schema-plan.test.js：相同定义 skip，冲突和删除 block，Production 不自动应用 |
| V015 | 部分（离线） | 只有样片和文件清理在 TV-05（不适用，见 README）前 blocked，数据包拒绝 cloud://；存储校验（T024）未实现 |
| V019 | 通过（离线） | test-data.test.js T019/T020 内存适配器：重试、部分失败、三重匹配清理；Test 实测待 T026（不适用，见 README） |
| V020 | 第一步通过 | 001～005 和 CR-004 的 267 项未改动且通过；CR004-FR-009～011 尚未实现，未验证 |
| V024 | 未验证 | "兼容版本"未定义（口径第 11 条） |
| V010 | 部分（离线） | 本地身份范围声明拒绝（policy/deploy）；平台 IAM 待 TV-03（不适用，见 README） |
| V021 | 部分（离线） | 工具拒绝 Production 目标；证据链待 T027（不适用，见 README） |
| V022 | 未覆盖 | T028～T030 不在 G0 |
| V023 | 未覆盖 | T029、T031 不在 G0 |
| V026 | 未验证 | 待 TV-07（不适用，见 README）和 Production 通道新口径 |
| V028 | 部分 | 产物和登记有秘密扫描；D/L/V 证据分级属于流程审查，未执行 |

### 待开发按 PM 11-03 新口径修改后补验（不记为缺陷）

- 第 3 项：批准为一次性，须在过去 24 小时内，并绑定目标环境和 commit。290e0e1 没有 24h 限制，scope 也不含 commit（deploy-guard.js validateApproval）。
- 第 5 项：探针 config.environmentInfo 须拒绝多余输入。290e0e1 忽略多余输入（serve.js 探针分支；probe.test.js"附带 env/target 参数被忽略"）。
- Production 运行通道改为接受开发版、体验版、正式版（PM 11-03 补充决定）。290e0e1 默认拒绝开发版和体验版（miniprogram/utils/config.js CHANNELS；environment-policy.js DEFAULT_CHANNELS 和登记 allowedChannels 校验）。
- 第 4 项 runId 格式 YYYYMMDD-HHmmss-xxxx：290e0e1 为自由格式（manage-test-data.js RUN_ID_RE）。工作区已在修改，提交后补验（同时记为缺陷 G0-D2，由 PM 确认是否撤销）。

### 已保留的保护（已确认）

- 服务端：13 个 index.js 都是 `makeMain(actions, name)`。顺序为构建目标 → 请求内 ENV → 探针 → openid、store、业务和审计。源码树没有 build-target.json，13 个入口实测全部失败关闭，SDK init 和 database 调用为 0。
- build-target.json 由 `node scripts/build-environment.js --profile <test|production> --release-id <id> --source-version <ver> --registry <登记文件>` 离线生成，写入 build/<profile>/<releaseId>/ 下 13 个函数的 shared/，并替换产物内的 miniprogram/utils/build-target.js。
- Production 目标可以离线生成：deploy.test.js 的 beforeAll 用合成登记在临时目录构建了 Production 产物并通过 verifyArtifact。前提是登记里 Production 条目为 verified，且 allowedChannels 等于当前默认值。本轮没有在仓库上执行该脚本，仓库内也没有 config/environments.local.json 和 build/ 目录。

缺陷清单见测试 bot 的 006-g0-defects.md（G0-D1～D7）。
## 离线补验汇总（a8b3103 → 0abef82，QA，2026-11-03 Asia/Shanghai）

本节是追加记录，不改上文。记录 a8b3103 到 0abef82 八轮离线补验的结果。每轮都用 `git archive` 导出干净副本执行，不动工作区；没有任何云端操作，没读凭据、private 配置或真实登记文件。真机部分不在本节，按 [launch-checklist.md](launch-checklist.md) 进行。

### 各轮基线

| 轮次 | HEAD | 套件 / 用例 | lint / format | 用例名对比 |
| --- | --- | --- | --- | --- |
| 1 | a8b3103 | 46 / 612 通过 | 0 / 0 | 290e0e1 的 520 个：510 个原样保留；10 个按 PM 口径改名或改期望（通道表、AC14 等），没有放宽 |
| 2 | 6a5d64d | 52 / 654 通过 | 0 / 0 | 删 2 个（按 F3/F4 决定替换），增 44 个；store.test 连跑 20 次，20/20 通过 |
| 3 | c2cfb9e | 52 / 668 通过 | 0 / 0 | 删 1 个（F12 改需求后有替代用例），增 15 个；cancelled-visibility 断言跟着实现更新 |
| 4 | 75507c9 | 54 / 686 通过 | 0 / 0 | 删 0 个，增 18 个（env-footer）；closed 徽标断言变严 |
| 5 | 8d65b46 | 54 / 688 通过 | 0 / 0 | 删 0 个，改名 1 个（页脚文案改为「正式环境」），增 2 个 |
| 6 | 6d4ab8b | 54 / 688 通过（box 和用户电脑各跑一遍） | 0 / 0 | 与 8d65b46 完全相同；三个提交只改 specs/006 的 10 个 .md |
| 7 | 8260bf8 | 54 / 688 通过（box 和用户电脑各跑一遍） | 0 / 0 | 与 6d4ab8b 完全相同；只改 specs/006 的 5 个 .md |
| 8 | 0abef82（1a37608 + 0abef82） | 54 / 688 通过（box 和用户电脑各跑一遍） | 0 / 0 | 与 8260bf8 完全相同；两个提交只改 specs/006 的 8 个 .md |

### 功能与规则（离线）

| 项 | 结果 | 依据 |
| --- | --- | --- |
| 批准：一次性、24 小时内有效、绑定环境和 commit | 通过 | deploy-guard.js；deploy.test.js、test-data.test.js |
| 探针拒绝多余输入；握手只有 5 个字段 | 通过 | serve.js envGuard；probe.test.js；env-footer 没有新增握手字段 |
| Production 接受开发版、体验版、正式版；''、preview 拒绝 | 通过 | config.js CHANNELS；startup.test.js、policy 测试 |
| 只登记 Production；build-target.json 缺失时失败关闭；各层拒绝 undefined/null/local | 通过 | production-only.test.js 等 |
| build:prod：自动生成 project.config.json，AppID 不一致就拒绝，不读、也不带上 private 配置 | 通过 | build-prod-project-config.test；QA 用假 root 加金丝雀做检查，各轮结果一致 |
| R1 credentialReference=devtools-login | 通过（6a5d64d） | 中文、混合、带空格的写法仍然拒绝 |
| R2 setDoc 保留 createdAt | 通过（6a5d64d） | store.test.js，包括事务内 |
| F1 停用：只在本人行、最后一位在岗管理员行隐藏 | 通过（c2cfb9e） | member.disable.test、admin 页面测试 |
| F3 ENV_NETWORK_ERROR 可以重试 | 通过（6a5d64d） | handshake-retry.test、startup.test |
| F4 发布失败后重试复用同一份草稿；确认框标「（草稿）」；改了表单会先提示，旧草稿不随本次发布 | 通过（c2cfb9e）；已知限制 R8 已登记在 007 spec.md | save-and-publish.test、publish-confirm.test |
| F5 提交时按钮置灰并转圈 | 通过（6a5d64d） | submit-guards.test |
| F7 活动结束或取消后，未认领的开放任务隐藏；参与过的人（包括已退出的）仍能看到，卡片标「活动已关闭」或「活动已取消」 | 通过（75507c9） | task.cancelled-visibility.test；activityStatus 每次读取时推导，Production 不需要回填 |
| F12 成员按 owner → 管理员 → 行政 → 负责人 → 干事排，同一角色先加入的在前；活动和任务按最新在前 | 通过（c2cfb9e） | list-order.test |
| 环境页脚：底部栏 5 个页面都显示「正式环境 · <环境 ID>」，取自构建目标；离线显示「离线」，未配置显示「未配置」；正在确认身份或无法进入页面时不显示；不调用云端 | 通过（8d65b46） | env-footer.test、env-footer-pages.test；产物里有这个组件 |
| CR004-FR-009～011（007 CV01～CV15 的离线部分） | 通过 | task.scope.test、supplement.test、save-and-publish.test；CV01/CV05 已在 6a5d64d 上通过 |
| 001～005 主链路（FakeStore） | 通过（6 轮） | flow 复现脚本；cr004、env006 复现结果和 6a5d64d 一致；6d4ab8b 复跑结果不变 |

### 文档

| 项 | 结果 |
| --- | --- |
| 006 中 Test、TV、G1–G5 门禁标「（不适用，见 README）」（R3/R5/R6/R7） | 通过（5afef84；R7 的 spec.md:74/:79 在 6d4ab8b 修好）；data-model.md:25 allowedChannels 与代码一致（release/trial/develop） |
| NC-01 标「已简化（Nywa 11-03）」 | 通过（6d4ab8b）：33 条冲突句中 31 条已改写并保留「原要求…（已由上述决定取代）」；spec.md:133 已关闭；requirements 16/16 与勾选一致；T028 已勾；V022/V023 已简化，T029/T031 不适用 |
| verification.md:149/150 | V022/V023 在 Nywa 11-03 简化后已改为「已简化」（:42/:43），G0 执行记录保留原样 |
| 发布范围（QA-R8） | AC20、ADR-008、plan:155、V027 已写明「Nywa 11-03 决定：本次直接发布 main 全部已验收提交（含 003–005、CR-004、006）」，README:65 已改为现状（8260bf8）；README:50、T036、ENV-017、data-model:39（PM 批准：原句保留，句末补决定）、contracts:35（1a37608），quickstart:23/:35（0abef82）全部改好 |
| 运行通道（QA-R9） | V003、V026、verification:105、plan:63 已改为「Nywa 11-03 决定（ADR-009）：Production 接受 develop、trial、release 三种版本」，与 config.js CHANNELS 和 environment-policy DEFAULT_CHANNELS 一致（0abef82） |
| 已知、上线后处理 | AC12/SC-002/plan:128 安全条款保留；恢复空间 R（verification:9/31/84/68–71）以及零散旧句并入 Notion「006 文档收尾（上线后）」 |
| 007 状态更新（R4）、CV13、AppID 确认 | 通过（c2cfb9e） |
| release.md 引用入库清单；核对环境改为看页脚 | 通过（75507c9、8d65b46） |
| 入库清单 launch-checklist.md | 通过（1043c48），与测试定稿逐字一致 |

### 缺陷状态

| 编号 | 级别 | 状态 |
| --- | --- | --- |
| R1 credentialReference | 中 | 已关闭（6a5d64d） |
| R2 setDoc createdAt | 低 | 已关闭（6a5d64d） |
| R3 007 依赖 Test | 低 | 已关闭（6a5d64d） |
| R4 007 状态过时 | 低 | 已关闭（c2cfb9e） |
| R5 006 标注没有覆盖全部 | 低 | 已关闭（75507c9） |
| R6 R5 漏标 | 低 | 已关闭（5afef84） |
| R7 spec.md:74/:79 没标注 | 低 | 已关闭（6d4ab8b） |
| QA-R8 AC20/ADR-008/plan:155/V027「不夹带 main 未上线功能」与 release.md「main 含全部要上线提交」矛盾 | 中（文档） | 已关闭（8260bf8 + 1a37608 + 0abef82） |
| QA-R9 verification:23/46/105、plan:63 仍写「Production 拒绝 develop/trial」 | 低（文档） | 已关闭（0abef82） |

### 收尾措辞（不算缺陷，归入「006 文档收尾（上线后）」）

- plan:144、:145，tasks:20 T007、:70、:75 T037，verification:11、:138、:158，decisions:64–67，contracts:35（同一格里重复写了两遍）。
- PM 已定的三类已知项：AC12、SC-002、plan:128 安全条款；恢复空间 R；零散项。

### 结论

R1–R9 全部关闭（QA-R8、QA-R9 在 0abef82 关闭）。8 轮离线测试结果一致（最终 54 套件 / 688 用例，lint 0，format 0），文档扫描没有会让人以为上线被挡的句子。**离线范围通过，可以上线准备。** 上线按 release.md 逐步经 PM/Nywa 批准执行，真机部分按 launch-checklist.md 进行。
