# 部门对接微信小程序

当前阶段：开发环境准备。业务需求暂留空，后续按步骤讨论。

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
| `.specify/memory/constitution.md` | 官方项目原则模板，待后续讨论后填写 |
| `.agents/skills/speckit-*/` | Codex 使用的 Spec Kit 项目技能 |
| `.vscode/` | VS Code 的编辑设置和环境检查任务 |
| `docs/` | 开发环境说明 |
| `scripts/check-environment.ps1` | 本机依赖与项目配置检查 |
| `AGENTS.md` | 给 Codex 的项目工作约定 |

## 后续步骤

现在先完成环境准备。进入下一阶段后，再依次整理项目原则、业务需求、澄清问题、技术方案和任务清单，然后开始实现。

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
