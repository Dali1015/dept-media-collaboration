# Implementation Plan: 轻快精品包（010-quick-delight-pack）

**Branch**: `010-quick-delight-pack` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

## Summary

零云函数改动、全纯前端落地的 7 项顺手度与效率创新升级：
1. 新增 `miniprogram/utils/workflow-kit.js`（4 套排班套餐、手机号提取、候选人负荷与同日撞期评分、7 天群排班播报生成）。
2. 升级 `custom-tab-bar/index.js`（切换轻震动 + 再点当前 Tab 回顶）与 `miniprogram/app.wxss`（柔和抽屉滑入动画及共用负荷/套餐/快捷按钮样式）。
3. 升级 `miniprogram/pages/login/*`（双部门职责卡片 + 绑定码复制）与 `miniprogram/pages/activities/activity-detail.*`（外部对接电话识别直拨与复制）。
4. 升级 `miniprogram/pages/tasks/tasks.*` 与 `miniprogram/pages/activities/activities.*`（分派成员实时负荷与撞期提示、活动排班套餐批量建草稿、本周群播报一键复制），完全保持纯干事与管理员既有契约。
5. 新增 `tests/unit/workflow-kit.test.js`，按 Prettier/ESLint 规范核对并生成 `verification.md`。
