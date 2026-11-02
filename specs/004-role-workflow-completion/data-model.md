# 数据与状态

- 复用 configs/firstAdminInitialized.value.memberId，管理员权限不再由 admin 字符串单独决定。
- 活动新增可空 guidanceTemplateId、guidanceSelectedBy、guidanceSelectedAt；guidanceTypeId 由负责人所选模板推导。
- 原活动和独立补充活动保持现有状态机，已发布指导快照不修改。
- 活动 reviewRound/majorChangeRound、任务 adjustmentSeq 与参与历史长度区分后续新事件的通知去重键；不合并不同业务事件。
- auth.profile 返回本人 memberId/name/department/roles/capabilities；不返回 openid 或凭据。
- task.list 的 viewer 为非持久化的本人操作提示；字段与后台校验条件一致，不授予新业务权限。
- 不创建新的业务集合，不批量修改旧成员或快照。
