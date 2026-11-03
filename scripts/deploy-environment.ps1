<#
.SYNOPSIS
  006 T014/T016 deployment guard wrapper: explicit-target deployment preview and resource diff plan only.
.DESCRIPTION
  All checks live in scripts/deploy-guard.js (local Node, offline). This wrapper never calls the
  CloudBase CLI, the WeChat DevTools CLI or any cloud API, and offers no execute mode until TV-02 closes.
  Command-line approvals (yes/force flags, "approved=true" text) are rejected; a Production approval
  must be a structured record that is consumed exactly once.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('preview', 'plan-schema')][string]$Mode,
    [Parameter(Mandatory = $true)][ValidateSet('test', 'production')][string]$TargetProfile,
    [Parameter(Mandatory = $true)][string]$TargetEnvId,
    [Parameter(Mandatory = $true)][string]$Registry,
    [string]$ArtifactDir,
    [string]$Identity,
    [string[]]$Functions,
    [string]$CurrentSchema
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$guard = Join-Path $PSScriptRoot 'deploy-guard.js'

$guardArgs = @('--mode', $Mode, '--profile', $TargetProfile, '--target-env-id', $TargetEnvId, '--registry', $Registry)
if ($Mode -eq 'preview') {
    if (-not $ArtifactDir -or -not $Identity -or -not $Functions) {
        Write-Error 'preview requires -ArtifactDir, -Identity and -Functions'
        exit 1
    }
    $guardArgs += @('--artifact-dir', $ArtifactDir, '--identity', $Identity, '--functions', ($Functions -join ','))
} else {
    if (-not $CurrentSchema) {
        Write-Error 'plan-schema requires -CurrentSchema (approved read-only evidence file)'
        exit 1
    }
    $guardArgs += @('--current-schema', $CurrentSchema)
}

Push-Location $projectRoot
try {
    & node $guard @guardArgs
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
