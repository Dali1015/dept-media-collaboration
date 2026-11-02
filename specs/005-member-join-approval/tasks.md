# CR-003 实施任务

依据 spec.md、plan.md、data-model.md、contracts/auth.md；关键逻辑测试由宪章 VII 和本规格要求。

## Phase 1 准备

- [x] T001 在 specs/005-member-join-approval/ 建立规格、设计、契约和检查清单

## Phase 2 基础

- [x] T002 在 tests/contract/join-approval.test.js 先建立权限、本人隔离、轮次和绑定竞争测试并观察失败
- [x] T003 更新 cloudfunctions/_shared/{constants,ids,errors,dispatch,permission}.js 的集合、ID、错误和权限

## Phase 3 US1（CR003-FR-001～003）

- [x] T004 [US1] 在 cloudfunctions/auth/join.js 实现姓名1～40、部门 office/image 校验、幂等提交及驳回重提；在 auth/logic.js 返回本人申请
- [x] T005 [US1] 在 miniprogram/services/auth.js 与 pages/login/ 实现申请、待审、驳回和刷新；保留旧凭证折叠入口
- [x] T006 [US1] 在 tests/integration/join-pages.test.js 验证实际申请页面提交及状态恢复

独立验收：申请不建档、不授予业务权限，仅本人能查看结果。

## Phase 4 US2（CR003-FR-004～006、008）

- [x] T007 [US2] 在 cloudfunctions/auth/join.js 实现管理员批准/驳回，原因1～200，业务角色非空且禁止 admin，关联目标须有效未绑定非管理员
- [x] T008 [US2] 在 cloudfunctions/audit/logic.js 和 auth/join.js 实现 join_ 安全审计、唯一管理员通知和批准成员通知
- [x] T009 [US2] 在 miniprogram/pages/admin/ 实现审核队列、身份选择、显式已有档案关联，保留成员维护
- [x] T010 [US2] 在 tests/integration/join-pages.test.js 验证批准后按权限进入首页、驳回和已有档案选择

独立验收：唯一管理员批准后自动绑定；成员历史和安全边界不变。

## Phase 5 US3（CR003-FR-007、009）

- [x] T011 [US3] 在 cloudfunctions/auth/join.js 实现1～5份原子批准、同轮幂等和遗留绑定并发保护
- [x] T012 [US3] 在 miniprogram/pages/admin/ 实现多选与整批分配、关联选择、明确失败提示
- [x] T013 [US3] 在 tests/contract/join-approval.test.js 验证批量回滚、旧凭证竞争、停用、同档案争用及重试

独立验收：同批全成或全败；无双绑；旧凭证和原业务测试通过。

## Phase 6 交付

- [x] T014 执行全量测试、静态检查、模板编译和布局检查，在 specs/005-member-join-approval/verification.md 记录真实证据和未验证项
- [x] T015 同步 docs/ 与原身份规格的 CR-003 覆盖说明，完成规格/方案/任务/代码一致性复核
- [x] T016 检查无敏感配置，Git 提交、推送、PR 审核并合并，保持工作区干净

## 依赖与策略

T001→T002→T003→US1→US2→US3→交付。先完成功能链，再扩展批量并验证冲突。US1登录布局与后端测试、US2审计与管理页布局可独立并行检查；当前单代理顺序执行，不额外创建代理。全部16项有路径，10项归属于故事（US1三项、US2四项、US3三项），基础与交付六项。

## 实现前一致性检查

2026-11-02：9项需求均映射故事、任务和验收；审批权与唯一管理员一致；新旧绑定共用互斥文档；停用不自动恢复；业务流程不扩展。无阻塞问题。可选 Git 阶段钩子按项目关闭自动提交的配置略过，最终交付统一提交。
