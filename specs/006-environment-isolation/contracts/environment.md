# 006 工程接口契约（拟定，未实现）

> 说明：本文中按 Test 环境、TV 系列和 G1–G5 门禁写的内容均不适用，见 README（Nywa 11-03 决定）。

日期：2026-11-03。以下config.environmentInfo、操作名、字段和ENV_错误是**项目自定义契约**，不是现有业务接口或平台内置API。只有research中带官方链接的能力可以作为平台依据；本稿不发明平台变量或SDK签名。

## 1. 环境核验

- 平台事实：每次云函数请求内使用getWXContext().ENV，按S03语义取得实际环境；SDK资源初始化用DYNAMIC_CURRENT_ENV。
- 构建期望来自受控产物，不从event.env、客户端角色、请求openid或普通缓存取信。
- 比较失败发生在业务store、身份解析、日志审计写入和存储调用之前；可返回无敏感值的环境错误。
- 实际ENV缺失/local/未知时拒绝真实业务；离线FakeStore用直接注入测试适配器，不伪装成真实云函数。

## 2. config.environmentInfo（项目新action）

**目的**：客户端启动先确认环境，而非调用可能写绑定码/审计的auth接口。
**输入**：无业务输入，不允许传目标切换参数；除路由字段 action（及调用链附带的 userInfo、tcbContext）外的任何多余输入一律拒绝（fail closed，PM 于 11-03 决定，见 §6；2026-11-22 兼容修复补充）。userInfo、tcbContext 在探针中只忽略，不解析、不回显、不作为实际环境、身份或构建目标依据；实际环境仍只取请求内 getWXContext().ENV。
**前置**：服务端环境保护已通过；仅该白名单action可跳过业务成员解析。
**成功**：沿用现有ok/data响应形态，data只含profile、actualEnvId、buildTargetEnvId、sourceVersion、resourceInventoryHash等非敏感元数据。
**失败**：稳定项目错误码，不输出完整SDK上下文、openid、密钥或敏感变量。
**副作用**：业务数据库/存储/审计读写为零；不为探针创建集合，不隐式初始化管理员。其他config action仍受原身份授权。
**客户端**：实际环境、目标、构建用途或版本契约不符即停在错误页，不能随后登录或自动切另一个环境。

ENV_CONFIG_INVALID、ENV_TARGET_MISMATCH、ENV_NOT_VERIFIED、ENV_APPROVAL_REQUIRED、ENV_SCHEMA_CONFLICT等为候选项目错误，不冒充微信原生错误码；落地时保持现有统一响应规范。（PM 于 11-03 决定：以上 5 个名称即为正式错误码，见 §6。）

## 3. 本地工程工具逻辑操作

实际脚本及CLI参数须TV-02（不适用，见 README）核实后实现；此处描述语义，不提供可执行云操作命令。

| 项目操作 | 必填输入 | 默认/拒绝 | 输出和副作用 |
| --- | --- | --- | --- |
| build | profile、源版本、已核实登记、资源清单 | 无默认云目标；错误/占位登记拒绝 | 仅指定本地build目录固定产物、清单与哈希 |
| plan-deploy | profile、明确目标、产物及当前脱敏配置证据 | 不能推测默认环境；需要云只读查询时先单独授权 | 差异计划，不部署 |
| deploy-test（不适用，见 README） | verified Test、产物、获准操作范围、受限身份 | 不接受Production或未知目标 | 仅获准Test操作，逐项记录 |
| deploy-production | verified Production、实际线上基线、固定产物、planHash、本次人工批准、完整ID确认 | 缺任何项/复用批准/哈希变化拒绝 | 本次发布 main 全部已验收提交（含 003–005、CR-004、006），不迁移清理重建生产数据。Nywa 11-03 决定：本次直接发布 main 全部已验收提交（含 003–005、CR-004、006），具体功能清单列入上线方案由 Nywa 一并审批。原要求：仅本次治理发布，不迁移清理重建生产数据（已由上述决定取代） |
| plan-schema | verified目标、资源清单、获准读取的现状 | 同定义跳过；模糊或有删除/替换风险停止 | 差异计划；不创建索引 |
| apply-test-schema（不适用，见 README） | verified Test、获批差异、TV-04证据 | 禁止将同名创建当幂等；禁止Production | 仅获批Test结构/规则，部分失败停止 |
| seed-test（不适用，见 README） | verified Test、runId、虚拟数据清单 | 默认预览，禁止全库覆盖和生产资料 | 批次清单及准确对象ID，失败可追踪 |
| preview-clean-test（不适用，见 README） | verified Test、已建对象和文件清单 | 不使用姓名或模糊前缀 | 只输出准确候选 |
| clean-test（不适用，见 README） | verified Test、匹配的批次标记/清单、明确执行批准 | 不匹配、包含审计/常驻账号或未知对象拒绝 | 只处理本批Test对象，保留审计与清理记录 |

所有模式拒绝在真实SDK/部署子进程创建前检查目标。生产确认不能由--yes或普通JSON字段代替受控人工批准；测试身份和执行角色仍需平台权限约束。

## 4. 审批和发布

批准引用必须来自受控流程，绑定targetEnvId＋artifactHash＋planHash＋operationScope。执行前受控消费，只能一次；状态不可因失败自动恢复为approved。单发布执行端默认限制见decisions ADR-008。

逐项状态必须包含函数/资源、实际目标、源版本、计划哈希和success/failed/skipped。未知结果标unknown并停止依赖操作，不直接重试可能已成功的动作。重新计划/重新批准后才能继续。

CLI环境变量及触发器保留无法确定时失败；不读取/输出敏感变量值来“同步配置”，不把空变量清单推到云端。

## 5. 文件、权限和恢复

同环境资源校验、原业务角色授权、受控上传/读取三者均必要。TV-05（不适用，见 README）关闭后才确定平台访问调用；不把本项目的授权意图当作平台现成上传API。

备份读取和恢复操作不是普通deploy/seed/cleanup的一部分，没有Production restore操作。真实恢复目的地不得是Production或日常Test（不适用，见 README）；工具链TV-06（不适用，见 README）未证实即返回blocked。

## 6. PM 于 11-03 决定

1. 错误码：上述 5 个 ENV_* 名称即正式错误码，只增不改名。
2. 批准：Test 与 Production 同一套结构化批准，一次性；approvedAt 须带时区且在执行前 24 小时内；须绑定 targetEnvId 和 commit（= 产物 sourceVersion），任一不符拒绝。
3. 测试批次：标记字段 `testRunId`；runId 格式 `YYYYMMDD-HHmmss-xxxx`（xxxx 为 4 位小写字母数字）；对象 ID 为 `runId-key`。
4. 探针：`config.environmentInfo` 只接受 action（及平台注入的 userInfo），多余输入拒绝。
5. 新增 `ENV_NETWORK_ERROR`（F3，按只增不改规则）：小程序握手调用本身失败（超时/传输失败）时返回，可重试、不记为校验失败；握手返回不一致仍为 `ENV_TARGET_MISMATCH` 并在本进程内永久拒绝。

## 7. 2026-11-22 导入运行兼容修复

用户要求修复开发者工具导入后运行失败。现场显式调用 config.environmentInfo，仅传 action，云端返回 `ENV_CONFIG_INVALID`，错误消息为 `unexpected probe input:action,tcbContext,userInfo`。据此将 §6 第 4 项的上下文字段兼容范围补充为 userInfo、tcbContext；两者均不受信任，只容许出现而完全忽略。其余多余字段继续拒绝，错误实际环境仍在探针路由前拒绝，返回仍严格为五项元数据，业务读写为零。该证据只说明本次调用链出现此字段，不推断所有 SDK/通道都保证注入，也不证明云端源版本与本地一致。
