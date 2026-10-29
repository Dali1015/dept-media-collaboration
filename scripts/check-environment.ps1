[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$failedChecks = 0

# Existing terminals may not yet have the user PATH written by the installer.
$userToolBin = Join-Path $env:USERPROFILE '.local\bin'
if ((Test-Path -LiteralPath $userToolBin) -and
    (($env:PATH -split ';') -notcontains $userToolBin)) {
    $env:PATH = $userToolBin + ';' + $env:PATH
}

function Write-Check {
    param([string]$Name, [bool]$Passed, [string]$Detail)

    if ($Passed) {
        Write-Host "[PASS] $Name - $Detail"
    } else {
        Write-Host "[FAIL] $Name - $Detail"
        $script:failedChecks++
    }
}

Write-Host 'Department Mini Program - development environment'
Write-Host "Project: $projectRoot"

$toolChecks = @(
    @{ Name = 'Git'; Command = 'git'; Arguments = @('--version') },
    @{ Name = 'Python'; Command = 'python'; Arguments = @('--version') },
    @{ Name = 'uv'; Command = 'uv'; Arguments = @('--version') },
    @{ Name = 'Spec Kit'; Command = 'specify'; Arguments = @('version', '--json') },
    @{ Name = 'Codex'; Command = 'codex'; Arguments = @('--version') },
    @{ Name = 'VS Code'; Command = 'code'; Arguments = @('--version') },
    @{ Name = 'Node.js'; Command = 'node'; Arguments = @('--version') },
    @{ Name = 'npm'; Command = 'npm.cmd'; Arguments = @('--version') }
)

foreach ($tool in $toolChecks) {
    $resolved = Get-Command $tool.Command -ErrorAction SilentlyContinue
    if (-not $resolved) {
        Write-Check $tool.Name $false 'Command not found. Restart VS Code and open a new terminal.'
        continue
    }

    try {
        $toolArguments = $tool.Arguments
        $toolOutput = & $resolved.Source @toolArguments 2>&1
        if ($LASTEXITCODE -ne 0) { throw "Exit code: $LASTEXITCODE" }
        Write-Check $tool.Name $true $resolved.Source
        if ($tool.Command -eq 'specify') {
            $specKitVersion = ($toolOutput -join "`n" | ConvertFrom-Json).cli_version
            $versionText = "Spec Kit $specKitVersion"
        } else {
            $versionText = ($toolOutput | ForEach-Object { $_.ToString() }) -join ' '
        }
        $versionText = $versionText -replace '\s+', ' '
        Write-Host "       $($versionText.Trim())"
    } catch {
        Write-Check $tool.Name $false $_.Exception.Message
    }
}

$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if ($pythonCommand) {
    & $pythonCommand.Source -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'
    Write-Check 'Python >= 3.11' ($LASTEXITCODE -eq 0) 'Spec Kit minimum version'
}

$requiredProjectPaths = @(
    '.specify\integration.json',
    '.specify\memory\constitution.md',
    '.specify\scripts\powershell',
    '.agents\skills\speckit-constitution\SKILL.md',
    '.agents\skills\speckit-specify\SKILL.md',
    '.agents\skills\speckit-plan\SKILL.md',
    '.agents\skills\speckit-tasks\SKILL.md',
    '.specify\extensions\git\extension.yml',
    'AGENTS.md'
)
foreach ($relativePath in $requiredProjectPaths) {
    Write-Check $relativePath (Test-Path -LiteralPath (Join-Path $projectRoot $relativePath)) 'Project scaffold'
}

$integrationPath = Join-Path $projectRoot '.specify\integration.json'
if (Test-Path -LiteralPath $integrationPath) {
    $integration = Get-Content -LiteralPath $integrationPath -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Check 'Codex integration' ($integration.default_integration -eq 'codex') 'Expected default: codex'
}

$gitCommand = Get-Command git -ErrorAction SilentlyContinue
if ($gitCommand) {
    $repoRoot = & $gitCommand.Source -C $projectRoot rev-parse --show-toplevel 2>$null
    $isProjectRepo = ($LASTEXITCODE -eq 0) -and $repoRoot -and
        ([IO.Path]::GetFullPath($repoRoot) -eq [IO.Path]::GetFullPath($projectRoot))
    Write-Check 'Project Git repository' $isProjectRepo 'Expected a repository rooted in this project'
}

$wechatVersion = $null
$programDirectories = @(${env:ProgramFiles(x86)}, $env:ProgramFiles) | Where-Object { $_ }
foreach ($programDirectory in $programDirectories) {
    $vendorDirectory = Join-Path $programDirectory 'Tencent'
    if (-not (Test-Path -LiteralPath $vendorDirectory)) { continue }
    foreach ($appDirectory in (Get-ChildItem -LiteralPath $vendorDirectory -Directory)) {
        $packagePath = Join-Path $appDirectory.FullName 'code\package.nw\package.json'
        $cliPath = Join-Path $appDirectory.FullName 'cli.bat'
        if ((Test-Path -LiteralPath $packagePath) -and (Test-Path -LiteralPath $cliPath)) {
            $package = Get-Content -LiteralPath $packagePath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($package.appname -eq 'wechatwebdevtools') {
                $wechatVersion = $package.version
                break
            }
        }
    }
    if ($wechatVersion) { break }
}
Write-Check 'WeChat DevTools installed' ([bool]$wechatVersion) "Installed version: $wechatVersion; login and simulator checks are deferred."

Write-Host ''
if ($failedChecks -gt 0) {
    Write-Host "Environment check failed: $failedChecks item(s)."
    exit 1
}
Write-Host 'Environment check passed. Business requirements remain pending.'
exit 0
