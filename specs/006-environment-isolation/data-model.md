# 006 工程元数据模型（拟定）

> 说明：本文中按 Test 环境、TV 系列和 G1–G5 门禁写的内容均不适用，见 README（Nywa 11-03 决定）。

日期：2026-11-03；仅描述未来工程记录，不创建配置文件、业务集合或云资源。字段是项目自定义，不是平台内置变量。所有记录禁止包含密钥、AppSecret、访问令牌或敏感环境变量值。

## G0 固定契约（T003，2026-11-03）

以下规则已由离线实现固定（`scripts/environment-policy.js`、`build-environment.js`、`deploy-guard.js`、`manage-test-data.js`），并有 `tests/environment/*.test.js` 覆盖；字段仍是项目自定义，候选错误码命名待用户确认，测试不依赖具体错误码字符串。

- 环境登记：`config/environments.local.json`（Git 忽略）按下节结构；空值、空白、首尾空白、undefined/null、模板字样（`<...>`、your-env-id、xxx、TODO、TBD、placeholder、example、touristappid 等）一律视为占位并拒绝；Test 与 Production 的 cloudEnvId 必须不同、存储资源不得重叠；出现疑似秘密字段名即拒绝；云操作只接受 `verified` 登记。
- 产物：ReleaseManifest 按下节字段生成，`files` 为相对路径＋SHA-256；`manifestHash` 排除自身哈希字段，`artifactHash` 只对文件清单计算；构建输出目录已存在即拒绝（不可变）。
- 审批：ApprovalRecord 为结构化 JSON（approvalId、humanApprover、approvedAt、targetEnvId、artifactHash、planHash、operationScope、status），必须来自受控审批目录；命令行“已批准=true”/`--yes`/`--force` 之类一律拒绝；以独占创建消费标记的方式只用一次，失败不恢复为 approved。
- 资源：ResourceInventory 见 `infrastructure/cloud-resources.json`；差异 same→skip、new→plan、changed/ambiguous/conflict/删除候选/新唯一索引→block。
- 测试批次：TestRunManifest 必须带 runId、精确 Test 目标与 fixtureHash；对象以 collection＋id＋批次标记双重匹配；虚拟 openid 必须以 `test_` 开头、外链只允许示例域名。

## EnvironmentRegistry

- schemaVersion：必填正整数，初版1。
- profiles：development/test/production三个明确条目，不接受动态新增任意目标。
- development：cloudEnvId必须为空，不加载真实SDK/凭据；联调另用Test构建。
- test/production：cloudEnvId必须是非空字符串且无首尾空白，禁止模板占位值，两个ID必须不同；不编造平台ID正则，以实际归属登记和精确匹配验证。
- appId、region、storageResourceIds、ownershipEvidence：Test/Production必填已核实值/证据引用；不靠名称含test推定资源归属。
- verificationState：pending/verified/blocked；pending或blocked不能作为云端执行授权。
- allowedChannels：Test默认develop/trial（Test 不适用，见 README）；Production 接受 release、trial、develop（Nywa 11-03 决定 Production 接受正式版、体验版、开发版（见 decisions.md ADR-009 更新）；release.md 第 1 步）；其他拒绝。原要求：Test默认develop/trial；Production默认release；其他拒绝，TV-07例外必须单独更新设计并批准（已由上述决定取代）。
- credentialReference：只能是受控凭据位置的引用名，不存值；普通前端产物不包含此字段。

本地实际登记文件未来加入忽略规则。环境ID和AppID不是密钥，但任何映射本身都不能证明权限。

## ReleaseManifest

- releaseId、sourceCommit、buildProfile、targetEnvId、appId、region：必填，来自固定构建输入。
- functionNames：恰为既有13函数，不含_shared。
- files：受控产物相对路径及SHA-256；禁止越界路径、链接到工作区之外、私人配置或秘密。
- dependencies、runtime、resourceInventoryHash、configHash：版本及非敏感元数据；运行时/SDK必须是Test验证值。
- manifestHash：对规范化清单（排除自身hash字段）计算；artifactHash：对最终固定包计算，避免自引用。
- state：planned→built→verified；任何源文件、依赖、目标或配置改变都生成新候选并使原批准失效。

Test与Production的目标化产物不同，可以来自同一候选来源，但Production来源必须与实际线上基线兼容；不能从main推定生产已具备这些功能。Nywa 11-03 决定：本次将 main 全部已验收提交（含 003–005、CR-004、006）发布至 Production，具体功能清单列入上线方案由 Nywa 一并审批。

## ApprovalRecord / DeploymentRecord

- approvalId、humanApprover、approvedAt、targetEnvId、artifactHash、planHash、operationScope：必填。
- status：approved/consumed/revoked；只可在受控发布流程登记，不接受命令行“已批准=true”作为依据。
- 发起实际云操作前以受控互斥机制消费批准；无法证明一致消费时停止。多执行端未建立一致性机制前仅允许指定单一受控发布端。
- 一次批准绑定一次执行；部分失败后需重新批准剩余差异，不能无限重试或自动跨环境。
- 生产还须完整环境ID人工确认；该输入是防误操作，不是IAM替代。
- deployment记录每函数/规则操作的started/succeeded/failed/skipped、实际目标、产物版本和无秘密错误。
- 不记录运行变量值或完整SDK上下文，不用审批记录回写业务数据库。

## ResourceInventory

- 非敏感的函数、候选20集合、索引、数据库read/write规则和独立存储规则。
- 索引：名称、按顺序排列字段、方向、唯一性等平台实证支持属性；缺失语义不自动默认。
- 索引差异状态：same→skip；new→plan；changed/ambiguous/conflict→block；删除不在默认apply范围。
- 规则：类型、定义、版本、期望哈希及生效核验证据。
- 不包括生产数据快照和秘密变量值；生产实际结构未核实前不执行清单。

## TestRunManifest

- runId、targetEnvId、fixtureHash、createdBy、createdAt、state：必填，目标必须精确匹配verified Test。
- objects：准确collection/id和测试批次标记；files：准确资源归属、文件标识和路径；不接受仅姓名/前缀筛选。
- 虚拟业务资料不含真实个人、生产openid/绑定/邀请/外链。真实测试者由Test正常准入建立的身份不作为生产复制资料。
- 初始化状态：planned→running→completed/partial；重试按清单验证，不全库覆盖。
- 清理状态：previewed→approved→running→completed/partial；标记或清单不匹配停止。
- 常驻Test管理身份、其他批次及审计不在清理范围；删除工程文件/整个Test环境不属于日常cleanup。

## BackupManifest / RecoveryEvidence

- sourceEnv、sourceRelease、approvedReadScope、snapshotTime/consistencyLimit、collection/object清单与完整性、索引规则版本、encryptedLocationReference。
- policyReference：NC-01 已简化（Nywa 11-03）：上线前导出一次数据库，不另定 RPO/RTO；policyReady 不再以保留期、RPO/RTO 为条件。原要求：NC-01（已简化（Nywa 11-03））批准值；没有保留期、RPO/RTO不能标policyReady（已由上述决定取代）。
- recoveryTarget：专用受限空间及授权，不得为Production或日常Test。
- 文件引用映射仅作用于恢复副本；原生产编号/对象不改写，也不让副本访问生产桶。
- state：planned/captured/integrityChecked/recovered/validated/blocked；captured不等于validated。
- 真实恢复失败或能力未知时记录blocked；不能用平台“回档完成”或合成资料演练替代真实恢复验收。
