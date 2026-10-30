# 开发环境说明

核验日期：2026-10-28（北京时间）。

## 当前范围

本次准备 Windows 下的 VS Code、Codex 和 GitHub Spec Kit 开发环境。业务需求按用户要求暂留空。

项目原则使用 Spec Kit 官方占位模板。需求规格、技术方案、任务清单和业务实现将在后续阶段逐步建立。

## 工具基线

| 工具 | 本机版本 | 用途 |
| --- | --- | --- |
| Python | 3.13.3 | 运行 Spec Kit；满足 Python 3.11+ 要求 |
| uv | 0.13.6 | 在隔离环境中安装、管理 Specify CLI |
| GitHub Spec Kit / Specify CLI | 1.2.4 | 规格驱动开发的模板、技能和流程 |
| Git（普通新终端） | 2.47.1.windows.2 | 使用已有 GitHub Desktop 附带的 Git |
| Git（当前 Codex 环境） | 2.53.0.windows.3 | Codex 运行环境附带的 Git |
| VS Code | 1.143.0 | 文件编辑、终端和环境检查任务 |
| Codex CLI | 0.162.0-alpha.17.2 | 现有 Codex 桌面应用附带的命令行工具 |
| Node.js | 24.16.0 | 为后续小程序开发保留的本机运行时 |
| npm | 11.13.0 | 后续按技术方案管理依赖 |
| 微信开发者工具 | 1.06.2503290 | 后续运行小程序、预览与真机调试 |

版本表记录本次核验结果。项目目前尚未选择前端框架、后端框架或数据库，也没有创建应用依赖清单。

## 安装和路径

### uv 与 Spec Kit

uv 通过 [Astral 官方 Windows 安装脚本](https://astral.sh/uv/install.ps1) 安装。脚本先保存、检查，再执行。

uv 和 Specify 命令安装在当前用户的 `%USERPROFILE%\.local\bin`，该目录已加入用户 PATH。

Spec Kit 采用官方推荐的源码安装方式，固定发行标签：

```powershell
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.2.4
```

本次解析到的源码提交：`43486672fe826d230d884815be7cc2026469a6ba`。

`uv tool install` 为 Spec Kit 创建独立的工具环境，项目业务代码不依赖这个 Python 工具环境。

### Git

电脑已有 GitHub Desktop，当前使用它附带的 Git，并将对应 `cmd` 目录加入用户 PATH：

```text
%LOCALAPPDATA%\GitHubDesktop\app-3.4.19\resources\app\git\cmd
```

Codex 自己的运行环境另外提供一份 Git，因此两个入口显示的 Git 版本可能不同。两者都可操作本项目的同一个本地仓库。

GitHub Desktop 升级后，如果旧版本目录被移除，需要更新这条 PATH；环境检查会提示找不到 Git。届时可更新路径，或安装独立版 Git for Windows。

### VS Code 与 Codex

VS Code 和 Codex 桌面应用均已安装。当前使用 VS Code 编辑文件，使用 Codex 桌面应用处理项目对话。

Spec Kit 已选择 `codex` 集成，PowerShell 脚本类型为 `ps`。Codex 项目技能位于：

```text
.agents/skills/speckit-<command>/SKILL.md
```

已有 Codex CLI 的目录也加入用户 PATH，便于 VS Code 新终端执行依赖检查。当前目录为：

```text
%LOCALAPPDATA%\OpenAI\Codex\bin\2e5e00daee91c61d
```

该目录由桌面应用管理；应用升级并清理旧目录后，可能需要更新 PATH。环境检查会检查命令是否可运行。当前沿用 Codex 默认的用户配置目录，项目技能由 `.agents/skills` 提供。

v1.2.4 的 Codex 集成仅使用技能布局，调用示例是 `$speckit-specify`。网上针对旧版本的 `.codex/prompts` 或 `--ai codex` 教程可能与当前版本不同，应以本项目版本对应的官方说明为准。

### 微信开发者工具

已找到安装目录：

```text
C:\Program Files (x86)\Tencent\微信web开发者工具
```

版本来自安装目录中的 `code/package.nw/package.json`。本次核验了安装文件和版本；微信登录、小程序 AppID、项目导入、模拟器及真机调试留到对应开发阶段验证。

### 小程序工程配置与本地 AppID

`project.config.json` 由仓库跟踪，`appid` 字段保留 `touristappid` 占位。开发者工具导入项目后会把该文件改写为真实 AppID 并补全默认编译设置；这类本机改动通过 Git 索引标记隐藏，不进入提交：

```powershell
git update-index --skip-worktree project.config.json
```

- 该标记只作用于本机，不会提交；`git ls-files -v project.config.json` 显示开头为 `S` 表示已生效。
- 直接写入 `.gitignore` 无效，因为被跟踪文件的忽略规则不生效。
- 需要修改仓库中的 `project.config.json` 时，先解除标记，改完提交后可按需重新加上：

```powershell
git update-index --no-skip-worktree project.config.json
```

- 开发者工具生成的本地设置文件 `project.private.config.json` 已在 `.gitignore` 中忽略，无需额外处理。

## 项目初始化方式

在本项目根目录运行官方初始化命令，保留已准备好的本地说明和编辑器配置：

```powershell
specify init --here --integration codex --script ps --extension git --non-interactive --force
```

这里的 `--force` 用于合并到已包含环境说明的目录。本项目已经初始化，日常使用时直接打开项目即可。

`git` 是 Spec Kit 自带的官方扩展，提供后续的功能分支管理。它的自动提交保持官方默认的关闭状态。本次只初始化本地 `main` 分支，业务功能分支留到需求阶段建立。

项目使用本地 Git 进行版本管理。GitHub 远程仓库的创建、账户连接和推送留到后续需要远程协作时处理。

## 如何验证

安装工具后，先重新启动 VS Code，再打开一个新的 PowerShell 终端，避免继续继承旧的 PATH。

在项目根目录运行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check-environment.ps1
```

也可以通过 VS Code 的“任务: 运行任务”选择“检查开发环境”。

检查脚本会验证工具能否运行、Python 最低版本、项目内的 Spec Kit 文件、Codex 集成、本地 Git 仓库，以及微信开发者工具的安装信息。全部成功时显示 `Environment check passed` 并返回退出码 0。

本次已按普通新终端的机器 PATH 和用户 PATH，在 Windows PowerShell 中运行，21 项检查全部通过。Spec Kit 的集成状态为 `ok`，缺失文件与被修改的受管文件均为 0；`specify check` 确认 Codex CLI 和 VS Code 可用。官方 Git 扩展 v1.0.1 和 SDD 工作流 v1.0.1 均已安装，本地分支为 `main`。

Spec Kit 自身还提供以下状态检查：

```powershell
specify version
specify integration status
specify check
```

`specify check` 中其他 AI 工具可能显示未安装；本项目使用的是 Codex，只需核对当前集成所需的工具。

## 常见问题

### 找不到 uv、specify 或 git

先重新启动 VS Code，再新建终端。可用 `Get-Command uv,specify,git` 查看实际命令路径。

### PowerShell 提示不允许运行脚本

使用本文给出的 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ...` 命令。该参数仅作用于这次启动的进程。npm 检查使用 `npm.cmd`，避免调用 `npm.ps1`。

### Codex 暂时找不到新技能

当前聊天的技能列表可能是在安装前载入的。重新载入项目或在同一项目目录开启新的 Codex 对话，再输入 `$speckit-` 查看技能入口。

### GitHub 或依赖下载连接失败

本次初次访问部分官方站点时出现过连接失败，重试后完成所需安装。已安装的工具和项目模板可在本地使用；以后升级或首次获取新的依赖时仍需相应网络访问。

## 下一阶段

等用户提出下一步需求后，再开始项目原则与需求讨论。当前保留业务内容为空。

## 官方来源

- [Spec Kit v1.2.4 发行版](https://github.com/github/spec-kit/releases/tag/v1.2.4)
- [v1.2.4 安装说明](https://github.com/github/spec-kit/blob/v1.2.4/docs/installation.md)
- [v1.2.4 Codex 集成说明](https://github.com/github/spec-kit/blob/v1.2.4/docs/integrations/codex.md)
- [各集成的技能调用方式](https://github.com/github/spec-kit/blob/v1.2.4/docs/integrations/cli.md#command-invocation)
- [uv 安装说明](https://docs.astral.sh/uv/getting-started/installation/)
