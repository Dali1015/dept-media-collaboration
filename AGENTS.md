# 项目工作约定

## 项目与当前范围

- 项目名称：部门对接微信小程序。
- 使用中文沟通，面向初学者解释每一步的目的。
- 用户当前要求先整理开发环境，业务需求暂留空。
- 当前只处理环境、Spec Kit 初始化和相关说明。进入业务阶段时，以用户后续提供的目标为准。
- 需求未提供前，保留官方规格与项目原则模板的占位内容；不要自行补出角色、功能、流程或技术方案。

## 工作方式

- 使用项目内 `.agents/skills/speckit-*/SKILL.md` 对应的 Spec Kit 流程。
- 按项目原则、需求规格、澄清、方案、任务、检查、实现的顺序逐步推进；每轮遵循用户当前指定的范围。
- 对未知事实注明待确认，区分用户要求与建议。
- 环境阶段不创建业务页面、接口、数据库、演示功能或应用脚手架。
- 后续技术选型由需求和方案阶段决定。
- 本机凭据、访问令牌和微信密钥保留在本地，不写进可提交文件。

## 环境验证

在项目根目录执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-environment.ps1
```

Spec Kit 的 Codex 入口形如 `$speckit-specify`。版本与配置记录见 `docs/development-environment.md`。
