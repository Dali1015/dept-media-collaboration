# CR-003 数据模型

## joinApplications

- `_id`：SHA256('join:'+platformOpenid) 前32位。
- `openid`：仅可信上下文提供，不返回给页面。
- `name`：去除首尾空格，1～40字符。
- `requestedDepartment`：office 或 image，仅申请意向。
- `version`：正整数，驳回重提递增，待审重复提交不变。
- `status`：pending / approved / rejected。
- `submittedAt`：服务端时间。
- `decidedAt`、`decidedBy`、`reason`：审批信息；驳回原因1～200字符。
- `memberId`、`department`、`roles`：批准结果；roles 为现有三种业务角色非空去重集合，禁止 admin。
- `linkMode`：new / existing；关联保留原姓名、编号、历史。

无→pending(v1)；pending→approved/rejected；rejected→pending(v+1)。旧资料和决定保存在只追加审计，不公开历史微信身份。

## 原对象与一致性

- members：新成员 active、增加 joinApplicationId，维护 bindingOpenid；已有成员必须 active、未绑定且不是管理员。
- wechatBindings：沿用 bindingId(openid)，含 memberId、openid、active、boundAt、joinApplicationId。
- auditLogs：join_submit / join_approve / join_reject，含轮次和必要前后资料、审批者；不含 openid 或凭证。
- notifications：join_pending 给有效 owner，join_approved 给批准成员，事件键确定性去重。
- 批次1～5，申请 ID 唯一，已有目标 ID 唯一。同轮通过重试直接返回。事务中校验全批，任一失败全部回滚；预查遗留随机绑定并按 ID 重读，确定性绑定和成员文档互斥。
