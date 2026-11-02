# Implementation Plan: 身份与协作分工补全

**Branch**: `codex/004-role-workflow-completion` | **Date**: 2026-11-02 | **Spec**: [spec.md](spec.md)

## Summary
沿用原生小程序与云函数架构，补齐可信会话、能力导航、负责人指导选择、人员分派和通知。保留上一轮 Apple UI 未提交改动。

## Technical Context
- JavaScript / WXML / WXSS；不新增运行时依赖。
- 继续使用原有云开发 store、事务、Jest、ESLint 与格式规范。
- 新增共享 profile 模块、前端 session 守卫和原生自定义 tabBar；成员管理纳入原有页面导航。
- 测试先锁定新规则及上一轮真实复现链路，再改实现，最后执行全量回归与原生编译。

## Constitution Check
范围来自用户当前明确分工，CR002-FR-001—011 均有场景。先规格、设计与任务后编码。服务端每次解析当前身份，前端显隐不是安全边界。不硬编码用户身份，不向云端写测试数据，不改审核链和关闭算法。可选 Git 自动提交钩子不执行，保留变更供审阅。

## Design
1. `_shared/profile.js` 从初始化记录识别唯一所有者，并根据有效角色生成能力。
2. `auth.login/profile` 返回本人资料与能力；旧非所有者 admin 不获得管理员权限；普通接口禁止再创建 admin。
3. `utils/session.js` 包装页面生命周期，首次未知身份才阻塞；登录结果及当前进程内已确认身份复用 30 秒，过期在后台刷新，同一身份请求共享 Promise。离开页面保留内容和输入，仅清除一次性凭证明文；角色/成员改变时清理旧数据。`utils/session-state.js` 只管理会话内存及失效通知，服务调用层遇到明确身份失效时清理缓存，遇到业务权限拒绝时触发当前页后台复核；服务端每次鉴权不变。身份完成和业务数据加载分别显示，不串行挡住整页。
4. `custom-tab-bar/` 按能力显示现有活动、任务、通知、统计和成员页面；管理员进入成员管理，干事进入任务。
5. `activity.selectGuidanceTemplate` 仅负责人可用，事务校验启用模板并设置活动指导。行政写白名单移除指导配置。
6. 任务发布继续调用共享快照生成；显式选择已失效时拒绝，历史只有类型的活动兼容自动匹配，旧快照不回填。
7. `task.list` 添加本人操作能力与关联活动名称，修复成员选择所需安全编号；补充任务用既有任务字段安排。
8. 通知接收人查询放在事务外，事务内使用文档操作写入；不同加入/退出等事件具有不同去重键。

## Project Structure
`cloudfunctions/_shared/{profile,auth,permission,notify,guidanceSnapshot}.js` 与相关业务 action；
`miniprogram/utils/session.js`、`custom-tab-bar/`、现有页面与 services；
`tests/contract/role-workflow.test.js`、`tests/unit/session.test.js` 及受新规则影响的原测试。
