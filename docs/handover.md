# 项目交接说明（Handover）

**更新日期**：2026-11-02 ｜ **适用分支**：`main`
**用途**：把当前开发、部署、验证与上架状态交给下一位接手者（Codex 或其他协作者）。本文件不包含任何密钥、令牌或真实 AppID。

## CR-003 成员申请与审核（2026-11-02）

- 默认准入改为：成员填写真实姓名、申请部门 → 唯一管理员审核并确定最终部门和业务角色 → 自动创建/显式关联档案并绑定。未通过前无业务权限，申请人不能自选角色。
- 管理页支持每批最多5人统一分配部门角色、逐人关联未绑定已有档案、退回及重提。不会凭同名自动关联，不会恢复停用账号。旧凭证继续兼容，使用成功同步移出待审队列。
- 规格/方案/任务/验证：`specs/005-member-join-approval/`。本地最新35套件/265项通过，静态检查通过；12份WXML、14份WXSS编译通过；84种新增页面布局组合通过。无线上CI配置，未执行真实云与真机验收。
- 仅 Git 代码交付，合并以对应 PR 为准。云端仍是下方历史版本；**启用新版前必须先创建 joinApplications 集合并设 ADMINONLY，再同步共享文件部署云函数和同版小程序**。操作见该规格的 quickstart.md，不重跑首位管理员初始化。
- 上次切页身份缓存继续保留。原有业务缺陷清单不因本次身份改进自动关闭。

## 2026-11-02 既有代码交付更新

- 当前交付包含苹果风格界面、品牌资料，以及 CR-002 身份与协作分工补全；规格见 `specs/003-apple-ui-refresh/`、`specs/004-role-workflow-completion/`。本节随本次提交进入仓库，合并状态以 GitHub 合并请求记录为准。
- 管理权限须同时符合有效 admin 角色与首位管理员初始化记录；普通成员接口不能授予新的管理员。行政不再选择拍摄指导，由影像负责人在安排任务时选择模板并决定人数和分派方式；干事沿用开放任务认领报名。
- 页面和导航根据服务端当前身份显示；修复负责人选人编号、部分通知缺失和同微信并发绑定冲突。已发布指导快照和原活动关闭事实保持。
- 最新离线检查：33 套件、228 项测试通过，lint、format 通过；原生 WXML 12 文件、WXSS 14 文件编译通过，页面和导航共 378 个隔离布局组合通过。详细证据与限制见 `specs/004-role-workflow-completion/verification.md`。
- 本次只做 Git 代码交付，不部署云函数或上传微信版本。部署新版前须运行 `npm run sync:shared` 并更新全部 13 个云函数，再上传前端，用四个独立身份做体验版验收；下方云端与上传信息仍为 2026-10-31 的历史状态。
- 旧审核问题尚未全部关闭。数据库读取异常时自动关闭、并发最终提交、素材自由文本权限、重大变更影响确认、历史贡献范围与归属、查询分页上限等，仍需按验证记录另行复验处理；此次合并不代表已解决这些问题或完成线上验收。
- 切页反馈修复：已确认身份在当前进程内复用，30 秒内不重复请求，过期后台刷新；切页保留内容和表单，服务端拒绝时收回权限，迟到请求不覆盖新身份。此次最新回归为 33 套件、242 项，lint/format 和 12 份 WXML 编译通过；本次只改前端与测试，不代表云端或微信版本已更新。

## 建议阅读顺序

1. `AGENTS.md`（项目工作约定与验证命令）
2. 本文件（当前状态与待办）
3. `docs/verification-checklist.md`（阶段 0–6 的完整验证记录与缺口）
4. `specs/001-media-collaboration-v1/`、`specs/002-shooting-guidance-mvp/`（需求、方案、契约、任务）

## 仓库与分支

- GitHub 默认分支已切换为 `main`，包含 V1 与 CR-001 全部实现。
- 历史分支保留：`001-media-collaboration-v1`（V1）、`002-shooting-guidance-mvp`（CR-001）。
- `project.config.json` 在本机被 `git update-index --skip-worktree` 隐藏：仓库内为 `touristappid` 占位，真实 AppID 只存在于本地文件。修改该文件前先执行 `git update-index --no-skip-worktree project.config.json`。
- 本地忽略：`.specify/feature.json`、`project.private.config.json`、`cloudfunctions/*/shared/`。

## 云端环境现状

- 环境 ID：`dept-media-collaboration-d063585`（个人版，有效期至 2027-04-29）。
- 集合：历史云端19个（新代码名录为20个，新增 joinApplications 尚未部署），全部安全规则为 `ADMINONLY`（仅云函数可读写），客户端直连已被拒绝（已验证）。
- 云函数：13 个（`activity`、`audit`、`auth`、`claim`、`close`、`config`、`delivery`、`guidance`、`member`、`notify`、`stat`、`supplement`、`task`），超时统一为 20 秒（原默认 3 秒不够建集合）。
- 首位管理员：`memberId = cdc49d666ae4240b000f293a0204eb10`（`office` / `admin`），openid 绑定有效；`configs` 中 `firstAdminInitialized` 为初始化守卫。
- `config` 云函数的 `BOOTSTRAP_TOKEN` **已移除**；用旧令牌调用 `config.initFirstAdmin` 返回 `AUTH_DENIED`。若需重新初始化（如换环境），需在云端重新配置该变量。
- 指导配置保留：
  - 类型「报告厅」`c92b80046ae5e1f7001983fa6f622f3d`；
  - 模板 A v2（`disabled`）、模板 B v3（`enabled`，当前启用）；
  - 云存储 `guidance/report-hall/` 下 8 张真实报告厅样片，`fileId` 可解析。
- 测试数据已清理（2026-10-31）：测试成员 13 个、绑定 3 条、邀请 4、绑定码 3、活动 10、任务 13、参与 10、提交 7、老师终审 2、快照 10、自查 3、通知 21、「回滚测试」类型及其启用索引均已删除。
- **保留未删**：`auditLogs`（160 条，按设计只追加，含测试期拒绝留痕）、`configs`、报告厅配置与样片、管理员成员与绑定。

## 发布与上架状态

- 已用开发者工具 CLI 上传开发版：版本 `1.0.0`，体积 114.6 KB，AppID 见本地 `project.config.json`。
- 历史上传版首页为旧凭证登录。CR-003 代码改为申请加入，但尚未上传；未批准的外部微信仍不能访问内部功能。平台提审所需的合法测试安排仍待准备，本次没有增加演示账号或绕过准入的入口。
- 待人工在微信公众平台完成：小程序备案、服务类目、用户隐私保护指引、体验成员、提交审核、发布。
- 建议先实现「审核演示模式」再提审：受开关控制的演示凭证，审核期允许任意 openid 绑定一个只读演示成员，上线后关闭；不改变正式邀请流程。

## 验证结论（详见 `docs/verification-checklist.md`）

- 阶段 0：通过（29 套件 / 162 项、lint、format）。
- 阶段 1：通过（19 集合、13 函数、`ADMINONLY`、首位管理员、上传/读取数据路径）。
- 阶段 2：2.2/2.3 通过；2.1 部分（并发双人未测）；2.4 未单独测。
- 阶段 3：11/12 通过；3.5 仅顺序近似。
- 阶段 4：9/10 通过；4.10 仅代码兜底，未做界面实测。
- 阶段 5：7/8 通过；5.3 仅顺序近似；5.5 经确认保留「无匹配降级发布」（CR001-FR-009）。
- 剩余缺口：真实设备并发（2.1/3.5/5.3/5.4）、4.10 与样片渲染目测、2.4 角色裁剪、真机编译、真实指导类型名录（目前仅「报告厅」）。

## 本机操作备忘（不在仓库中）

- 开发者工具 CLI：`C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat`；常用 `open`、`upload`、`islogin`、`cloud functions …`。
- 自动化端口：IDE 内部 HTTP 端口随会话变化（曾为 54320）；可先 `cli auto --project … --port <ide端口>`，若报 `Port is not provided`，改用 `http://127.0.0.1:<ide端口>/v2/auto?project=…&port=9420` 开启自动化，再用 `miniprogram-automator` 连接 `ws://127.0.0.1:9420`。
- CloudBase CLI：`tcb` 已登录国内站并绑定本环境；常用 `tcb fn list`、`tcb config update fn <name> --timeout 20`、`tcb storage upload`、`tcb db nosql execute/dump`、`tcb api`。
- PowerShell 传 JSON 给 `tcb` 时用 `--%` 加 `\"` 转义，或把 JSON 写成文件后 `-d @file`。

## 建议的后续任务

1. **审核演示模式**（新功能）：从 `main` 建 `003-…` 分支，按 Spec Kit 走 specify → clarify → plan → tasks → implement。
2. **真实成员上线**：按 CR-003 的 quickstart.md 先完成集合与版本部署；成员提交申请，管理员审核通过后自动绑定。已有档案在审批时显式关联。
3. **补真机验证**：两台设备补并发与 UI 项，更新验证清单。
4. **提审与发布**：先完成备案与类目，再用体验版验证，最后提交审核。

## 安全与约定

- 不提交任何密钥、令牌、真实 AppID；`BOOTSTRAP_TOKEN` 只配置在云端，用完即移除。
- 审计只追加，不提供删除/更新接口；清理测试数据时保留 `auditLogs`。
- 业务规则与许可的唯一来源：`cloudfunctions/_shared/constants.js` 与 `_shared/permission.js`；改权限需同步契约测试。
- 云开发事务只支持 doc 级操作，禁止在事务内使用 `where` 查询（R02）。
