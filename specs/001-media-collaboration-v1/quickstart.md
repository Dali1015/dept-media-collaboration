> 2026-11-03 注记（CR-003/005取代）：本文中 `auth.login(code)`、`auth.bindInvitation(token, code)` 等“邀请凭证＋code换openid（code2session）”的准入步骤已由 [005 成员申请加入](../005-member-join-approval/quickstart.md) 取代。现行实现由云函数经 `cloud.getWXContext()` 取得调用者 OPENID（`_shared/db.js` `getCallerOpenid`），不调用 code2session、不需要 AppSecret；旧凭证 API 仅作兼容路径。以下原文保留为历史记录，未改写。

# 快速验证指南（quickstart.md）

**特性**：`001-media-collaboration-v1` ｜ **日期**：2026-10-29
**用途**：说明实现完成后如何端到端验证 V1 功能在该微信云开发环境下可运行、可验收。
本文件是验证/运行指南，不含完整实现代码、迁移或测试套件（属于 `tasks.md` 与实现阶段）。

## 前置条件

- 已安装微信开发者工具（版本见 `docs/development-environment.md`）。
- 已创建并登录微信小程序 AppID（需开通云开发）。
- 已开通微信云开发环境，并取得环境 ID。
- 已按 `plan.md` 的目录结构初始化 `miniprogram/` 与 `cloudfunctions/`，并部署云函数、创建 `data-model.md` 所列集合。

## 一次性初始化

1. **配置环境 ID**：在 `miniprogram/app.js` 中初始化 `wx.cloud.init({ env: '<环境ID>' })`。
2. **部署云函数**：在开发者工具中对 `cloudfunctions/` 下各函数「上传并部署（云端安装依赖）」。
3. **初始化首位管理员**（CL-016、CFG-001、R03）：先在云开发控制台为 `config` 云函数配置环境变量
   `BOOTSTRAP_TOKEN`（仅保存在云端，不提交到仓库），再按线下核验的受控引导调用
   `wx.cloud.callFunction({ name: 'config', data: { action: 'config.initFirstAdmin', bootstrapToken, basis, memberId?, name?, department? } })`，并留痕。
   未配置该变量时初始化一律拒绝。
4. **预建成员档案**：管理员调用 `member.createMember` 建立行政部成员、影像部负责人、影像部干事若干（AUTH-001）。
5. **申请人绑定码**（R04）：被邀请人首次进入小程序时，登录页展示短期绑定码；管理员发放凭证时须录入该绑定码，
   凭证只能由该微信身份使用，转发给其他微信身份无效。

## 业务命令

以下均在开发者工具 `console` 或小程序页面内通过 `wx.cloud.callFunction` 调用（契约见 `contracts/`）。
前置步骤用「已预置成员/凭证/活动」即可，不必先实现其他故事（spec 独立测试约定）。

```text
# 登录并绑定
auth.login(code)                              → 未绑定
auth.bindInvitation(token, code)              → 绑定成员档案；重复调用返回 INV_USED
```

## 验证场景与预期

| # | 场景 | 命令链（action 缩写） | 预期结果 | 关联 |
| --- | --- | --- | --- | --- |
| 1 | 凭证一次性绑定 | `auth.bindInvitation(token)` 两次（含并发） | 仅一次成功，第二次 `INV_USED` | AUTH-002/003、NFR-002、SC-002 |
| 2 | 无邀请不可注册、无自提权 | `auth.login` + 越权 `config.update` | `AUTH_NOT_BOUND` / `AUTH_DENIED` | AUTH-005、NFR-001、SC-001 |
| 3 | 行政建单 → 负责人承接 | `activity.createActivity` → `activity.reviewDecision(accept)` | 审核态流转，未承接不可发任务 | ACT-001/004、CL-011 |
| 4 | 负责人发布完整任务集 | `task.createTask` ×N → `task.publishFirstFullSet(taskIds)` | 首次完整发布成功，记录 firstPublishedAt | TASK-010、CLOSE-001/004 |
| 5 | 并发认领不超额 | 多请求 `claim.claimTask(taskId)` | 成功数 ≤ 名额，无重复占位 | TASK-005/006、NFR-003、SC-003 |
| 6 | 退出待批占位、批准只释放一次 | `claim.requestExit` → `claim.reviewExit(approve)` | 待批仍占位；批准释放 1 次 | TASK-007/008、SC-004 |
| 7 | 自审被拒 | 该任务成果由「曾参与的负责人」`delivery.reviewDeliverable` | `DEL_SELF_REVIEW` | CL-013 |
| 8 | 成片须老师终审 | `delivery.registerTeacherReview` 缺必填 / 仅初审 | 未完成 / `DEL_MISSING_FIELD` | DEL-004/005、CL-014、SC-006 |
| 9 | 自动关闭五类反例 | 未发布完整/空集合/未完成/已取消/待复核变更时触发 `close.judgeAutoClose` | 均 `closed:false`；全满足才 `true` | CLOSE-001—005、SC-005 |
| 10 | 取消保留历史 | `activity.cancelActivity` | 任务停止、历史保留、关闭与取消不同时 | ACT-006/007、CL-006、SC-007 |
| 11 | 补充工作不改原活动 | `supplement.create` + `supplement.accept` | 原活动仍关闭、原完成时间不变 | SUP-002/005、SC-008 |
| 12 | 统计口径 | `stat.query({ month })` | 结果与 SC-011 固定数据逐项一致 | STAT-001、CL-009、SC-011 |

## 测试命令

```bash
# 云函数单元/契约测试（在 project root）
npm test -- tests/unit
npm test -- tests/contract
npm test -- tests/integration
```

- 单元测试锁定 `_shared/permission.js` 的权限矩阵裁剪结果（NFR-007）。
- 契约测试 mock 云数据库，验证并发认领、凭证一次性绑定、自动关闭和自审拒绝。
- 集成测试覆盖「范围变更/取消/关闭」竞争的事务一致性（NFR-004）。

## 参考

- 接口入参/出参/错误码：`contracts/README.md`
- 集合与状态机：`data-model.md`
- 技术选型理由：`research.md`
- 业务规则与验收：`../spec.md`