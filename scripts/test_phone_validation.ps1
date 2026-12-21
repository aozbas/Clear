# Exercise the launcher and backend together without binding a socket or opening any windows.
# Requires Node, npm and the API dependencies in the launcher's phone-backend-venv.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$launcher = Join-Path $PSScriptRoot "start_clear.ps1"
$ip = "192.168.10.5"
$category = "Private"
$physical = $true
function Get-NetIPAddress { [pscustomobject]@{ InterfaceIndex = 5; InterfaceAlias = "Wi-Fi" } }
function Get-NetConnectionProfile { [pscustomobject]@{ Name = "Test"; NetworkCategory = $category } }
function Get-NetAdapter { if ($physical) { [pscustomobject]@{ ifIndex = 5 } } }
function Get-NetTCPConnection { }
function Start-Process { throw "Validation must never start a service." }

# Fail just the npm inventory check without altering an installed package or its lock file.
$badInventory = $false
function Invoke-TestSystemPython {
    if ($args -contains "--app") { & python.exe -B -c "raise SystemExit(1)" }
    else { & python.exe @args }
}
function Get-Command {
    [CmdletBinding()]
    param([string]$Name, [string]$CommandType)
    if ($badInventory -and $Name -eq "python") { return [pscustomobject]@{ Source = "Invoke-TestSystemPython" } }
    Microsoft.PowerShell.Core\Get-Command @PSBoundParameters
}

$oldPath = $env:MODEL_PATH
$oldThreshold = $env:MIN_PREDICTION_CONFIDENCE
$oldHosts = $env:ALLOWED_HOSTS
$oldOrigins = $env:CORS_ORIGINS
try {
    $env:MODEL_PATH = "no-such-test-checkpoint.pt"
    $env:ALLOWED_HOSTS = "*"
    $env:CORS_ORIGINS = "*"
    & $launcher -Mock -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -ne 0) { throw "Mock validation should succeed without checkpoints or torch." }
    if ($env:ALLOWED_HOSTS -ne "*" -or $env:CORS_ORIGINS -ne "*") { throw "Parent network settings changed." }
    $badInventory = $true
    & $launcher -Mock -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -eq 0) { throw "Validation passed despite an inconsistent npm inventory." }
    $badInventory = $false
    $env:MIN_PREDICTION_CONFIDENCE = "2"
    & $launcher -Mock -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -eq 0) { throw "Invalid threshold accepted." }
    if ($env:ALLOWED_HOSTS -ne "*" -or $env:CORS_ORIGINS -ne "*") { throw "Failed probe changed parent settings." }
    $env:MIN_PREDICTION_CONFIDENCE = $oldThreshold
    & $launcher -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -eq 0) { throw "Missing model files should fail real validation." }
    $physical = $false
    & $launcher -Mock -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -eq 0) { throw "Virtual adapter accepted." }
    $physical = $true
    $category = "Public"
    & $launcher -Mock -ValidateOnly -LanIp $ip
    if ($LASTEXITCODE -eq 0) { throw "Public profile accepted." }
    $category = "Private"
    & $launcher -Mock -ValidateOnly -LanIp "100.64.10.5"
    if ($LASTEXITCODE -eq 0) { throw "VPN address accepted." }
} finally {
    $env:MODEL_PATH = $oldPath
    $env:MIN_PREDICTION_CONFIDENCE = $oldThreshold
    $env:ALLOWED_HOSTS = $oldHosts
    $env:CORS_ORIGINS = $oldOrigins
}
Write-Host "Phone launcher validation checks passed."
exit 0
