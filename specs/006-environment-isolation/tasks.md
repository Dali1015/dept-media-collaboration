# Tasks: 006 三环境隔离

日期：2026-11-03；输入：spec、plan、research、data-model、contracts/environment。
**全部为后续实施任务，未执行。用户批准006文档不自动批准代码或云端操作。**
每项实施须满足plan门禁。安全测试先写并证明失败，随后实现；测试断言基于verification。路径相对项目根目录，仅是未来目标。

## Phase 1 — 审核与基础

- [x] T001 在 specs/006-environment-isolation/README.md 记录本轮后用户对离线实现的明确批准、范围和禁止项，满足G0
- [x] T002 在 specs/006-environment-isolation/research.md 补充获准读取的本机SDK/基础库/CLI版本与帮助证据，不读凭据、不连接云；区分TV-01/02离线部分
- [x] T003 在 specs/006-environment-isolation/data-model.md 固定环境登记、产物、审批、资源与测试批次契约；空ID/占位ID拒绝，Test与Production ID必须不同
- [x] T004 在 tests/environment/policy.test.js 建立失败关闭和零云调用测试，以及禁止Production写入测试的模拟适配器（ENV-001/004/007/012）
- [x] T005 在 scripts/environment-policy.js 实现共享校验，并在 config/environments.example.json 仅放占位模板；实际config/environments.local.json忽略且不含秘密

基础验收：所有拒绝路径在构造真实SDK/管理客户端前结束，取得G1前不做云操作。（不适用，见 README）

## Phase 2 — US1 本地开发与安全启动（P1）

- [x] T006 [US1] 在 tests/environment/startup.test.js 先覆盖缺失配置、错误通道、握手失败、页面参数/缓存覆写及网络为零（V001～V004）
- [x] T007 [US1] 在 miniprogram/app.js、miniprogram/utils/config.js 实现Development离线与显式Test/Production配置；生产构建非release默认拒绝，审核问题保持TV-07（不适用，见 README）
- [x] T008 [US1] 在 miniprogram/services/cloud.js、miniprogram/services/guidance.js 统一锁定环境上下文，检查单次env覆盖与全局SDK旁路（ENV-003/004/009）
- [x] T009 [US1] 在 tests/environment/runtime.test.js 与 cloudfunctions/_shared/serve.js、db.js 先测试再实现请求内实际ENV校验及local/缺失/错误环境拒绝；业务store与审计调用必须为零
- [x] T010 [US1] 在 cloudfunctions/config/logic.js、tests/environment/probe.test.js 实现项目自定义config.environmentInfo纯元数据契约；前端握手前不调用auth.login/profile

独立验收：模拟环境中开发、启动、服务端拒绝全部成立，无须创建Test即可验证。

## Phase 3 — US3 固定产物与部署保护（P1）

- [x] T011 [US3] 在 tests/environment/build.test.js 先覆盖配置/代码哈希不一致、13函数缺失、shared残留和秘密混入的拒绝
- [x] T012 [US3] 在 scripts/build-environment.js、scripts/sync-shared.js 生成独立目标产物，固定13函数、共享文件全量清单与哈希；不上传可变工作目录
- [x] T013 [US3] 在 tests/environment/deploy.test.js 先覆盖目标省略/冲突、Test身份指向Production、批准不匹配/复用、部分失败；真实云请求为零
- [x] T014 [US3] 在 scripts/deploy-environment.ps1 实现显式目标预览与拒绝，Production批准绑定准确目标/产物哈希/操作范围且仅使用一次；缺字段或发生变更立即拒绝
- [x] T015 [US3] 在 infrastructure/cloud-resources.json 和 specs/006-environment-isolation/research.md 记录tcb/SCF/COS/CLS及运行角色最小权限设计、部署变量/触发器保留要求；TV-03未关闭不启用自动部署（不适用，见 README）
- [x] T016 [US3] 在 tests/environment/schema-plan.test.js、scripts/deploy-environment.ps1 实现资源差异计划：相同索引跳过，变更/删除或唯一索引风险阻塞；清单不含秘密值，不自动--force/--yes

独立验收：通过模拟CLI/管理适配器验证部署保护，无须在Production试写。

## Phase 4 — US4 虚拟数据工具（P1）

- [x] T017 [US4] 在 tests/fixtures/environment/manifest.json 建立纯虚拟数据及安全来源样片清单，不含真实个人资料/生产绑定凭证/生产素材链接
- [x] T018 [US4] 在 tests/environment/test-data.test.js 先覆盖Production/未知环境/批次缺失/范围错配/审计误删的拒绝，SDK调用为零
- [x] T019 [US4] 在 scripts/manage-test-data.js 实现仅Test的seed计划、重试清单与失败状态，使用明确批次和准确对象ID；默认预览
- [x] T020 [US4] 在 scripts/manage-test-data.js、tests/environment/test-data.test.js 实现清理清单双重匹配，不模糊匹配、不删其他批次/常驻账号/审计；整个Test重置不在此工具范围

独立验收：离线模拟证明Test数据边界；真实执行留给US2的G2/G3。（不适用，见 README）

## Phase 5 — US2 新Test资源与联调（P1）（不适用，见 README）

- [ ] T021 [US2] 在 docs/environment-isolation.md 记录单独创建授权；由用户控制台创建Test并核实ID/AppID/地域/资源归属及受限权限，补齐research.md的TV-03证据；不更改Production（不适用，见 README）
- [ ] T022 [US2] 在 docs/environment-isolation.md 按G2获准范围仅部署受控Test环境探针，验证SDK实际ENV/local处理、两种CLI显式目标和配置保留，关闭TV-01/02；不调用业务入口（不适用，见 README）
- [ ] T023 [US2] 在 infrastructure/cloud-resources.json、cloudfunctions/config/logic.js 与 tests/environment/schema.test.js 拆分首次引导和资源升级，用获批Test临时合成集合验证索引/ACL适配和差异计划，关闭TV-04后才应用候选20集合；不重跑生产初始化（不适用，见 README）
- [ ] T024 [US2] 在 cloudfunctions/guidance/logic.js、miniprogram/services/guidance.js、tests/environment/storage.test.js 依据TV-05实证选择受控上传/读取及同环境文件校验，覆盖原角色范围，禁止公开权限兜底或回写历史快照（不适用，见 README）
- [ ] T025 [US2] 在 docs/environment-isolation.md 记录Test存储规则生效复核、独立样片和13函数全部部署结果，满足G3；任何失败停止后续发布（不适用，见 README）
- [ ] T026 [US2] 在 tests/environment/test-data.test.js 和 verification.md 记录Test批次初始化、重试与清理实测；真实测试者只走Test受控微信绑定，不复制Production身份（不适用，见 README）
- [ ] T027 [US2] 在 verification.md 记录开发版/体验版Test联调、环境标识、数据库直连拒绝、文件边界及两环境身份独立证据，不对Production做负向写探测（不适用，见 README）

独立验收：Test形成完整闭环；任何TV未关闭均不能记作环境隔离验收完成。（不适用，见 README）

## Phase 6 — US5 生产保护、恢复与发布门禁（P1）

- [x] T028 [US5] NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，已记入 research.md。原要求：在 specs/006-environment-isolation/research.md 取得NC-01（已简化（Nywa 11-03））的保留期、RPO/RTO、责任人和专用恢复空间批准，未批准不填默认值（已由上述决定取代）
- [ ] T029 [US5] 不适用：NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，恢复演练不作为上线前提；同环境代码回退按 release.md 第 8 步。原要求：在 tests/environment/recovery.test.js、docs/environment-isolation.md 先以合成数据验证备份清单、加密/校验、文件引用映射、同环境代码回退和失败处理（已由上述决定取代）
- [ ] T030 [US5] 在 docs/environment-isolation.md 经单独批准记录Production只读基线及受控备份证据，关闭TV-08的版本/归属部分；不导出秘密值，不把main推定为线上版本（不适用，见 README）
- [ ] T031 [US5] 不适用：NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，不做恢复空间演练；Nywa 11-03 决定：不建 Test 环境，上线前做一次数据导出后直接发布到现有正式环境。原要求：在 verification.md 经另行批准使用专用受限恢复空间验证真实备份恢复与NC-01（已简化（Nywa 11-03））目标，关闭TV-06；禁止Production回档或导入日常Test，能力不足即阻塞（不适用，见 README）（已由上述决定取代）
- [ ] T032 [US5] 在 decisions.md 结合微信审核流程关闭TV-07，经用户批准确定候选包通道方案，再在 tests/environment/channel.test.js 验证；不得临时放行生产（不适用，见 README）
- [ ] T033 [US5] 在 tests/environment/approval.test.js、verification.md 验证单次生产批准、产物变更失效、秘密/触发器保留及同环境兼容回退，不执行生产发布

独立验收：形成可审批生产候选与真实恢复证据，仍不等于获得G5部署授权。（不适用，见 README）

## Phase 7 — US6 测试入口切换与生产最小补丁（P2）

- [ ] T034 [US6] 在 verification.md 对照001～005规格及CR-004（specs/007，8358115发布通知）执行适用的全部离线和Test业务回归（Test 部分不适用，见 README），确认无准入/角色/任务/快照/审核/关闭/补充任务/发布通知变化
- [ ] T035 [US6] 在 docs/environment-isolation.md 获准后上传独立Test体验包并替换测试入口，登记旧包仍可连接Production的风险及处理范围，不宣称旧包已自动失效（不适用，见 README）
- [ ] T036 [US6] 在 docs/environment-isolation.md 基于T030核实的生产代码制作环境治理最小候选/回退清单，经过Test兼容验收（不适用，见 README）。Nywa 11-03 决定：本次直接发布 main 全部已验收提交（含 003–005、CR-004、006），具体功能清单列入上线方案由 Nywa 一并审批。原要求：不得捎带main未上线功能（已由上述决定取代）
- [ ] T037 [US6] 在 docs/environment-isolation.md 仅G5单次批准后执行本次Production治理发布并记录逐项结果；本任务默认禁用，不迁移/清理/重建生产数据，旧客户端准入另行评审（不适用，见 README）

独立验收：新Test入口可用，Production保持业务连续性，既有旧包风险按证据准确表述。（不适用，见 README）

## Phase 8 — 收敛与交付

- [ ] T038 在 specs/006-environment-isolation/verification.md 汇总V001～V028实际目标/版本/证据与未执行项，复核秘密未进入产物或日志
- [ ] T039 在 specs/006-environment-isolation/checklists/requirements.md 和 README.md 复核规格-方案-任务一致性；TV 系列与 Test 门禁不适用（见 README），NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO，均不再作为宣布上线完成的前提。原要求：在 specs/006-environment-isolation/checklists/requirements.md 和 README.md 复核全部TV/NC/门禁及规格-方案-任务一致性，未关闭不得宣布实现/上线完成（已由上述决定取代）
- [ ] T040 在 docs/handover.md 记录用户获准范围内的Git交付、云端真实版本和回退位置；未授权提交/推送或部署则只交付待审结果

## Dependencies & Execution Order

顺序：T001～005→T006～010→T011～016→T017～020→T021～027→T028～033→T034～037→T038～040。US3/US4离线工具先于US2真实Test执行，避免先部署后保护。

- T021创建动作需单独授权；创建后验证资源与权限，再达到G2。没有Test不借用Production。（不适用，见 README）
- T022是受控纯探针例外，不依赖业务数据，因此可先关闭SDK/CLI问题；T023临时合成能力探测不等于获准批量改结构。
- T025依赖TV-01～05相应关闭；T027业务验收依赖T026的Test初始化。（不适用，见 README）
- T030/031需要独立生产只读/备份及恢复空间批准，不是G0/G2附带授权。（不适用，见 README）
- T036需G4全部成立；T037需新的G5批准，不由任务顺序自动触发。（不适用，见 README）
- 任何失败停止依赖任务，保留现场，不用生产试验来补证据。

## Parallel Opportunities & Strategy

以离线保护为最小交付，不创建云环境也能提供价值。US1启动测试与US3部署模拟测试在共享策略契约固定后可分别验证；US4虚拟数据内容与US5恢复清单文档可独立审查。当前不创建子代理；并行说明不授予云操作权限。

共40项，全部未勾选：基础5；US1五项；US3六项；US4四项；US2七项；US5六项；US6四项；收敛3项。任务完成须真实证据，不因文档存在而勾选。
