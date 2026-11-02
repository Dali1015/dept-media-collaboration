# 接口与界面契约

- auth.login：已绑定时附本人角色和能力；未绑定邀请流程不变。auth.profile：受保护且每次取当前有效身份。
- activity.selectGuidanceTemplate({activityId,templateId})：仅负责人，templateId 可为 null；可选原活动须已承接且未终结，补充工作可在待承接时选择。
- 行政 activity.createActivity/updateActivity 与 supplement.create 不接受指导配置字段，包括从请求绕过 UI 提交的值。
- 显式所选模板须仍为该类型当前启用模板，发布与快照同事务；不改已发布快照。
- task.list 返回 viewer 的本人成员资格与操作布尔值及已授权任务的 activityName，不暴露无权任务。
- 原分派、认领、名额、退出、交付、关闭与补充接口继续使用原字段；补充承接前端允许完整填写 taskSpec。
- 界面使用服务端能力决定导航、整页及按钮显示；服务端仍逐请求鉴权。
