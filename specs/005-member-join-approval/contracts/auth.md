# CR-003 auth 契约

沿用现有 `{ok,data}` / `{ok:false,error:{code,message}}`；微信身份只取平台上下文。

| action | 权限 | 输入 | data |
| --- | --- | --- | --- |
| auth.login | 微信本人 | 无 | 原 bound/profile/disabled；未绑定新增本人 application 或 null，保留旧 bindCode |
| auth.submitJoinApplication | 未绑定微信本人 | name、requestedDepartment | application 白名单 |
| auth.listJoinApplications | 唯一管理员 | 无 | items：pending，按时间排序，隐藏 openid；unboundMembers：可关联档案白名单 |
| auth.approveJoinApplications | 唯一管理员 | items:[{applicationId,version,existingMemberId?}]、department、roles | items:[{applicationId,memberId,status:'approved'}] |
| auth.rejectJoinApplication | 唯一管理员 | applicationId、version、reason | application：rejected |

本人查询仅通过 login，不允许按任意 ID 读取。申请额外的微信身份、权限字段不采信。姓名1～40，部门 office/image，驳回原因1～200，批次1～5；roles 限 admin_department、image_director、image_staff。

错误：GEN_INVALID 输入错误；CONF_BAD_ROLE 非法角色；AUTH_DENIED 非管理员；AUTH_NOT_BOUND 缺少平台身份/访问受保护业务；AUTH_DISABLED 停用；JOIN_ALREADY_BOUND 已绑定；JOIN_STALE 轮次/状态失效；JOIN_TARGET_UNAVAILABLE 已绑定/停用/管理员目标。

同轮通过重试幂等，驳回重试返回原结果；旧轮次拒绝。批量全成或全败。旧邀请继续使用，共享绑定互斥约束；待审成员使用旧凭证成功时，同事务将申请记为已通过并移出队列。
