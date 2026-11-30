# 部门对接微信小程序

这是一个面向校园融媒体团队的微信小程序。对接部门可以提交拍摄需求，团队可以集中审核、分派任务和跟进进度。成员在小程序内提交加入申请，审核通过后可按角色处理任务和查看拍摄指导。

当前阶段：V1 与拍摄指导已实现，正在迭代身份、权限和界面。最新加入流程为成员提交申请、唯一管理员审核后自动绑定；部署准备见 [CR-003 验证指南](specs/005-member-join-approval/quickstart.md)，当前代码与云端状态见 [项目交接说明](docs/handover.md)。

本项目采用 GitHub Spec Kit 的 Spec-Driven Development（规格驱动开发）流程，使用 VS Code 编辑文件，使用 Codex 协助整理规格及后续开发。

## 从这里开始

1. 用 VS Code 打开本文件所在的整个文件夹。
2. 安装工具后，重新启动 VS Code，再打开一个 PowerShell 终端。
3. 按 `Ctrl+Shift+P`，选择“任务: 运行任务”，运行“检查开发环境”；也可在项目根目录执行：

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-environment.ps1
   ```

4. 在 Codex 中继续使用这个项目文件夹。当前聊天可能需要重新载入项目，才能发现新安装的项目技能。

详细安装记录、检查结果和常见问题见 [开发环境说明](docs/development-environment.md)。

## 目录说明

| 路径 | 用途 |
| --- | --- |
| `.specify/` | Spec Kit 的配置、模板和辅助脚本 |
| `.specify/memory/constitution.md` | 已确认的工程宪章 |
| `.agents/skills/speckit-*/` | Codex 使用的 Spec Kit 项目技能 |
| `.vscode/` | VS Code 的编辑设置和环境检查任务 |
| `docs/` | 开发环境说明 |
| `scripts/check-environment.ps1` | 本机依赖与项目配置检查 |
| `AGENTS.md` | 给 Codex 的项目工作约定 |

## 后续步骤

新增需求依次整理规格、澄清、方案、任务与一致性检查，再实现和验证；原有环境准备步骤保留供新环境使用。

Spec Kit v1.2.4 的 Codex 集成使用技能。后续在 **Codex 聊天输入框** 中使用以下入口，每次只进入当前需要的阶段：

| 阶段 | Codex 技能 |
| --- | --- |
| 项目原则 | `$speckit-constitution` |
| 需求规格 | `$speckit-specify` |
| 需求澄清 | `$speckit-clarify` |
| 技术方案 | `$speckit-plan` |
| 任务拆分 | `$speckit-tasks` |
| 一致性检查 | `$speckit-analyze` |
| 业务实现 | `$speckit-implement` |
| 结果收敛检查 | `$speckit-converge` |

这些是聊天中的技能入口。终端里的 `specify` 命令负责工具安装、项目初始化和状态检查。

## 官方资料

- [GitHub Spec Kit v1.2.4](https://github.com/github/spec-kit/releases/tag/v1.2.4)
- [Spec Kit 官方安装说明](https://github.com/github/spec-kit/blob/v1.2.4/docs/installation.md)
- [Spec Kit 的 Codex 集成说明](https://github.com/github/spec-kit/blob/v1.2.4/docs/integrations/codex.md)
