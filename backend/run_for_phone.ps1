[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$LanIp,

    [string]$PythonCommand = "python",

    [switch]$NoInstall,

    [switch]$Mock,

    [switch]$SetupOnly,

    [switch]$ValidateOnly
)

# Starts the Clear backend on this computer so an iPhone on the same Wi-Fi can reach it.
# Usage: .\backend\run_for_phone.ps1 -LanIp 192.168.1.42
# Use -Mock only when testing scripted responses without models.

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$checker = Join-Path $PSScriptRoot "check_ready.py"
$dependencies = Join-Path $projectRoot "scripts\phone_dependencies.py"
. (Join-Path $projectRoot "scripts\phone_services.ps1")
$runtimeRoot = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "Clear\phone-backend-venv"
$runtimePython = Join-Path $runtimeRoot "Scripts\python.exe"
if ($ValidateOnly) { $NoInstall = $true }

function Test-BackendEnvironment {
    if (-not (Test-Path -LiteralPath $runtimePython -PathType Leaf)) { return $false }
    # A previous setup may have stopped before pip was installed or lost its base Python.
    try {
        & $runtimePython -I -B -c "import pip, sys; sys.exit(sys.version_info[:2] != (3, 13) or sys.maxsize < 2**32)" 2>$null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

# The address must be a private IPv4 address that belongs to this computer.
$address = $null
if (-not [System.Net.IPAddress]::TryParse($LanIp, [ref]$address) -or
    $address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
    throw "LanIp must be a private IPv4 address such as 192.168.1.42."
}
$octets = $address.GetAddressBytes()
$isPrivate = $octets[0] -eq 10 -or
    ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
    ($octets[0] -eq 192 -and $octets[1] -eq 168)
if (-not $isPrivate -or $address.ToString() -ne $LanIp) { throw "LanIp must be a private IPv4 address such as 192.168.1.42." }

$assigned = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $LanIp -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $assigned) { throw "LanIp is not assigned to this computer." }
if (-not (Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.ifIndex -eq $assigned.InterfaceIndex })) {
    throw "Use a physical Wi-Fi or Ethernet adapter. VPN and Tailscale addresses are unsupported."
}
$private = Get-NetConnectionProfile -InterfaceIndex $assigned.InterfaceIndex -ErrorAction SilentlyContinue |
    Where-Object { $_.NetworkCategory -eq "Private" }
if (-not $private) {
    throw "Mark this Wi-Fi network as Private in Windows settings, and only on a trusted network."
}

$systemPython = Get-Command $PythonCommand -ErrorAction Stop
& $systemPython.Source -c "import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 13) else 1)"
if ($LASTEXITCODE -ne 0) { throw "PythonCommand must resolve to Python 3.13." }

$previousHosts = $env:ALLOWED_HOSTS
$previousOrigins = $env:CORS_ORIGINS
Push-Location -LiteralPath $projectRoot
try {
    Set-PhoneNetworkEnvironment $LanIp

    if (-not $NoInstall -and -not (Test-BackendEnvironment)) {
        Write-Host "Setting up Clear's Python environment..."
        New-Item -ItemType Directory -Path (Split-Path -Parent $runtimeRoot) -Force | Out-Null
        & $systemPython.Source -m venv $runtimeRoot
        if ($LASTEXITCODE -ne 0) { throw "The backend runtime could not be created." }
    }
    if (-not (Test-Path -LiteralPath $runtimePython)) { throw "The backend runtime is missing. Run normal setup." }
    if (-not $NoInstall) {
        & $runtimePython -m pip install --disable-pip-version-check -r (Join-Path $PSScriptRoot "requirements.txt")
        if ($LASTEXITCODE -ne 0) { throw "The API libraries could not be installed." }
    }
    # Verify both local models before installing PyTorch, even if the API packages are cached.
    if (-not $Mock -and -not $ValidateOnly -and ($SetupOnly -or -not $NoInstall)) {
        & $runtimePython -B (Join-Path $projectRoot "scripts\install_models.py")
        if ($LASTEXITCODE -ne 0) { throw "Model verification failed. See the message above." }
    }
    if (-not $Mock -and -not $NoInstall) {
        & $runtimePython -m pip install --disable-pip-version-check --index-url https://download.pytorch.org/whl/cpu -r (Join-Path $PSScriptRoot "requirements-model.txt")
        if ($LASTEXITCODE -ne 0) { throw "The CPU model libraries could not be installed." }
    }
    $modeArgs = @()
    if ($Mock) { $modeArgs += "--mock" }
    # The launcher has already checked the installed packages if it passed both switches.
    if (-not ($SetupOnly -and $NoInstall)) {
        & $runtimePython -B $dependencies @modeArgs | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "The backend environment does not match the pinned packages or settings." }
    }
    & $runtimePython -B $checker --lan-ip $LanIp @modeArgs
    if ($LASTEXITCODE -ne 0) { throw "The backend setup check failed." }
    if ($ValidateOnly -or $SetupOnly) { return }

    if (Get-NetTCPConnection -State Listen -LocalPort 8000 -ErrorAction SilentlyContinue) {
        throw "TCP port 8000 is already in use."
    }
    Write-Output "Backend starting at http://${LanIp}:8000. Access logging is off. Press Ctrl+C to stop."
    Write-Output "Use only synthetic, public, or otherwise non-sensitive test images."
    if ($Host.Name -eq "ConsoleHost") { $Host.UI.RawUI.WindowTitle = "Clear backend" }
    if ($Mock) {
        Write-Output "TEST MODE. Responses are simulated. No models are loaded."
        & $runtimePython -B -m backend.mock_server --host $LanIp --port 8000
    } else {
        & $runtimePython -B -m uvicorn backend.app.main:app --host $LanIp --port 8000 --no-access-log --no-server-header
    }
    if ($LASTEXITCODE -ne 0) { throw "The backend stopped unexpectedly." }
} finally {
    $env:ALLOWED_HOSTS = $previousHosts
    $env:CORS_ORIGINS = $previousOrigins
    Pop-Location
}
