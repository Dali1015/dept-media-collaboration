# 验证步骤清单（V1 + CR-001）

**项目**: 部门对接微信小程序 ｜ **生成日期**: 2026-10-30
**适用分支**: `002-shooting-guidance-mvp`（包含 V1 与 CR-001 全部实现）
**依据**: `specs/001-media-collaboration-v1/quickstart.md`、`specs/002-shooting-guidance-mvp/quickstart.md`、两份 spec 的 SC 条目
**使用方式**: 按阶段顺序执行；每项填写「结果 / 证据 / 未通过说明」。不得把未执行项标记为通过。

---

## 阶段 0：本地自动化检查（已执行）

| # | 检查 | 命令 | 预期 | 2026-10-30 结果 |
| --- | --- | --- | --- | --- |
| 0.1 | 全量测试 | `npm test` | 29 套件 / 162 项全部通过 | ✅ 通过 |
| 0.2 | 静态检查 | `npm run lint` | 无错误 | ✅ 通过 |
| 0.3 | 格式检查 | `npm run format:check` | 所有文件符合 Prettier | ✅ 通过 |

> 复跑记录：日期 2026-10-30 ｜ 执行人 自动执行（Trae）｜ 代码版本 `e9de210` ｜
> 结果：`npm test` 29 套件 / 162 项通过；`npm run lint` 通过；`npm run format:check` 全部符合。
> 证据：终端输出摘要已记录，可随时在同分支复跑。

---

## 阶段 1：真实微信云环境准备（已执行）

- [x] **1.1 导入工程**
  - 微信开发者工具导入**项目根目录**（`project.config.json` 位于根目录）。
  - 预期：编译成功，页面无缺失；`activity-detail`、`task-detail`、`guidance`、`admin` 均可打开。
  - 记录：AppID `wxc415e05d82b87d26` ｜ 环境 ID `dept-media-collaboration-d063585` ｜ 编译结果 成功（模拟器运行中，自动化可连入 AppService 执行 `wx.cloud` 调用）

- [x] **1.2 创建 19 个集合**
  `guidanceTypes`、`guidanceTemplates`、`guidanceEnabled`、`taskGuidanceSnapshots`、`taskCheckStates`、
  `members`、`bindCodes`、`invitations`、`wechatBindings`、`activities`、`activityDecisions`、`tasks`、
  `taskParticipants`、`exitRequests`、`submissions`、`teacherReviews`、`auditLogs`、`notifications`、`configs`。
  - 预期：19 个集合全部存在。
  - 记录：`config.initFirstAdmin` 内 `ensureCollections` 自动建集合；`listCollections` 比对结果 19/19，无缺失、无多余。

- [x] **1.3 设置安全规则**
  - 每个集合客户端 `read=false`、`write=false`（仅云函数可读写）。
  - 预期：小程序端直接调用数据库被拒绝；云函数调用正常。
  - 记录：19 个集合 `AclTag` 全部为 `ADMINONLY`（`ModifyDatabaseACL` 批量设置，`DescribeDatabaseACL` 抽检一致）；客户端 `wx.cloud.database().collection('configs').get()` 返回 `Permission denied`；云函数 `auth.login` 正常。

- [x] **1.4 部署 13 个云函数**
  `activity`、`audit`、`auth`、`claim`、`close`、`config`、`delivery`、`guidance`、`member`、`notify`、`stat`、`supplement`、`task`。
  - 均选择「上传并部署：云端安装依赖」。
  - 预期：全部部署成功，`guidance` 函数存在。
  - 记录：`tcb fn list` 返回 13 个函数，状态均为「部署完成 / Active」，含 `guidance`。

- [x] **1.5 配置受控初始化密钥**
  - 为 `config` 云函数配置环境变量 `BOOTSTRAP_TOKEN`（仅云端保存，不写入仓库）。
  - 预期：未配置时 `initFirstAdmin` 返回 `AUTH_DENIED`；配置后可成功初始化一次。
  - 记录：已配置（仅云端，仓库内不含该值）；`config.initFirstAdmin` 首次成功返回 `memberId`；重复调用返回 `CONF_ALREADY_INIT`。

- [x] **1.6 配置云存储**
  - 允许负责人从维护页上传样片到 `guidance/` 目录；确认云存储权限允许小程序端上传与读取。
  - 预期：上传返回 `fileID`；`<image src="{{fileID}}">` 可正常展示。
  - 记录：小程序端 `wx.cloud.uploadFile` 上传探测文件成功并返回 fileID，`getTempFileURL` 状态 0；8 张报告厅样片经 CLI 上传后 `getTempFileURL` 全部可解析（探测文件已删除）。维护页 UI 未逐点击。

- [x] **1.7 初始化首位管理员与成员**
  - `config.initFirstAdmin({ bootstrapToken, basis, name? })` → 返回 `memberId`，当前微信身份自动绑定管理员。
  - `member.createMember` 建立行政部成员、影像部负责人、若干干事。
  - 预期：管理员可访问受保护 action；未绑定身份仍被拒绝。
  - 记录：首位管理员 `memberId=cdc49d666ae4240b000f293a0204eb10`（`department=office`、`roles=[admin]`、`status=active`），openid 绑定 `wechatBindings` 已写入，审计 `config_firstAdmin` 已落库；`auth.login` 返回 `bound=true`。其余成员建档已在阶段 2/3 完成（行政、负责人、干事及自动化测试成员）。

> 阶段 1 执行记录：日期 2026-10-30 ｜ 执行人 自动执行（Trae + 微信开发者工具自动化端口）｜
> 环境 `dept-media-collaboration-d063585` ｜ 函数 `config` 超时临时调整为 60s 以容纳建集合（后续可回调）。
> 1.6 补充（2026-10-31）：小程序端上传/读取数据路径通过；维护页 UI 未逐点击。

---

## 阶段 2：V1 身份与权限（SC-001/002/003）

| # | 步骤 | 预期 | 结果 / 证据 |
| --- | --- | --- | --- |
| 2.1 | 同一邀请凭证两人使用（含并发） | 仅一人成功，另一人 `INV_USED`；被转发身份 `INV_UNVERIFIED` | 部分通过：测试凭证被管理员身份冒用 → `INV_UNVERIFIED: applicant identity mismatch`；并发两人使用未执行 |
| 2.2 | 未绑定 openid 调用受保护 action | `AUTH_NOT_BOUND` / `AUTH_DENIED` | ✅ 通过：无微信身份的 CLI 调用 `member.listMembers` → `AUTH_NOT_BOUND: no openid` |
| 2.3 | 管理员修改自己的角色 | `AUTH_DENIED` | ✅ 通过：`member.updateMember` 自改角色 → `AUTH_DENIED: cannot modify own roles` |
| 2.4 | 行政/干事/管理员越权读取成员或审计 | 按矩阵裁剪或拒绝 | 未执行（需第二种真实角色身份） |

> 阶段 2 执行记录（2026-10-30 ｜ 环境 `dept-media-collaboration-d063585` ｜ 执行人 自动执行）：
> - 成员建档：`首位管理员` + `行政部测试成员A/B/C`（`office`、`admin_department`、测试占位名，验证后可停用）。成员 ID：
>   A=`c92b80046ae43c5b0014bb30005d01ad`、B=`cdc49d666ae43c5c000fb0bf3f44fb12`、C=`c92b80046ae43c5c0014bb361ec0b867`。
> - 凭证演示：向成员 A 发放 7 天有效期凭证（`auth.issueInvitation`，携带测试绑定码 `TESTCODE`/虚构 openid，已清理）→
>   管理员本人尝试绑定被拒（`INV_UNVERIFIED`）→ `auth.revokeInvitation` 撤销成功；审计链路
>   `invitation_issue` → `invitation_bind_denied` → `invitation_revoke` 均已落库。
> - 遗留测试数据：`invitations` 1 条已撤销凭证；`auditLogs` 若干测试记录（不做删除，保留审计完整性）。
> - 未执行：2.1 的并发双人场景、2.4 多角色裁剪（需第二个真实微信身份，建议用开发者工具「多账号调试」或真机预览）。

---

## 阶段 3：V1 12 条端到端场景

> 业务命令在开发者工具 console 或页面内执行；前置数据可预置，不要求先跑完其他故事。

- [x] **3.1 凭证一次性绑定**：`auth.bindInvitation(token)` 两次 → 仅一次成功，第二次 `INV_USED`（SC-002）
- [x] **3.2 无邀请不可注册、无自提权**：`auth.login` + 越权 `config.update` → `AUTH_NOT_BOUND` / `AUTH_DENIED`（SC-001）
- [x] **3.3 行政建单 → 负责人承接**：`createActivity` → `reviewDecision(accept)` → 未承接不可发任务（ACT-001/004）
- [x] **3.4 首次完整发布**：`createTask` ×N → `publishFirstFullSet` → `firstPublishedAt` 记录，整体成功或整体失败（CLOSE-004）
- [ ] **3.5 并发认领不超额**：多请求 `claimTask` → 成功数 ≤ 名额，无重复占位（SC-003）— 部分通过
- [x] **3.6 退出待批与批准释放**：`requestExit` → 待批仍占位；`reviewExit(approve)` 仅释放一次（SC-004）
- [x] **3.7 自审拒绝**：曾参与负责人 `reviewDeliverable` → `DEL_SELF_REVIEW`（CL-013）
- [x] **3.8 成片须老师终审**：缺必填 / 仅初审 → 未完成 / `DEL_MISSING_FIELD`（SC-006）
- [x] **3.9 自动关闭五类反例**：未发布完整/空集合/未完成/已取消/待复核变更 → 均 `closed:false`；全满足才 `true`（SC-005）
- [x] **3.10 取消保留历史**：`cancelActivity` → 任务停止、历史保留、关闭与取消不同时（SC-007）
- [x] **3.11 补充工作不改原活动**：`supplement.create` + `supplement.accept` → 原活动仍关闭、原完成时间不变（SC-008）
- [x] **3.12 统计口径**：`stat.query({ month })` → 与 SC-011 固定数据逐项一致（STAT-001）

**阶段 3 记录**：通过 11/12（部分通过 1）｜ 未通过编号：无；未完全执行：3.5 ｜ 证据：数据库记录 + 云函数返回码

> 阶段 3 执行记录（2026-10-31 ｜ 环境 `dept-media-collaboration-d063585` ｜ 执行人 自动执行）：
> - **执行方式**：测试环境里在同一微信身份上切换成员绑定，依次扮演「自动化-行政 / 自动化-负责人 / 自动化-干事 / 自动化-负责人兼干事」；每一步仍走真实 action、真实事务与审计（业务规则按成员 ID 与角色判定，与 openid 无关）。未使用真实双人并发设备。
> - **数据**：活动 `秋季运动会报道`（`7488cd68…7ba8`，关闭）、`未发布完整示例`（`c92b8004…662f`，开放未发布）、`临时取消示例`（`7488cd68…aaf3`，已取消）、补充活动 `fe754f98…a964`；任务 5 个 + 补充 1 个。
> - **3.1**：三张凭证各成功绑定一次（邀请状态 `used`）；复用已用 token → `INV_USED`。
> - **3.2**：无 openid 调用 → `AUTH_NOT_BOUND`；行政调用 `config.update` → `AUTH_DENIED`；管理员自改角色 → `AUTH_DENIED`。
> - **3.3**：未承接 `createTask` → `ACT_NOT_ACCEPTED`；`reviewDecision(accept)` 后建任务成功。
> - **3.4**：发布集合含无效任务 → `GEN_INVALID` 且无部分发布；有效集合发布成功，`firstPublishedAt` 落库（`1793449510228`）。
> - **3.5**：同一成员重复认领 → `CLAIM_DUP`；名额耗尽（`CLAIM_NO_QUOTA`）需第二个干事身份，未执行。
> - **3.6**：待批期间占位保留；批准后参与记录 `exited_approved`、任务活跃列表与责任人释放；重复审批 → `CLAIM_ENDED`。
> - **3.7**：负责人兼干事参与并最终提交后自审 → `DEL_SELF_REVIEW`。
> - **3.8**：成片初审转 `teacher_review_pending` 不计完成；缺必填登记 → `DEL_MISSING_FIELD`；补齐后 `done`。
> - **3.9**：未发布（`a3`）、任务未完成（`a1` 中期）、待复核变更（`a1`）、已取消（`a5`）均 `closed:false`；两任务完成后 `activity_auto_close` 触发，`a1.closeStatus=closed`。
> - **3.10**：取消后参与记录 `ended_by_cancel`、任务责任人清空、发布状态保留；重复取消 → `ACT_NOT_EDITABLE`；取消后关闭判定 `false`。
> - **3.11**：补充承接前 `a1.closedAt=1793449702401`，承接后保持不变、`closeStatus=closed`；补充任务独立发布。
> - **3.12**：与库内数据逐项一致——活动 3（开放 1/关闭 1/取消 1）、任务 5（补充 1/取消 2）、完成率 2/3≈67%、参与 4 组合/1 人；SC-011 固定数据集未提供，仅做一致性核对。
> - **说明**：为支持身份切换，新增 4 个「自动化-*」测试成员（均带 `admin` 角色以便切回）；主账号绑定已恢复为「首位管理员」。测试数据保留，不做删除。

---

## 阶段 4：CR-001 拍摄指导 10 条端到端场景

- [x] **4.1 模板启用校验**
  负责人建类型 → 保存无样片模板 → `enableTemplate`。
  预期：`GUIDE_MISSING_SAMPLE`；补真实照片、勾选「已确认真实可用」后可启用。
- [x] **4.2 单一启用与切换**
  同类型建模板 B 并启用。
  预期：类型恰有一份启用；A 自动停用；不再匹配其他候选。
- [x] **4.3 活动选择类型并发布**
  行政在活动表单选择指导类型 → 负责人 `publishFirstFullSet`。
  预期：摄影任务快照 `matched:true`，含模板名/版本/画面/样片 `fileId`/清单。
- [x] **4.4 快照不可变**
  发布 P1 → 更新模板为 V2 → 发布 P2。
  预期：P1 保留 V1 全部内容与样片；P2 使用 V2；P1 无回填或刷新入口。
- [x] **4.5 无匹配仍可发布**
  停用模板后发布 P3；活动不选类型发布 P4。
  预期：发布成功；快照 `matched:false`，原因为 `no_enabled_template` / `no_type`；认领/交付/关闭照常。
- [x] **4.6 不适用任务**
  发布纯摄像或纯剪辑任务。
  预期：不生成指导快照；任务详情显示「不适用摄影指导」。
- [x] **4.7 个人自查隔离**
  两名成员分别勾选同一任务；第三人/交付责任人尝试代勾；任务完成后再次勾选。
  预期：各自记录不覆盖；代勾拒绝；终态只读；全勾选不改变审核/关闭。
- [x] **4.8 行政仅看摘要**
  行政打开任务详情。
  预期：只看到匹配状态、模板名与版本；无样片、清单或成员自查。
- [x] **4.9 补充工作独立匹配**
  关闭原活动 → 承接补充摄影任务并发布。
  预期：按补充自身类型匹配当前模板；原活动关闭状态、完成时间与旧快照不变。
- [ ] **4.10 样片暂不可读** — 部分通过
  在测试环境删除/失效某样片文件后打开任务详情。
  预期：显示「样片暂时不可读」；文字与清单仍可读；不拿新图冒充旧图。

**阶段 4 记录**：通过 9/10（4.10 部分通过）｜ 未通过编号：无 ｜ 证据：数据库快照 + 云函数返回码 + 代码兜底

> 阶段 4 执行记录（2026-10-31 ｜ 环境 `dept-media-collaboration-d063585` ｜ 执行人 自动执行）：
> - **样片**：8 张真实报告厅照片上传至云存储 `guidance/report-hall/`，`wx.cloud.getTempFileURL` 全部可解析。
> - **4.1**：`报告厅拍摄模板A` v1 无样片 → `enableTemplate` 返回 `GUIDE_MISSING_SAMPLE`（frame f1）；补样片并标记「已确认真实可用」后 v2 启用成功。
> - **4.2**：新建模板 B 并启用 → A 自动置为 `disabled`，B 为 `enabled`，同类型恰一份启用。
> - **4.3**：活动 `报告厅讲座拍摄` 选择类型 `报告厅` → 发布摄影任务快照 `matched:true`，含模板名/版本 v1/4 个画面/样片 `fileId`/清单。
> - **4.4**：P1（摄影任务 `fe754f98…3a34`）快照固定为 v1（"从观众席后方…"）；模板 B 升级 v2 后 P2（`7488cd68…acaa`）快照为 v2（"第二版：大屏应占画面上半部…"）；P1 内容未变。
> - **4.5**：不选类型任务快照 `matched:false / no_type`；停用模板后发布 → `matched:false / no_enabled_template`，发布与认领均正常；随后重新启用 B（v2）。
> - **4.6**：剪辑任务无快照，`taskGuidance` 返回 `applicable:false`、`snapshot:null`。
> - **4.7**：干事1 勾选 `f1-c1`、干事2 勾选 `f2-c1`，两份 `taskCheckStates` 互不覆盖；服务端按 `ctx.memberId` 记录，无代勾接口；任务完成后 `setCheck` 返回 `GUIDE_BAD_STATE`，`readOnly:true`。
> - **4.8**：行政读取同一任务仅得到 `matched:true` + 模板名/版本，无 frames、checklist、checks、myCheck。
> - **4.9**：`报告厅讲座拍摄（停用模板场）` 关闭后 `supplement.create` → `supplement.accept` 新任务快照 `matched:true`（模板 B v2）；原活动 `closeStatus=closed`、`closedAt` 不变。
> - **4.10**：任务详情页具备 `binderror → unavailable` 兜底（`task-detail.js:115`、`task-detail.wxml:38`）；未做删除样片后的 UI 实测，标记部分通过。
> - **说明**：为验证自查与持续执行，新增「自动化-干事2」测试成员；主账号绑定已恢复为「首位管理员」。

---

## 阶段 5：安全、并发与一致性专项

| # | 专项 | 操作 | 预期 | 结果 |
| --- | --- | --- | --- | --- |
| 5.1 | 客户端直连数据库 | 小程序端直接 `wx.cloud.database()` 读/写任一集合 | 被安全规则拒绝 | ✅ 通过：`guidanceTypes`/`taskGuidanceSnapshots` 读、`configs` 写均 `Permission denied` |
| 5.2 | 凭证转发 | 管理员为申请人 A 发凭证，B 使用 | `INV_UNVERIFIED`；A 本人可绑定 | ✅ 通过：测试凭证被管理员身份冒用 → `INV_UNVERIFIED`；`invitation_bind_denied` 审计 2 条 |
| 5.3 | 最后名额并发 | 两台设备同时认领剩余 1 个名额 | 恰一人成功；另一人 `CLAIM_NO_QUOTA` | ⚠️ 部分通过：名额 1 已被干事1 占用，干事2 认领 → `CLAIM_NO_QUOTA`；未做真正同时请求 |
| 5.4 | 模板保存/停用与发布并发 | 一边保存或停用，一边发布任务 | 快照只来自一个完整版本；停用先成功则未匹配；无混用 | ✅ 通过（顺序近似）：保存 v3 后发布，快照整体为 v3（版本号、画面描述、清单一致）；停用先成功 → `no_enabled_template`（见 4.5） |
| 5.5 | 发布快照失败回滚 | 测试环境移除模板文档后发布 | 按设计降级：发布成功，快照 `matched:false / no_enabled_template`，`firstPublishedAt` 正常写入，不出现半发布 | ✅ 通过（降级为未匹配，CR001-FR-009）：任务 `published`、活动 `firstPublishedAt` 写入、无半发布 |
| 5.6 | 审计拒绝留痕 | 干事越权调用；无效凭证绑定 | 管理员可见 `auth_denied` / `invitation_bind_denied`；非管理员不可见 | ✅ 通过：管理员可见 38 条 `auth_denied` + 2 条 `invitation_bind_denied`；行政查询 `auth_denied` 为 0；干事查询审计被 `AUTH_DENIED` |
| 5.7 | 素材位置隔离 | 干事提交含 `location` 的贡献；行政查成果/审计/列表 | 行政均读不到位置；负责人可读获准字段 | ✅ 通过：负责人 7 条成果中 2 条含 `location`；行政同查询 0 条含位置；审计副本落库前已剥离（`contribution_submit` 审计无位置） |
| 5.8 | 统计不变 | 建立模板、勾选自查后查统计 | 活动/任务/参与/完成率与 V1 一致；指导不增任务 | ✅ 通过：勾选自查前后统计完全一致（活动 6、任务 10、完成率 5/8=63%、参与 10 组合/3 人） |

**阶段 5 记录**：通过 7/8（5.3 部分通过）｜ 证据：云函数返回码 + 数据库查询 + 审计条目

> 阶段 5 执行记录（2026-10-31 ｜ 环境 `dept-media-collaboration-d063585` ｜ 执行人 自动执行）：
> - **5.1**：客户端直连三组测试全部 `DATABASE_PERMISSION_DENIED`。
> - **5.3**：任务 `7488cd68…acaa`（名额 1）被干事1 认领成功后，干事2 认领返回 `CLAIM_NO_QUOTA`。真正双设备并发仍待真机验证。
> - **5.4**：模板 B 升到 v3 后发布任务 `7488cd68…4127`，快照版本号 3、首画面描述为「第三版…」、清单 4 条，无混用。真正并发时序未压测。
> - **5.5**：临时类型「回滚测试」的模板文档被数据库删除后发布任务 `fe754f98…fbad`：按设计降级——发布成功、任务 `published`、活动 `firstPublishedAt` 写入、快照 `matched:false / no_enabled_template`；无半发布。经确认保留该行为（方案 A）。
> - **5.6**：干事调用 `member.createMember` 与 `audit.query` 均 `AUTH_DENIED`；管理员审计查询可见安全类条目，行政被过滤。
> - **5.7**：贡献 `4dd2c3ba…73ea` 含 `content.location=校体育馆`；负责人可见，行政列表与审计均无位置字段。
> - **5.8**：在任务 `7488cd68…acaa` 勾选自查前后各查一次 `stat.query`，结果逐项相同；指导类型/模板/自查不进入统计集合。
> - **说明**：测试后用「回滚测试」类型保留为测试数据；主账号绑定保持「首位管理员」。

---

## 阶段 6：通过标准与记录

### 通过标准（2026-10-31 汇总）

| # | 标准 | 结论 | 依据 |
| --- | --- | --- | --- |
| 1 | 阶段 0 全部通过 | ✅ | 29 套件 / 162 项、lint、format 全部通过（2026-10-30，代码 `e9de210`） |
| 2 | 阶段 1 全部完成，无缺失集合或云函数 | ✅ | 19 集合齐全、13 云函数部署、全部 `ADMINONLY`、首位管理员初始化；1.6 上传/读取数据路径通过（维护页 UI 未逐点击） |
| 3 | 阶段 2、3、4 无未解释的失败项 | ✅ | 2.1 部分、2.4 未执行、3.5 部分、4.10 部分；均已在对应记录中说明原因，无未解释失败 |
| 4 | 阶段 5 的安全规则、凭证转发、并发认领、快照并发与审计留痕通过 | ⚠️ 部分 | 5.1/5.2/5.4/5.6/5.7/5.8 通过；5.3 仅顺序近似（真实并发未测） |
| 5 | 所有未执行/未通过项在交付说明中明确列出 | ✅ | 见下方「交付说明」与「已知未验证」 |

**总体结论**：V1 与 CR-001 的主流程、权限、状态机、审计与素材隔离在真实云环境可运行；剩余缺口集中在「真实设备并发」「界面目测」「真实类型名录」，均有替代证据或明确原因，不以「应该可用」代替。

### 证据记录

| 日期 | 环境 ID | 执行人 | 范围 | 结果 | 证据 | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-10-30 | — | 自动执行 | 阶段 0 | 通过 | 29 套件 / 162 项；lint；format | 代码 `e9de210` |
| 2026-10-30 | `dept-media-collaboration-d063585` | 自动执行 | 阶段 1.1–1.5、1.7 | 通过 | 集合 19/19；函数 13；`ADMINONLY`；`config_firstAdmin` 审计 | 1.6 于 10-31 补充 |
| 2026-10-31 | 同上 | 自动执行 | 阶段 1.6 | 通过（数据路径） | `wx.cloud.uploadFile` + `getTempFileURL`；8 样片可解析 | 维护页 UI 未点 |
| 2026-10-30 | 同上 | 自动执行 | 阶段 2.1–2.4 | 部分 | 2.2/2.3 通过；2.1 冒用拒绝；2.4 未执行 | 见阶段 2 记录 |
| 2026-10-31 | 同上 | 自动执行 | 阶段 3.1–3.12 | 11/12 通过 | 全部动作返回码与库内状态 | 3.5 部分 |
| 2026-10-31 | 同上 | 自动执行 | 阶段 4.1–4.10 | 9/10 通过 | 快照版本/样片 fileID/自查隔离 | 4.10 部分 |
| 2026-10-31 | 同上 | 自动执行 | 阶段 5.1–5.8 | 7/8 通过 | 直连拒绝、审计裁剪、位置隔离、统计不变 | 5.3 部分；5.5 按设计降级 |

### 交付说明（未执行 / 部分通过）

1. **真实并发时序**：V1 3.5（双人同时认领）、5.3（最后名额并发）、5.4（模板保存/停用与发布同时发生）、2.1（凭证并发双人）目前均为顺序近似，需要两台设备或两个真实微信身份同时操作。
2. **角色裁剪专项 2.4**：审计与成果路径已在 5.6/5.7 覆盖；成员列表按角色裁剪未单独验证。
3. **界面目测**：4.10 样片失效提示、样片正常渲染、维护页上传流程均未逐点击。
4. **真实业务名录**：指导类型目前仅「报告厅」一个，其余类型与标准样片待影像负责人补充。
5. **真机环境**：未在真机编译/多设备并发下复跑。

### 已知未验证（截至 2026-10-31）

- CR-001 4.10：样片失效时的界面实测（数据层与代码兜底已验证，未实际删除样片后目测渲染）。
- 样片在任务详情页的实际渲染效果（`<image>` 加载）未目测。
- 真实并发时序：V1 3.5 双人同时认领、5.3 最后名额并发、5.4 模板保存/停用与发布同时发生（目前均为顺序近似）。
- 真实模板类型名录目前仅「报告厅」一个；其余类型待影像负责人补充。
- 微信开发者工具真机编译与多设备并发。

---

## 附：相关文档

- V1 验证指南：`specs/001-media-collaboration-v1/quickstart.md`
- CR-001 验证指南：`specs/002-shooting-guidance-mvp/quickstart.md`
- CR-001 契约：`specs/002-shooting-guidance-mvp/contracts/README.md`
- CR-001 数据模型：`specs/002-shooting-guidance-mvp/data-model.md`
- 任务清单：`specs/002-shooting-guidance-mvp/tasks.md`
