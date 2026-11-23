# Tasks: 轻快精品包（010-quick-delight-pack）

- [x] T001 创建 `specs/010-quick-delight-pack/{spec.md,plan.md,tasks.md}` 并更新 `.specify/feature.json`
- [x] T002 新增 `miniprogram/utils/workflow-kit.js`（排班套餐、手机号提取、分派负荷与撞期计算、7 天群排班播报）
- [x] T003 升级 `miniprogram/custom-tab-bar/index.js` 与 `miniprogram/app.wxss`（Tab 切换触感、再点回顶、抽屉滑入动效与共用样式）
- [x] T004 [P] 升级 `miniprogram/pages/login/login.{wxml,js,wxss}`（双部门职责卡片与绑定码复制）
- [x] T005 [P] 升级 `miniprogram/pages/activities/activity-detail.{wxml,js,wxss}`（对接手机号直拨与复制）
- [x] T006 升级 `miniprogram/pages/tasks/tasks.{wxml,js,wxss}` 与 `miniprogram/pages/activities/activities.{wxml,js}`（分派负荷撞期、排班套餐、本周群播报）
- [x] T007 新增 `tests/unit/workflow-kit.test.js`，检查格式/绑定/权限契约，尝试运行验证命令并输出 `specs/010-quick-delight-pack/verification.md`

## 后续检查与导入

- [x] T008 全量检查，修复播报误包含未承接补充需求的问题并补充回归，修正规范差异。
- [x] T009 固定提交并生成完整性通过的新构建，导入工具并检查页面编译。
- [x] T010 获准后仅同步 13 个云端版本标记，验证工具内登录与新功能；不执行真实批量建草稿或拨号。
- [x] T011 更新验证和交接记录，清理旧构建与临时文件；未上传手机体验版不得标记已上传。
