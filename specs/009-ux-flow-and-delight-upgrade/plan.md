# Implementation Plan: 交互顺手度、视觉精修与五大创新体验升级

**Branch**: `009-ux-flow-and-delight-upgrade` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

## Summary

在严格守住原生微信小程序 + 微信云开发技术栈、`cloudfunctions/_shared/permission.js` 权限矩阵及全部既有测试契约的前提下，分两层完成系统性体验跃升：

1. **后端业务信息闭环增强（仅修改 5 个云函数业务 `logic.js`，不触碰 `cloudfunctions/_shared/`）**：
   - `activity/logic.js`：`activity.list` 附带最新审核/变更决定摘要 `latestDecision`。
   - `task/logic.js`：`task.list` 附带活动时间/地点、贡献人数及合规退回原因 `latestReturnReason`。
   - `delivery/logic.js`：异常、审核与老师终审通知 `summary` 补全 `taskName` 与必要退回 `reason`（严格不写 `basis`）。
   - `guidance/logic.js`：`guidance.taskGuidance` 补全活动拍摄重点/影像需求、角色适配的 `viewer` 能力标记与合规退回原因。
   - `stat/logic.js`：`stat.query` 附加近 6 个月 `trend`、`prevMonth` 与严格按当前成员隔离聚合的 `personalArchive`。
2. **纯前端流畅度、视觉精修与五大创新体验（全 11 页面 + 4 个新工具模块 + 全局设计系统）**：
   - 新增 `utils/{haptics,schedule,notice-parser,subscribe}.js`，支撑轻触感反馈、日历排期与撞期雷达、微信通知文本智能拆单、订阅消息安全预留降级口。
   - 调整 `utils/navigation.js`（活动 → 任务 → 通知 → 统计 → 成员，纯管理员首页仍为成员），扩展 `utils/session.js` 支持通知直达退出审批抽屉。
   - 全面升级 `app.wxss` 及 11 个页面：消除 8 处 Editable Modal 与全部原生绿 `<checkbox>` / `⌕` 字符，加入长表单防误触保护、详情页 4 步进度条与底部悬浮操作栏、快捷胶囊与步进器、干事一键贡献并送审、指导调序与删除确认、首屏待办聚合条、日历视图与撞期提醒、粘贴拆单、群招募分享卡、个人影像履历与趋势图表。
   - 明确不实现「暗房拍摄伴侣模式」。

## Technical Context

- **技术栈**：原生微信小程序（WXML / WXSS / JS / JSON）+ Node.js 云函数 `logic.js`，零第三方包引入。
- **权限与安全守则**：
  - 不修改 `cloudfunctions/_shared/`；不调整任何角色能力或字段白名单。
  - 纯干事在 `taskGuidance` 严禁读取 `deliverDeadline` 与 `teacherReviews.basis`；在 `stat.query` 严禁读取他人或全局业务统计。
  - 订阅消息预留口不包含任何真实秘密或生产配置。
- **既有契约保护**：
  - `tests/integration/env-footer-pages.test.js`：5 个 Tab 页的 `.json` 只声明 `env-footer`，`.wxml` 首两行与末尾两行精确匹配原有 `<block>` / `<env-footer />` 结构。
  - `tests/integration/submit-guards.test.js`：`activities` 的 `onSave`、`tasks` 的 `onSaveAndPublish` / `onSave` 保留 `loading="{{saving}}"` 与 `disabled` 绑定及提交期禁关抽屉保护；`admin` 的 `onToggleCreate` 保留 `creating` 保护。
  - `tests/integration/role-pages.test.js`：纯干事打开 `tasks` 页只调用 `['auth.profile', 'task.list']`；保留 `onPickActivity` 等既有测试调用方法名。
  - `tests/contract/member.disable.test.js`：`admin.wxml` `onDisable` 保留 `wx:if="{{item.canDisable}}"`。
  - `tests/contract/task.cancelled-visibility.test.js`：`tasks.wxml` 保留「活动已取消」与「活动已关闭」标记且不出现「活动已结束」。

## Constitution Check

- **I. 规格驱动**：已完成 `spec.md` 与 `checklists/requirements.md`，并确认用户边界决定（A1/A2/A3），无未解决阻塞项。
- **II. 需求编号与可验证验收**：`FR-001`~`FR-012` 均映射至具体后端/前端模块与自动化测试断言。
- **III. 模块化、低耦合**：日历/撞期、文本拆单、触感、订阅消息分别封装为纯函数模块，与页面解耦并可独立单测。
- **IV. 权限隔离与数据安全**：所有增量字段在云函数服务端裁剪；干事视角绝不越权返回敏感字段。
- **V. 审计与异常处理**：核心写入事务与重试复用记忆（`tasks.js` `retryDraft`、`activities.js` `editingId` 接续提交）保持完好；表单错误显式反馈。
- **VI. 代码规范**：遵循 Prettier（2 空格、单引号、分号、无尾逗号、100 列宽）与 ESLint（无未用变量）。
- **VII. 自动化测试**：更新 `tests/unit/session.test.js`，新增 `tests/unit/ux-helpers.test.js` 与 `tests/contract/ux-enhancements.test.js`。
- **VIII / X. 变更边界与诚实报告**：不构建、不部署、不伪造终端执行结果；对无法调用终端的环境阻断如实记录并做全量静态自检。

## Affected Files

- 规格文档：`specs/009-ux-flow-and-delight-upgrade/*`、`.specify/feature.json`
- 云函数逻辑：`cloudfunctions/{activity,task,delivery,guidance,stat}/logic.js`
- 前端公共工具与导航：`miniprogram/utils/{haptics,schedule,notice-parser,subscribe,navigation,session}.js`
- 全局样式：`miniprogram/app.wxss`、`miniprogram/styles/tokens.wxss`
- 全部 11 个页面：`miniprogram/pages/{login,activities,review,tasks,guidance,delivery,notifications,statistics,admin}/*`
- 自动化测试：`tests/unit/session.test.js`、`tests/unit/ux-helpers.test.js`、`tests/contract/ux-enhancements.test.js`

## 后续集成范围

用户 2026-11-23 要求检查 Antigravity 改动并更新到开发者工具。先完成源码回归、单独提交与固定构建；生产云端需针对具体构建明确批准后，才增量更新 activity/task/delivery/guidance/stat 的 logic.js 与全部函数版本标记。仅同步版本标记不能带来本批新增字段；不将本机运行描述为手机体验版已上传。

本轮静态复核沿用 008 已实测的微信默认按钮宽度兼容处理：日历翻月、名额步进按钮使用父类限定选择器与固定 flex/max-width，防止默认 184px 宽度挤压月标题或输入框。
