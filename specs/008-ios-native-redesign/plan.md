# Implementation Plan: iOS 原生风格前端界面与信息架构重构

**Branch**: `008-ios-native-redesign` | **Date**: 2026-11-22 | **Spec**: [spec.md](./spec.md)

## Summary

在严格保持后端云函数、数据库集合、权限隔离和全部 54 套件自动化测试契约零变更的前提下，将小程序全部 11 个页面、自定义底部导航栏和全套 8 组图标升级为 **Apple Titanium & Mist（钛雾低饱和）iOS 原生风格**：

1. **低饱和协调色系 + 四层原生字体体系**：替换原高饱和强调色与单一字体处理，构建浅色钛雾白（`#F3F4F6` / `#FFFFFF` / 深海雾蓝 `#335C81` / 鼠尾草绿 `#3D705C` / 暖陶琥珀 `#9A6A32` / 绯雾砖红 `#A64B52` / 灰薰石板 `#595885`）与深色石墨黑（`#0F1115` / `#181B21`）双主题，以及 Editorial / Display / Rounded / Mono 四层字体角色。
2. **悬浮胶囊毛玻璃底栏 + 全套双色分层图标重绘**：将 `custom-tab-bar` 升级为居中悬浮毛玻璃胶囊，重绘 `assets/ui-icons/*.svg` 8 组 SF Symbols 风格双色分层矢量源图并生成高清 PNG（含 `members-active.png`）。
3. **信息架构与交互重构**：
   - 任务页（负责人）：选择活动后收起外层活动列表进入聚焦工作区，新建/编辑任务表单收纳进底部 iOS Sheet（新增轻量纯 UI 开关 `taskFormOpen`、`onOpenTaskForm`、`onCloseTaskForm`，保留 `onSave` / `onSaveAndPublish` / `onSaveDraftEdit` 完整逻辑与防连点属性）。
   - 成员管理页：无待审申请时紧凑展示状态条，「预建成员档案」移至右上角 `+ 预建档案` 触发底部 Sheet（复用 `showCreate` / `onToggleCreate`，建档成功后自动收起）。
   - 活动页：审核与成员快捷入口升级为 2 列低饱和摘要磁贴。
   - 其余 8 页（登录、活动详情、任务详情、通知、统计、成果交付、审核工作台、拍摄指导）全面统一为 Inset Grouped 分组列表、画廊样片卡片、圆形提醒事项自查清单、左侧未读蓝点与 Apple 健康风格指标卡片。

## Technical Context

- **技术栈**：原生微信小程序（WXML / WXSS / JS / JSON），零新增前端框架或第三方依赖。
- **测试契约保护**：
  - `tests/unit/page-bindings.test.js`：所有 `bind*` / `catch*` 对应页面 JS 方法必须存在。
  - `tests/integration/env-footer-pages.test.js`：5 个 Tab 页的 WXML 第 1～2 行及 `</block>` 前两行必须精确匹配 `<block wx:if="{{sessionReady && accessAllowed}}">` → `  <view class="page">` → `    <env-footer />` → `  </view>` → `</block>`。
  - `tests/integration/submit-guards.test.js`：`activities` 的 `onSave` 与 `tasks` 的 `onSaveAndPublish` / `onSave` 按钮保留 `loading="{{saving}}"` 与含 `saving` 的 `disabled`。
  - `tests/contract/member.disable.test.js`：`admin.wxml` 的 `onDisable` 按钮保留 `wx:if="{{item.canDisable}}"`。
  - `tests/contract/task.cancelled-visibility.test.js`：`tasks.wxml` 保留 `badge-cancelled`「活动已取消」与 `badge-closed`「活动已关闭」，不使用「活动已结束」。
- **本轮验证方式**：在本地运行 Jest 全量测试（54 套件）、ESLint 与 Prettier 格式检查；本轮不生成 Production 构建、不上传小程序、不改动云端。

## Affected Files

- 图标源文件与产物：`assets/ui-icons/*.svg`、`miniprogram/assets/icons/*.png`（新增 `members-active.png`）
- 公共设计系统：`miniprogram/styles/tokens.wxss`、`miniprogram/theme.json`、`miniprogram/app.json`、`miniprogram/app.wxss`
- 导航与页脚组件：`miniprogram/custom-tab-bar/index.{wxml,wxss}`、`miniprogram/components/env-footer/index.wxss`
- 全部 11 个页面：
  - `miniprogram/pages/login/login.{wxml,wxss}`
  - `miniprogram/pages/activities/activities.{wxml,wxss}`、`activity-detail.{wxml,wxss}`
  - `miniprogram/pages/tasks/tasks.{wxml,wxss,js}`、`task-detail.{wxml,wxss}`
  - `miniprogram/pages/notifications/notifications.{wxml,wxss}`
  - `miniprogram/pages/statistics/statistics.{wxml,wxss}`
  - `miniprogram/pages/admin/admin.{wxml,wxss,js}`
  - `miniprogram/pages/delivery/delivery.{wxml,wxss}`
  - `miniprogram/pages/review/review.{wxml,wxss}`
  - `miniprogram/pages/guidance/guidance.{wxml,wxss}`

## 后续集成范围（2026-11-22）

按用户后续授权复核并合并前端到 main，执行本地全量检查及开发者工具编译、主要 Tab 与表单视觉复核。新增任务/成员 Sheet 的开关须在 saving/creating 时拒绝，提交按钮同时禁用；补充模拟请求进行中的回归测试。新构建采用当前提交，握手严格比较 sourceVersion，因此需从新构建仅增量更新 13 个现有函数 shared/build-target.json，之后下载核对；不改云函数业务源码，不重建集合，不执行业务写入验收，不上传小程序正式版。

工具内视觉复核补充：原 Sheet 的 z-index=900 低于开发者工具自定义底栏宿主；遮罩使用 10000，关闭按钮显式 width:auto、flex-shrink:0，避免遮盖提交和挤压标题。

统计页工具实测补充：月份按钮实算宽度 184px，月份 picker 被挤至 0；使用 .month-bar .month-nav-btn 提升优先级并固定 flex-basis/max-width。390px 模拟器上指标容器 358px，两张卡片 175px 加 9px 间隙超出 1px；将 basis 调整为 calc(50% - 12rpx)，保留舍入余量并允许均分伸展。
