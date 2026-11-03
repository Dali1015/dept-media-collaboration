# 006 上线步骤（Production，单页）

> 只写步骤，不代表授权；每一步由 PM/Nywa 另行批准后人工执行。本仓库代码与本文档**不执行任何云命令**。
> PM 11-03：不建 Test，允许只登记 Production；Production 接受正式版/体验版/开发版；其余保护（占位值拒绝、verified、结构化批准、build-target.json）保留。
> PM 11-03（第二批）：build:prod 自动生成产物内 `project.config.json`；joinApplications 建 `status` 单字段索引；只导出数据库、不备份云存储；登记实际值在上线前只读盘点中查出再填。
> 标记：☁️读 = 碰云（只读）；☁️写 = 碰云（写入）；💻 = 仅本地。

## 0. 前置条件（💻）

- `main` 已包含要上线的全部提交；`npm test` 全绿。
- `miniprogram/`、`cloudfunctions/`、`infrastructure/` 无未提交改动（`build:prod` 会检查，有改动即拒绝）。
- 本机有 Node（与 `npm test` 相同版本）和微信开发者工具；不需要也不使用 CloudBase CLI。

## 1. 本地 Production 登记文件（💻，不进 Git）

1. 从模板复制：`config/environments.example.json` → `config/environments.local.json`。
   - 该路径已在 `.gitignore`（`config/environments.local.json`），`git status` 中不得出现；绝不 `git add`。
2. 填写：
   - `development.cloudEnvId` 保持 `""`。
   - **删除整个 `test` 段**（不建 Test）。若保留则必须是真实且已核实的值，否则整份登记被拒绝。
   - `production.cloudEnvId`：`dept-media-collaboration-d063585`。
   - `production.appId`：`wxc415e05d82b87d26`（取本机 `project.config.json` 的 `appid`；**已确认（Nywa 11-03，开发者工具「详情」核对）**）。不要读取 `project.private.config.json`。`build:prod` 会核对本机 `project.config.json` 的 `appid` 与此值一致，不一致即拒绝。
   - `production.region`、`production.storageResourceIds`：在**上线前只读盘点**（☁️读，云开发控制台查看环境概览与云存储）中查出实际值再填。不要猜，占位值会被拒绝。
   - `production.ownershipEvidence`：写「Nywa 确认 + 日期」，如 `Nywa 确认 2026-11-xx`（日期填 Nywa 实际确认当天）。
   - `production.allowedChannels`：`["release","trial","develop"]`（顺序不限）。
   - `production.credentialReference`：只写 `devtools-login`（引用名只允许英文字母、数字和 `_.:/-`，中文会被拒绝；PM 11-03 决定不放宽该校验）。
   - 只写环境 ID、AppID、地域、存储资源 ID、归属证据引用。不得写 AppSecret、密钥、令牌或任何云端环境变量的值（登记和产物都会扫描秘密字段，命中即拒绝）。
   - 字符串 `"undefined"`、`"null"`、`"local"`、`"unknown"` 以及模板字样（`<...>`、`your-`、`xxx`、`TODO`、`example` 等）一律视为无效。
3. `production.verificationState` 先保持 `"pending"`。**上线前必须**由 PM 与 Nywa 核对上述各值属实后，手工改为 `"verified"`。未改时 `build:prod` 会拒绝。

## 2. 生成 Production 产物（💻）

```
npm run build:prod
```

上线当天只跑这一条，它固定执行以下步骤：

1. 读取并校验 `config/environments.local.json`：占位或无效值拒绝；`production` 未 `verified` 也拒绝。
2. 要求源码无未提交改动。
3. 生成 `sourceVersion` = 当前 HEAD 完整 commit，`releaseId` = `prod-<本地时间>-<短commit>`。
4. 读取本机仓库根 `project.config.json`（只读这一个，不读 `project.private.config.json`）：`appid` 缺失、为 `touristappid` 或与登记 `production.appId` 不一致即拒绝。
5. 调用 `scripts/build-environment.js` 构建，并在产物根生成 `project.config.json`（`miniprogramRoot` = `miniprogram/`、`cloudfunctionRoot` = `cloudfunctions/`、`appid` = 登记 AppID，其余仅保留 `compileType`、`projectname`、`libVersion`、`setting`、`condition`），计入 `manifest.json` 哈希。

产物位置：`build/production/<releaseId>/`（`build/` 已被 Git 忽略；目录已存在即拒绝，产物不可覆盖）。

- `cloudfunctions/<13 个函数>/shared/build-target.json`：云函数据此核验请求环境。没有这个文件或内容无效时，函数拒绝一切请求，所以**只能上传产物里的云函数，不能上传源码目录**。
- `miniprogram/utils/build-target.js`：小程序启动锁定 Production 目标。
- `project.config.json`：开发者工具导入用，自动生成，无需手工新建或修改。
- `manifest.json`：文件哈希、`artifactHash`、`sourceVersion`、`targetEnvId`。

命令输出 JSON（`outDir`、`artifactHash`、`sourceVersion`、`targetEnvId`）。请记录 `artifactHash`，供回退和核对使用。

上传前可选做一次离线复核（💻）：

```
node -e "require('./scripts/build-environment').verifyArtifact(process.argv[1])" build/production/<releaseId>
```

## 3. 上线前导出一次数据（☁️读）

- 在云开发控制台 → 数据库，逐个导出现有全部集合（JSON），保存到仓库外的受控位置，并记录导出时间。
- 只导出，不清理、不修改、不回档。
- **只导出数据库，不备份云存储**（PM 11-03：本次上线不动云存储文件）。

## 4. 建 joinApplications 集合（☁️写，**必做**，在第 6 步部署云函数之前）

依据：005 `quickstart.md` 第 1 步、`data-model.md`；`infrastructure/cloud-resources.json`；代码 `cloudfunctions/auth/join.js`、`auth/logic.js`。

- **必须在部署云函数之前手工创建**，不能依赖云函数首次写入时自动创建（F2）。`auth` 的申请、审核、绑定在事务内读写该集合，集合不存在时请求会失败。
- 操作：云开发控制台 → 数据库 → 新建集合 `joinApplications`。
- 权限：设为客户端不可读写（005：ADMINONLY；资源清单：`read:false, write:false`），只经云函数访问。
- 文档字段（由云函数写入，无需手工建字段）：
  - `_id`：`SHA256('join:'+openid)` 前 32 位
  - `openid`
  - `name`
  - `requestedDepartment`
  - `version`
  - `status`：`pending`、`approved` 或 `rejected`
  - `submittedAt`、`decidedAt`、`decidedBy`、`reason`
  - `memberId`、`department`、`roles`
  - `linkMode`
- 索引：
  - 005 未规定索引；资源清单为 `indexes: []`。按 `_id` 读写不需要另建索引。
  - 代码对该集合唯一的条件查询是 `status = 'pending'`（`auth/join.js` 审核队列）。
  - **PM 11-03 决定：建 `status` 单字段索引（升序，非唯一）**，在本步建集合后立即完成：控制台 → 数据库 → `joinApplications` → 索引管理 → 新建索引，字段 `status`。
- 建完后核对（含 `status` 索引已存在）：
  - 控制台中 20 个集合齐全（清单见 `cloudfunctions/_shared/constants.js` 的 `COLLECTIONS`；handover 记载 Production 有 19 个，缺的应正是 `joinApplications`）。
  - 每个集合的权限都是客户端不可读写。
  - 缺少的其他集合同样手工补建；如有缺失，先报 PM 再继续。
- 不运行 `config.initFirstAdmin`，不 seed，不清理。

## 5. 用微信开发者工具准备上传目录（💻）

部署执行适配器未启用（TV-02），云函数和小程序都用微信开发者工具人工上传。两者都从**同一个上传目录**进行：

1. 把整个 `build/production/<releaseId>/` **复制**到仓库外，例如 `D:\upload\<releaseId>\`。
   - 不要直接打开产物目录，因为开发者工具会在项目根写入配置和 `project.private.config.json`，而产物不可修改。
   - 也不要打开仓库根目录：那里的 `cloudfunctions/` 是源码，没有 `build-target.json`。
2. 上传目录根已有 `build:prod` 生成的 `project.config.json`，无需手工新建或修改（改了会与 `manifest.json` 不符）。
3. 开发者工具 →「导入项目」→ 目录选 `D:\upload\<releaseId>\`，AppID 同上。
4. 导入后核对目录结构：
   - `cloudfunctions/<fn>/shared/build-target.json` 存在，其中 `targetEnvId` 为 `dept-media-collaboration-d063585`
   - `miniprogram/utils/build-target.js` 存在
5. 不要在该目录里编辑或格式化任何文件。改了内容会与 `manifest.json` 哈希不符，需要重新执行 `build:prod`。

## 6. 部署 13 个云函数（☁️写）

1. 在资源管理器中右键 `cloudfunctions` 目录 →「当前环境」，选 `dept-media-collaboration-d063585`。目录名旁显示的环境必须是它。
2. 按以下顺序，在 `D:\upload\<releaseId>\cloudfunctions\<函数名>` **目录上右键** →「上传并部署：云端安装依赖（不上传 node_modules）」：
   1. `auth`、`audit`（005 加入审批）
   2. `config`
   3. 其余 10 个：activity、claim、close、delivery、guidance、member、notify、stat、supplement、task
3. 每个函数都要等到提示部署成功，再部署下一个。13 个函数应连续完成，不留混合版本。
4. 不修改函数的环境变量、触发器、超时和内存（资源清单 `preserve`）。
5. 不要在云函数上使用「本地调试」或「云端测试」，以免调用写入真实数据。

## 7. 上传小程序（☁️写，在第 6 步全部完成之后）

1. 在同一项目中点击工具栏「上传」。上传的是上传目录里的 `miniprogram/`，即产物版本，其中已锁定 Production。
   - 版本号自定，备注写 `releaseId` 和 `artifactHash`。
2. 在小程序管理后台把该版本设为**体验版**，真机自测：
   - **先核对探针返回的环境 ID 是 Production**：小程序首个业务调用前会调用 `config.environmentInfo`（纯元数据探针，只读）。页面不显示该返回值：用开发者工具对同一上传目录（即本次产物）点「真机调试」，在手机上打开后，在调试器中查看该调用的返回，`actualEnvId` 与 `buildTargetEnvId` 都必须是 `dept-media-collaboration-d063585`。不是、或页面提示「运行环境校验未通过」，立即停止自测，按第 8 步处理。
   - 自测步骤与清理口径**直接按测试提供的真机验收清单 v3**执行（仓库内无该清单；测试数据按清单的清理条目处理：「【测试】上线验收」活动验收后取消并保留为「已取消」），本文档不另写一份。
3. 自测通过后提交审核；审核通过后发布正式版。
4. 第 6 步完成后紧接着完成本步（上传并提交小程序），尽量缩短新云函数与旧版小程序并存的时间。**并存期间不对外通知使用**，正式版发布后再通知。

**整体顺序**：1 登记 → 2 `build:prod` → 3 导出数据库 → 4 建集合及 `status` 索引 → 5 准备上传目录 → 6 云函数（auth、audit → config → 其余）→ 7 小程序（体验版 → 审核 → 正式版）。

## 8. 回退

- **小程序（☁️写）**：在小程序管理后台“版本回退”到上一正式版。体验版无需回退。
- **云函数（☁️写）**：
  - 按第 5、6 步的方式重新上传 13 个函数。
  - 若回到 006 之后的版本，用该 commit 执行 `npm run build:prod` 生成的产物。
  - 若回到 006 之前（handover 记载约 10-31 的 001+002），用该 commit 的源码目录，并按当时方式先同步 `_shared`（`node scripts/sync-shared.js`）。候选 commit（离线从 git 历史判断，**待盘点确认**：需在上线前只读盘点中与 Production 当前云函数/开发版核对）：
    1. `59fa03b`（2026-10-31 22:07，docs(handover)）：首选。001+002 合入 `main` 后、11-02 PR #1 之前的最后一个提交（PR #1 合并提交 `d094fda` 的第一父提交）；handover 记载的 Production 状态（19 集合、13 函数、开发版 1.0.0）以此为准。
    2. `f3e05e5`（2026-10-30 14:54，feat(config) 首次受控初始化时自动创建缺失集合）：10-31 前最后一个改动 `cloudfunctions/`、`miniprogram/` 的提交；与 `59fa03b` 的代码目录完全相同（之后只有文档提交），二者择一即可。
    - 不选 `6ed5afe`/`8358115`：它们含 11-02 之后的 PR #1～#3（含 005 joinApplications）和 CR-004，不是 001+002 版本。
    - 注意：回到该版本后小程序会失去 005 加入申请功能；`joinApplications` 集合和数据保留不删。
  - 前后端须一起回到一致的旧版。
- **数据**：
  - 保留 `joinApplications` 集合和全部历史；不通过删除成员或绑定来回退（005 quickstart）。
  - 第 3 步的导出只在数据损坏时、经 PM 批准后才用于恢复。本文档不包含回档或导入操作。
- **登记和产物（💻）**：保留 `build/production/<releaseId>/`，不删除、不覆盖。
