# 开发规范说明

核验日期：2026-10-29（北京时间）。

本文是「部门对接微信小程序」的日常开发规范，供后续编写与维护代码时参考。
面向初学者，先讲约定，再讲为什么。环境准备与工具版本见 [development-environment.md](./development-environment.md)，
需求规格（57 条编号需求）与实施方案见 `specs/001-media-collaboration-v1/`。

如果要改变本文的任何约定，请先改对应的规格文档（宪章 IX：需求、规格与设计同步变更），再改代码。

---

## 1. 技术栈（已确认，不可随意更改）

| 层 | 选型 |
| --- | --- |
| 前端 | 原生微信小程序（`miniprogram/`），无第三方运行时框架 |
| 后端 | 微信云开发云函数（`cloudfunctions/`，Node.js 16/18 + `wx-server-sdk ~2.6.3`） |
| 存储 | 微信云开发云数据库（文档型集合） |
| 测试 | Jest（`jest ^29.7.0`）+ 内存版 store 替身 |

**铁律**：技术栈、业务规则都由用户确认或由规格确定，AI 不擅自新增（宪章 X）。

---

## 2. 目录结构

```text
miniprogram/            # 小程序前端
  app.js / app.json / app.wxss
  pages/                # 页面（login/activities/review/tasks/delivery/notifications/statistics/admin）
  components/           # 跨页复用组件
  services/             # 封装 wx.cloud.callFunction（按模块：auth.js / member.js / ...）
  utils/                # 权限裁剪、日期、常量等纯工具

cloudfunctions/         # 云函数（可信服务端边界，按有界上下文拆分）
  auth/                 # 登录、一次性凭证发放/绑定/撤销/换绑
  member/               # 成员档案、部门、固定角色、启停
  activity/             # 活动对接单、审核决定、重大变更复核、取消
  task/                 # 任务创建、首次完整发布、范围变更、人员调整
  claim/                # 自主认领（并发名额）、退出申请与审批
  delivery/             # 进度反馈、贡献提交、最终提交、审核、老师终审登记
  close/                # 自动关闭判定（事务）
  supplement/           # 已关闭活动独立补充工作
  notify/               # 通知生成与查询
  audit/                # 审计记录查询
  stat/                 # 基础统计
  config/               # 基础配置、首位管理员受控初始化
  _shared/              # 共享鉴权/权限矩阵/错误码/审计工具（源码，不直接部署）

scripts/                # 本地脚本（sync-shared.js、check-environment.ps1）
tests/                  # Jest 测试
  helpers/              # fake-store 等测试替身
  unit/                 # 关键纯逻辑单元测试
  contract/             # 云函数契约测试
  integration/          # 跨函数事务一致性测试
specs/001-media-collaboration-v1/   # 规格、方案、数据模型、契约、任务
docs/                   # 环境说明与本规范
```

---

## 3. 云函数开发规范

每个云函数固定由三个文件组成：

```text
cloudfunctions/<fn>/
  index.js      # 生产入口（薄），只负责 makeMain 包装
  logic.js      # 纯业务逻辑（厚），导出 actions 对象
  package.json  # 依赖 wx-server-sdk
```

### 3.1 `index.js`（生产入口，不写业务）

```js
const { makeMain } = require('./shared/serve');
const { actions } = require('./logic');

exports.main = makeMain(actions, '<函数名>');
```

`makeMain` 负责：取可信 openid → 构造 store → 分发 action → 统一 `ok/err` 响应 → 捕获异常。
业务逻辑绝不写在这里。

### 3.2 `logic.js`（纯业务逻辑，可测试）

```js
const { fail } = require('./shared/errors');
const { writeAudit } = require('./shared/audit');

const actions = {
  async someAction(store, ctx, args) {
    // 1. 校验参数，不合法用 fail(code, message) 抛出
    // 2. 通过 store 读写数据
    // 3. 关键操作通过 writeAudit 留痕
    // 4. 返回要回传给前端的数据
  }
};

module.exports = { actions };
```

**要点**：

- **不直接 `require('wx-server-sdk')`**。`logic.js` 只依赖纯模块（`./shared/errors`、`./shared/auth`、
  `./shared/permission`、`./shared/constants`、`./shared/audit`、`./shared/notify`、`./shared/token`），
  这样才能被 Jest 直接加载测试。
- 业务数据访问统一走注入的 `store` 参数，不从全局拿数据库。
- 每个 action 只做一件事，命名用 camelCase，对应 `contracts/README.md` 里的 action 名。

### 3.3 `package.json`

```json
{
  "name": "<fn>",
  "version": "1.0.0",
  "main": "index.js",
  "dependencies": { "wx-server-sdk": "~2.6.3" }
}
```

每个云函数独立部署、独立 `node_modules`；共享代码通过 `shared/` 目录复制进去（见第 4 节）。

---

## 4. 共享代码 `_shared/` 与同步脚本

约定：公共能力集中在 `cloudfunctions/_shared/`，但各云函数要靠 `require('./shared/...')` 引用。
二者之间靠脚本 `scripts/sync-shared.js` 打通：它把 `_shared/*.js` 复制到每个云函数的 `shared/` 子目录。

**日常规则**：

- 改 `_shared/*.js` 后，运行 `npm run sync:shared` 同步。
- 测试前会自动同步（`pretest` 钩子 + `tests/jest.globalSetup.js` 都会执行）。
- `cloudfunctions/*/shared/` 是生成目录，不要手工改、不要提交（`.gitignore` 已排除）。

`_shared` 模块一览：

| 文件 | 作用 | 能否被测试直接 require |
| --- | --- | --- |
| `constants.js` | 角色/部门/集合/所有状态枚举（唯一来源，宪章 III/VI） | 能 |
| `errors.js` | `CODES` 错误码 + `BizError` + `ok/err/fail` | 能 |
| `permission.js` | 权限矩阵 `MATRIX` + `ACTION_ROLES` + `cropDoc` | 能 |
| `auth.js` | `resolveContext`（openid→成员→角色）+ `isBound` | 能 |
| `audit.js` | `writeAudit`（审计只追加） | 能 |
| `notify.js` | `writeNotify`（事件+接收人去重） | 能 |
| `token.js` | `hashToken`（SHA-256）+ `newToken` | 能 |
| `initCollections.js` | 集合清单 + 安全规则声明 | 能 |
| `dispatch.js` | 纯 action 分发 `runAction`（前置鉴权） | 能 |
| `db.js` | 真实 wx 数据库 + `makeStore`（依赖 wx-server-sdk） | **不能** |
| `serve.js` | 生产入口 `makeMain`（依赖 db.js→wx-server-sdk） | **不能** |

标注「不能」的两个模块只用于生产部署，测试通过「dispatch + fake-store」绕过它们。

---

## 5. store 接口约定

业务层只依赖统一 store 接口，方便测试时用内存实现替换（宪章 VII）。真实实现见 `db.js` 的 `makeStore`，
测试替身见 `tests/helpers/fake-store.js` 的 `FakeStore`。

```js
store.get(name, id)            // 按 id 取单文档，不存在返回 null
store.find(name, query)        // 条件查询，返回文档数组
store.findOne(name, query)     // 条件取第一条，不存在返回 null
store.insert(name, doc)        // 新增，自动补 createdAt/updatedAt，返回带 _id 的文档
store.update(name, id, patch)  // 按 id 更新，自动补 updatedAt
store.updateWhere(name, q, p)  // 条件原子更新，返回受影响条数（并发关键）
store.runTransaction(fn)       // 事务：fn(事务store)，提交后可见
```

**并发一致性规则（NFR-002/003/004）**：一次性凭证绑定、并发认领、自动关闭必须用
`runTransaction` + `updateWhere` 条件原子更新实现「可信服务唯一受理顺序」，不得用「先查后写」的非原子做法。
具体做法参照 `auth/logic.js` 的 `bindInvitation`：事务内先校验，再用 `updateWhere({_id, status: UNUSED}, {status: USED})`
原子消耗，返回 0 表示已被并发占用。

---

## 6. 鉴权与权限规范（NFR-001、宪章 IV）

### 6.1 分发前统一鉴权

`dispatch.js` 的 `runAction` 在进入业务 handler 前完成：

1. 对非开放 action，`resolveContext(store, openid)` 解析出 `ctx = { openid, memberId, member, roles, binding }`。
2. `canAccessAction(ctx.roles, action)` 校验角色，不通过抛 `AUTH_DENIED`。

角色不支持跨部门越权，兼任角色合并显式权限（`canAccessAction` 任一角色命中即通过；`getVisibleFields` 取最大可见）。

### 6.2 开放 action（无需登录）

`OPEN_ACTIONS` 白名单在 `dispatch.js`，目前只有：

```js
['auth.login', 'auth.bindInvitation', 'config.initFirstAdmin']
```

除这些以外，任何新 action 默认都需要鉴权；**新增业务 action 时必须在 `permission.js` 的 `ACTION_ROLES`
登记允许角色，否则一律拒绝**（钟馗不登记就等于无权限）。

### 6.3 返回数据的字段裁剪

对外返回前用 `cropDoc(roles, objectType, doc)` 按权限矩阵裁剪，未授权对象返回 `null`。
权限矩阵在 `permission.js` 的 `MATRIX`：`'*'` 全字段、`[..]` 白名单、`{ minus: [..] }` 除指定字段外全可见、`null` 无访问。

**牢记（CL-010/CL-013）**：单一管理员不自动获得业务数据读取权；原始素材位置字段
（`content.location / content.rawUrl / content.storageUrl`）对行政与干事默认隐藏；自审在交付层单独禁止。

---

## 7. 错误码与响应规范（宪章 VI）

错误码集中在 `_shared/errors.js` 的 `CODES`，前缀按域划分：

| 前缀 | 域 |
| --- | --- |
| `AUTH_` | 身份 / 权限 |
| `INV_` | 邀请凭证 |
| `ACT_` | 活动 |
| `TASK_` | 任务 |
| `CLAIM_` | 认领 / 退出 |
| `DEL_` | 交付 / 审核 |
| `CLOSE_` | 关闭 |
| `CONF_` | 配置 |
| `GEN_` | 通用（`GEN_INVALID`/`GEN_CONFLICT`/`GEN_INTERNAL`） |

统一响应：

- 成功：`ok(data)` → `{ ok: true, data }`
- 失败：`err(code, message)` → `{ ok: false, error: { code, message } }`
- 抛出中断：`fail(code, message)`（内部用，入口统一捕获转 err）

前端只依赖稳定的 `code` 做提示，不依赖服务端本地文案。

---

## 8. 审计与通知规范

- **审计（CL-015、NFR-005）**：用 `writeAudit(store, entry)` 只追加，永不改写/删除。
  关键变更要带 `before/after`；重要拒绝也要留痕。调用时传入事务 store 可与业务写入同原子。
- **通知（CL-008）**：用 `writeNotify(store, { eventId, recipients, type, summary })`，
  按 `eventId + recipientId` 去重，重试不产生重复通知。
- **凭证安全（CL-004）**：token 只存 SHA-256 摘要（`hashToken`），明文只在线下交付时出现一次，
  绝不写入数据库或日志。

---

## 9. 数据安全规范

1. **云数据库安全规则**：所有集合的客户端 `read`/`write` 一律为 `false`，只允许云函数（受信服务端）读写，
   禁止小程序客户端直连（S1、NFR-001）。规则声明见 `initCollections.js` 的 `buildSecurityRules()`，
   实际部署时在微信开发者工具控制台按此设置。
2. **凭据不入库不入日志**：邀请 token、微信密钥、本机访问令牌只存本地，不写进可提交文件（`.gitignore` 已排除）。
3. **日志**：生产入口 `serve.js` 只在异常时打印 `action` 与错误信息，不打印 token、openid 等敏感明文。

---

## 10. 测试规范（宪章 VII）

### 10.1 分层

| 目录 | 测什么 | 用什么 |
| --- | --- | --- |
| `tests/unit/` | 纯逻辑（权限矩阵、错误码、口径计算） | 直接 require 纯模块 |
| `tests/contract/` | 云函数 action 契约（含越权拒绝、并发一致性） | `dispatch.runAction(actions, fakeStore, openid, action, payload)` |
| `tests/integration/` | 跨函数事务一致性 | 多个 action 串行 + fake-store |

### 10.2 契约测试写法

绕过 wx-server-sdk，直接注入 `FakeStore`：

```js
const { actions } = require('../../cloudfunctions/auth/logic');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');

const store = new FakeStore({ /* 预置 members/... */ });
const result = await runAction(actions, store, 'openid-1', 'auth.bindInvitation', { token });
```

`FakeStore` 用队列串行执行事务并对快照提交，能复现并发认领、凭证一次性绑定等一致性语义（NFR-003）。

### 10.3 必须覆盖的关键逻辑

并发认领、凭证一次性绑定、自动关闭判定、统计口径等（宪章 VII）必须有测试。**先写测试再写实现（TDD）**。

---

## 11. 编码规范（宪章 VI）

- 统一用 ESLint（`eslint ^8.57.0`）+ Prettier（`prettier ^3.2.5`）。
- 命名：云函数 action 用 camelCase；集合/字段沿用 `data-model.md`；枚举一律从 `constants.js` 引用，禁止在业务代码里写魔法字符串。
- 每个文件顶部注释说明「对应哪些需求编号、做什么」，与原文件风格保持一致。
- 不写无意义注释；只在逻辑不自明处注释「为什么」。

---

## 12. Git 提交规范（宪章 VIII）

- 每个任务或逻辑组完成后提交一次，提交说明关联需求编号，例如：
  `feat(auth): 实现一次性邀请凭证发放与绑定（AUTH-002/003、CL-004）`。
- 不提交：`node_modules/`、`cloudfunctions/*/shared/`（生成物）、`.env*`、密钥、`coverage/`。
- 提交前跑 `npm test` 与 `npm run lint` 确认通过。

---

## 13. 常用命令速查

```powershell
# 同步共享代码到各云函数 shared/
npm run sync:shared

# 运行全部测试（会自动先 sync）
npm test

# 分层测试
npm run test:unit
npm run test:contract
npm run test:integration

# 代码检查与格式检查
npm run lint
npm run format:check

# 环境检查
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-environment.ps1
```

> PowerShell 不支持 `&&` 串联，多条命令请分行或用 `;` 分隔。