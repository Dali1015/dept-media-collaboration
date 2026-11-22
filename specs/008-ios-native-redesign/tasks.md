# Tasks: iOS 原生风格前端界面与信息架构重构

**Input**: [spec.md](./spec.md) & [plan.md](./plan.md)

## Phase 1: 图标资源与设计令牌底座

- [x] T001 重绘 `assets/ui-icons/` 全部 8 枚 SF Symbols 风格双色分层 SVG 源图标，并生成 `miniprogram/assets/icons/` 对应高清透明 PNG（含 `members-active.png`）
- [x] T002 升级 `miniprogram/styles/tokens.wxss` 与 `miniprogram/theme.json` 为 Apple Titanium & Mist 低饱和浅/深色令牌及四层字体变量，同步 `miniprogram/app.json` 的 `members` 选中图标路径
- [x] T003 重构 `miniprogram/app.wxss` 为无框 Inset Grouped 分组体系、四层字体工具类、柔色胶囊、Apple 分段控、无框搜索栏、统一 iOS Bottom Sheet 与无障碍降级规则
- [x] T004 升级 `miniprogram/custom-tab-bar/index.{wxml,wxss}` 为悬浮胶囊毛玻璃底栏，并协调 `miniprogram/components/env-footer/index.wxss`

## Phase 2: 核心高频页面重构（US2）

- [x] T005 重构 `miniprogram/pages/tasks/tasks.{js,wxml,wxss}`：负责人点进活动后隐藏外层活动列表进入聚焦工作区，新建/编辑任务移入 iOS Bottom Sheet，保持所有原有事件、测试契约与干事视图升级
- [x] T006 重构 `miniprogram/pages/activities/activities.{wxml,wxss}`：顶部审核/成员入口升级为低饱和摘要磁贴、分组列表与 iOS Sheet
- [x] T007 重构 `miniprogram/pages/admin/admin.{js,wxml,wxss}`：无待审申请收束为紧凑状态条，「预建成员档案」移至右上角触发底部 Sheet，通讯录柔彩头像分组列表

## Phase 3: 其余 8 个页面全面统一（US1 & US3）

- [x] T008 重构 `miniprogram/pages/login/login.{wxml,wxss}`（品牌取景框图标 + 衬线标语 + Inset Grouped 表单）
- [x] T009 重构 `miniprogram/pages/activities/activity-detail.{wxml,wxss}` 与 `miniprogram/pages/tasks/task-detail.{wxml,wxss}`（分组键值表 + 画廊样片 + 圆形提醒事项自查清单）
- [x] T010 重构 `miniprogram/pages/notifications/notifications.{wxml,wxss}`（左侧未读蓝点 + Mono 时间对齐 + 柔色图标）与 `miniprogram/pages/statistics/statistics.{wxml,wxss}`（Hero 完成率卡 + Rounded 大数字 + 2×2 Bento 指标格）
- [x] T011 重构 `miniprogram/pages/delivery/delivery.{wxml,wxss}`、`miniprogram/pages/review/review.{wxml,wxss}` 与 `miniprogram/pages/guidance/guidance.{wxml,wxss}`

## Phase 4: 本地自动化验证与收尾

- [x] T012 运行全量 Jest 测试（54 套件 / 700 项通过）、ESLint（0 错误）与 Prettier 格式检查（全部通过）；未生成 Production 构建、未上传发布

## Phase 5: 用户后续授权的检查与集成

- [x] T013 检查事件与权限条件，修复任务/成员 Sheet 在提交中可被关闭重置的问题，补充异步提交回归（FR-006/007）。
- [x] T014 全量离线检查通过后，单独提交前端、图标及 008 文档到 main；保留其他整理改动。
- [x] T015 生成固定构建并验证完整性，仅同步现有云函数构建元数据以满足严格握手，开发者工具使用同一新构建。
- [x] T016 开发者工具编译、登录、主要 Tab 与 Sheet 视觉复核，记录实测范围并清理旧构建和临时下载；不标记真机验收或正式版已发布。

- [x] T017 工具实测发现自定义底栏覆盖 Sheet 提交按钮，提升遮罩层级至原生自定义底栏之上并约束关闭按钮宽度；重新构建复核（FR-002/003/004）。

- [x] T018 统计页实测月份按钮受默认宽度影响、双列卡片因 rpx 舍入换行；增加按钮选择器优先级及 flex 约束、卡片留足舍入余量，重新核对真实渲染（FR-005）。

执行记录：初始整合提交 026f6c2 已从 008 分支快进合并到 main；视觉修复为 14cad83（抽屉层级）及 4b2823b（统计布局）。最终构建与工具复核范围见 verification.md；结果文档提交不改变该构建的源码版本。
