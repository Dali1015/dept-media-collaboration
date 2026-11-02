# Implementation Plan: 苹果风格界面改版

**Branch**: `codex/003-apple-ui-refresh` | **Date**: 2026-10-31 | **Spec**: [spec.md](spec.md)

## Summary

将 apple-design 的系统字体、语义颜色、8 点间距、圆角和轻量材质适配到原生 WXML/WXSS。统一 11 页，让记录优先可浏览，不修改业务服务或云函数。

## Technical Context

- Language: 沿用 WXML、WXSS、JavaScript；页面业务 JavaScript 保持不变。
- Dependencies: 无新增运行时依赖，使用系统字体与原生导航、输入和选择控件。
- Storage: 无新增数据。
- Testing: 原有 Jest / ESLint、模板样式格式检查、原生编译与隔离截图。
- Platform: 微信原生小程序；浅色默认，语义变量和原生主题支持深色。
- Constraints: 不请求新数据，不改事件参数、条件、字段或状态规则。
- Scope: 11 页、共享样式、原生主题和底部导航图标。

## Constitution Check

- 用户指令已授权设计与实现，UI-001—008 均有验收依据。
- 无影响本轮的未决业务事项，权限与事务规则不属于展示层修改。
- 先建立规格、方案和任务再实施；不增加复刻样式的测试。
- 保留原有未提交品牌资料；可选 Git 自动提交钩子本轮不执行，保留结果供审阅。
- 设计复核：仅改变展示资源，原服务契约不变。

## Design

- `miniprogram/styles/tokens.wxss`：Apple 语义颜色、文字、间距、材质及明暗变量。
- `miniprogram/app.wxss`：共享标题、卡片、分组、列表、表单、状态、空态与按压反馈。
- 页面 WXSS 仅保留不同布局，避免重复覆盖公共颜色。
- 活动、任务先呈现标题、快捷入口与列表，再呈现原录入区域，不删除或折叠操作。
- 保留原生 tabBar 与安全区，增加 PNG 图标，主题文件协调原生导航颜色。
- 无可拖拽手势，不引入 Motion、GSAP 或网页组件；使用即时原生按压反馈，不增加持续动画。
- 截图使用隔离样例，不向真实云端写数据。

## Project Structure

```text
miniprogram/
  app.wxss, app.json, theme.json
  styles/tokens.wxss
  assets/icons/
  pages/ (11 个现有页面的 WXML / WXSS)
specs/003-apple-ui-refresh/
  spec.md, plan.md, research.md, data-model.md, contracts/ui.md
  quickstart.md, tasks.md, verification.md
```

## Complexity Tracking

无新增架构、库、服务或业务数据实体。
