# CR-003 实施方案

分支：`codex/005-member-join-approval`；日期：2026-11-02；依据：[spec.md](spec.md)。

## Summary

复用现有微信身份与唯一管理员权限，auth 增加申请、整批批准、驳回操作；登录页默认申请，成员管理页默认审核队列。批准事务维护申请、成员和确定性微信绑定文档，兼容旧邀请绑定。

## Technical Context

- 语言：现有 JavaScript CommonJS、WXML、WXSS；平台：原生微信小程序 + 微信云开发。
- 依赖：沿用锁定的 wx-server-sdk、Jest、ESLint、Prettier，不新增运行时依赖。
- 存储：增加 joinApplications，客户端权限 ADMINONLY；只经云函数访问。
- 测试：契约权限/并发测试、真实页面集成测试、既有全量回归、模板编译及浏览器布局预览。
- 规模：中心内部成员，同批最多5份；不承诺未测量的线上延迟或并发。
- 约束：事务仅支持 doc 操作。事务外查绑定，内按 ID 重读。绑定均争用确定性 bindingId 和成员文档。

## Constitution Check

设计前后均通过：I/IX 已授权范围先写规格与设计；II 验收关联 CR003-FR-001～009；III auth/join.js 独立申请逻辑；IV 平台身份和唯一管理员；V 写入和审计同事务；VI 沿用规范；VII 先写关键测试；VIII 分支与 PR；X 按用户授权建议收敛，无阻塞澄清。

## Project Structure

- cloudfunctions/auth/join.js：状态与批准事务；auth/logic.js 合并 action、登录返回本人申请。
- cloudfunctions/_shared/：ID、集合、权限、开放 action；audit/logic.js 隔离 join_ 审计。
- miniprogram/services/auth.js：调用契约。
- miniprogram/pages/login/：申请、待审、驳回、折叠旧凭证入口。
- miniprogram/pages/admin/：审核队列、批量分配、显式关联。
- tests/contract/join-approval.test.js、tests/integration/join-pages.test.js：契约、并发、页面。
- specs/005-member-join-approval/：规格、设计、任务、验收记录。

## 一致性与发布

申请 ID 按平台 openid 派生；驳回重提递增轮次，历史保留审计。提交不创建成员。批准携带 version；关联已有档案保留姓名、编号和历史，更新审核部门角色。新成员 ID 由申请 ID 派生。所有对外返回白名单字段，隐藏 openid。

申请/批准使用事务；批准预查遗留绑定并在事务内重读，拒绝已绑定/停用/管理员目标。同轮已通过重试只返回结果，不恢复停用账号。审计 join_ 仅安全管理员可见。

已有环境新增 ADMINONLY 集合后部署，不重跑首位管理员初始化。本次不部署云环境。共享文件先同步，受影响云函数和小程序同版发布。

## Complexity Tracking

无宪章例外；无新框架、服务、后台队列或批量部分成功机制。
