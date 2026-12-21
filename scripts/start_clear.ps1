[CmdletBinding()]
param(
    [string]$LanIp,

    [switch]$Mock,

    [switch]$ValidateOnly
)

# Start Clear with both trained models. The Expo window shows the QR code for the iPhone.
# Double-click Start-Clear.cmd or run .\Start-Clear.cmd [-LanIp 192.168.1.42] [-ValidateOnly].
# -ValidateOnly checks an existing setup without installing anything or starting services.
# -Mock is for testing the app with scripted responses and no model libraries.

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$mobileDir = Join-Path $projectRoot "mobile"
$backendScript = Join-Path $projectRoot "backend\run_for_phone.ps1"
$dependencies = Join-Path $PSScriptRoot "phone_dependencies.py"
. (Join-Path $PSScriptRoot "phone_services.ps1")
. (Join-Path $PSScriptRoot "phone_tools.ps1")
. (Join-Path $PSScriptRoot "phone_expo.ps1")
$envFile = Join-Path $mobileDir ".env"
$envExample = Join-Path $mobileDir ".env.example"
$runtimePython = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "Clear\phone-backend-venv\Scripts\python.exe"
$recordDir = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "Clear"
$backendRecord = Join-Path $recordDir "backend-session.json"
$expoRecord = Join-Path $recordDir "expo-session.json"
$backendPort = 8000
$expoPort = 8081

function Write-Step([string]$Text) { Write-Host "  $Text" }

function Stop-Launcher([string]$Text) {
    Write-Host ""
    Write-Host $Text -ForegroundColor Red
    exit 1
}

# Runs a program, hides its output and returns its exit code. Windows PowerShell 5.1 would turn
# anything it writes to stderr into a fatal error while $ErrorActionPreference is Stop.
function Invoke-Quietly([string]$FilePath, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $FilePath @Arguments 2>&1 | Out-Null
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
}

function Test-PrivateIPv4([string]$Value) {
    if ($Value -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { return $false }
    $address = $null
    if (-not [System.Net.IPAddress]::TryParse($Value, [ref]$address) -or $address.ToString() -ne $Value) { return $false }
    $octets = $address.GetAddressBytes()
    return $octets[0] -eq 10 -or
        ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
        ($octets[0] -eq 192 -and $octets[1] -eq 168)
}

# Private addresses on real (not virtual or VPN) network adapters that lead to the internet,
# best route first. Virtual switches such as Hyper-V's also have private addresses, but a phone
# cannot reach them.
function Get-AddressCandidates {
    $physical = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
        Where-Object { $_.Status -eq "Up" } | ForEach-Object { $_.ifIndex })
    $routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix "0.0.0.0/0" -PolicyStore ActiveStore -ErrorAction SilentlyContinue)
    $found = foreach ($route in $routes) {
        if ($physical -notcontains $route.InterfaceIndex) { continue }
        $interface = Get-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue
        $interfaceMetric = if ($interface) { [int]$interface.InterfaceMetric } else { 0 }
        $addresses = @(Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -AddressState Preferred -ErrorAction SilentlyContinue)
        foreach ($address in $addresses) {
            if (Test-PrivateIPv4 $address.IPAddress) {
                [pscustomobject]@{
                    IPAddress = $address.IPAddress
                    Alias = $address.InterfaceAlias
                    Metric = [int]$route.RouteMetric + $interfaceMetric
                }
            }
        }
    }
    return @($found | Sort-Object Metric, IPAddress | Group-Object IPAddress | ForEach-Object { $_.Group[0] } | Sort-Object Metric)
}

# Sets an environment variable for this process and its children, or removes it when the value is
# $null. (PowerShell 7.5 would store $null as an empty string, which Expo rejects.)
function Set-ProcessVariable([string]$Name, $Value) {
    if ($null -eq $Value) {
        Remove-Item -LiteralPath "Env:$Name" -ErrorAction SilentlyContinue
    } else {
        Set-Item -LiteralPath "Env:$Name" -Value ([string]$Value)
    }
}

# Sets EXPO_PUBLIC_API_URL in mobile/.env. Only that line changes: every other byte, line ending
# and the encoding stay as they were. Writes only when something changes. Returns what it did.
function Update-EnvFile([string]$Path, [string]$ExamplePath, [string]$Url, [bool]$DryRun) {
    $key = "EXPO_PUBLIC_API_URL"
    $wanted = "$key=$Url"
    $exists = Test-Path -LiteralPath $Path
    $source = if ($exists) { $Path } elseif (Test-Path -LiteralPath $ExamplePath) { $ExamplePath } else { $null }
    [byte[]]$bytes = @()
    if ($source) { $bytes = [System.IO.File]::ReadAllBytes($source) }
    if ($bytes -contains 0) {
        throw "mobile/.env is not plain UTF-8 text. Save it as UTF-8 and run the launcher again."
    }
    $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
    $encoding = New-Object System.Text.UTF8Encoding($hasBom, $true)
    try {
        $text = if ($hasBom) { $encoding.GetString($bytes, 3, $bytes.Length - 3) } else { $encoding.GetString($bytes) }
    } catch {
        throw "mobile/.env is not plain UTF-8 text. Save it as UTF-8 and run the launcher again."
    }

    $found = [regex]::Matches($text, "(?m)^[ `t]*(?:export[ `t]+)?$key[ `t]*=[^`r`n]*")
    if ($found.Count -gt 1) {
        throw "mobile/.env sets $key more than once. Keep one line and run the launcher again."
    }
    if ($found.Count -eq 1) {
        if ($exists -and $found[0].Value -eq $wanted) { return "already set" }
        $text = $text.Substring(0, $found[0].Index) + $wanted + $text.Substring($found[0].Index + $found[0].Length)
    } else {
        $newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
        if ($text.Length -gt 0 -and -not $text.EndsWith("`n")) { $text += $newline }
        $text += $wanted + $newline
    }
    $action = if ($exists) { "updated" } else { "created" }
    if ($DryRun) { return "would be $action" }

    $temporary = "$Path." + [guid]::NewGuid().ToString("N") + ".tmp"
    [System.IO.File]::WriteAllText($temporary, $text, $encoding)
    if ($exists) { [System.IO.File]::Replace($temporary, $Path, [NullString]::Value) } else { [System.IO.File]::Move($temporary, $Path) }
    return $action
}

Write-Host ""
Write-Host "Clear" -ForegroundColor Cyan
if ($Mock) {
    Write-Host "TEST MODE. Responses are simulated. No model runs and no results are saved." -ForegroundColor Yellow
} else {
    Write-Host "Clear uses two trained models on this computer. Both are included in Clear-1.0.0.zip."
}
if (-not $ValidateOnly) { Write-Host "First setup needs internet access to install missing tools and packages." }
Write-Host "Use a trusted private Wi-Fi or Ethernet network. VPN and Tailscale addresses are unsupported."
Write-Host "Expo LAN may listen on all network adapters. Use only synthetic or non-sensitive sample photos."
if ($ValidateOnly) { Write-Host "Checking the setup without installing anything or starting services." }
Write-Host ""

# In offline mode Expo reports even a signed-in user as logged out.
if (-not $ValidateOnly -and $null -ne $env:EXPO_OFFLINE -and $env:EXPO_OFFLINE -notin "0", "false") {
    Stop-Launcher ("Expo Go needs an online account check. To start Clear, open PowerShell in this folder, " +
        "run `$env:EXPO_OFFLINE = '0' and then run .\Start-Clear.cmd.")
}

# 1. This computer's Wi-Fi address.
if ($LanIp) {
    if (-not (Test-PrivateIPv4 $LanIp)) { Stop-Launcher "LanIp must be a private IPv4 address such as 192.168.1.42." }
} else {
    $candidates = @(Get-AddressCandidates)
    if ($candidates.Count -eq 0) {
        Stop-Launcher ("No Wi-Fi or Ethernet connection with a private address was found. Connect this " +
            "computer to the same Wi-Fi as the iPhone (or to the iPhone's hotspot) and try again.")
    }
    $best = @($candidates | Where-Object { $_.Metric -eq $candidates[0].Metric })
    if ($best.Count -gt 1) {
        $list = ($best | ForEach-Object { "    $($_.IPAddress) ($($_.Alias))" }) -join "`n"
        Stop-Launcher ("This computer has more than one network connection:`n$list`n" +
            "Choose the connection the iPhone uses. For example, run .\Start-Clear.cmd -LanIp $($best[0].IPAddress)")
    }
    $LanIp = $candidates[0].IPAddress
}
$assigned = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $LanIp -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $assigned) { Stop-Launcher "$LanIp is not an address of this computer." }
if (-not (Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.ifIndex -eq $assigned.InterfaceIndex })) {
    Stop-Launcher ("$LanIp belongs to '$($assigned.InterfaceAlias)', a virtual or VPN adapter outside the supported " +
        "network setup. Use the address of the Wi-Fi the iPhone is on.")
}
$networkProfile = Get-NetConnectionProfile -InterfaceIndex $assigned.InterfaceIndex -ErrorAction SilentlyContinue |
    Select-Object -First 1
$networkName = if ($networkProfile) { $networkProfile.Name } else { $assigned.InterfaceAlias }
if (-not $networkProfile -or $networkProfile.NetworkCategory -ne "Private") {
    Stop-Launcher ("Windows treats the network '$networkName' as Public, so the iPhone cannot reach this " +
        "computer. Only on a network you trust (your home Wi-Fi or your iPhone's hotspot): open " +
        "Settings > Network & internet > Wi-Fi > $networkName, choose Private network, and try again.")
}
$apiUrl = "http://${LanIp}:$backendPort"
Write-Step "Address: $LanIp on '$networkName' (Private)"

# 2. Reuse compatible tools, or install per-user copies without changing Windows PATH.
try {
    $tools = Get-PhoneTools (Join-Path $recordDir "tools") -ValidateOnly:$ValidateOnly
} catch { Stop-Launcher $_.Exception.Message }
$python = $tools.Python
$nodePath = (Split-Path -Parent $tools.Node) + ";" + $env:PATH
Write-Step "Python 3.13 and Node.js $(& $tools.Node --version)"
Write-Step "Checking app and backend packages..."
$nodeArch = (& $tools.Node -p "process.arch").Trim()
$appCheck = @("-B", $dependencies, "--app", $nodeArch)
$expoInstalled = (Invoke-Quietly $python $appCheck) -eq 0
$backendIdentity = Get-PhoneBackendIdentity $runtimePython $dependencies $Mock $LanIp
$runtimeReady = $null -ne $backendIdentity
Write-Step ("App packages: " + $(if ($expoInstalled) { "installed" } else { "missing or out of date (normal start runs npm ci)" }))
Write-Step ("Backend packages: " + $(if ($runtimeReady) { "installed" } else { "missing or out of date (normal start installs them)" }))

# 3. Reuse only sessions from the same checkout, with the expected live process and protocol.
try {
    $backendRunning = Test-RunningPhoneService $backendPort $LanIp "backend" $projectRoot $backendRecord $backendIdentity
    $expoRunning = Test-RunningPhoneService $expoPort $LanIp "Expo" $projectRoot $expoRecord $null
} catch { Stop-Launcher $_.Exception.Message }
if ($backendRunning) { Write-Step "Backend: verified running session" }
if ($expoRunning) { Write-Step "Expo: verified running session" }
if (-not $expoInstalled -and $expoRunning) {
    Stop-Launcher "App packages changed. Close the 'Clear Expo' window before reinstalling them."
}
if ($ValidateOnly -and -not $expoInstalled) {
    Stop-Launcher "App packages need installation before validation. Run Start-Clear.cmd without -ValidateOnly."
}
if ($ValidateOnly -and -not $runtimeReady) {
    Stop-Launcher "Backend dependencies or settings could not be verified. Check backend/.env and installed packages."
}

# Check MODEL_PATH and the gate using the same interpreter and settings as the backend.
# A normal first run installs packages here so a failure remains visible in this window.
try {
    & $backendScript -LanIp $LanIp -PythonCommand $python -SetupOnly -ValidateOnly:$ValidateOnly -NoInstall:$runtimeReady -Mock:$Mock
} catch { Stop-Launcher $_.Exception.Message }
if (-not $runtimeReady) {
    $backendIdentity = Get-PhoneBackendIdentity $runtimePython $dependencies $Mock $LanIp
    if (-not $backendIdentity) { Stop-Launcher "The installed backend packages or settings could not be verified." }
}

# 4. Point the app at this computer.
try {
    $envResult = Update-EnvFile $envFile $envExample $apiUrl ([bool]$ValidateOnly)
} catch {
    Stop-Launcher $_.Exception.Message
}
Write-Step "mobile/.env: EXPO_PUBLIC_API_URL=$apiUrl ($envResult)"

if ($ValidateOnly) {
    Write-Host ""
    Write-Host "Checks passed. Nothing was written or started." -ForegroundColor Green
    exit 0
}

# 5. Finish setup and sign-in before opening either server window.
$originalPath = $env:PATH
try {
    $env:PATH = $nodePath
    if (-not $expoInstalled) {
        Write-Host "Installing the app's packages (npm ci). The first run can take several minutes..."
        Install-PhoneAppPackages $mobileDir
        if ((Invoke-Quietly $python $appCheck) -ne 0) {
            throw "The installed app packages do not match package-lock.json."
        }
    }
    Connect-PhoneExpo $mobileDir
} catch { Stop-Launcher $_.Exception.Message }
finally {
    $env:PATH = $originalPath
}

try {
    Invoke-PhoneStartup {
        param($startup)
        # 6. Wait for this window's backend and verify the actual checkpoint identity before starting Expo.
        if (-not $backendRunning) {
            $mockSwitch = if ($Mock) { " -Mock" } else { "" }
            $quotedPython = [System.Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($python)
            $backendWindow = Start-PhoneWindow $startup $projectRoot `
                "& .\backend\run_for_phone.ps1 -LanIp $LanIp -PythonCommand '$quotedPython' -NoInstall$mockSwitch"
            Write-Host -NoNewline "Starting the backend"
            Wait-PhoneService $backendWindow $backendPort $LanIp "backend" $projectRoot $backendRecord $backendIdentity 180
            Write-Host ""
        }
        Write-Step "Backend: ready at $apiUrl"

        # 7. Expo, in its own window. It listens on every network this PC is on (which is why the network
        # must be Private), and tells the phone to use the same address as the backend.
        if (-not $expoRunning) {
            # Expo's window inherits this process's environment: set what it needs, drop settings that would
            # change its port, hide the QR code or point the phone elsewhere, and put everything back after.
            $expoEnvironment = [ordered]@{
                "PATH" = $nodePath
                "NODE_ENV" = "development"
                "EXPO_NO_TELEMETRY" = "1"
                "CI" = $null
                "EXPO_PACKAGER_PROXY_URL" = $null
                "RCT_METRO_PORT" = $null
                "EXPO_NO_QR_CODE" = $null
                "EXPO_NO_CLIENT_ENV_VARS" = $null
                "REACT_NATIVE_PACKAGER_HOSTNAME" = $LanIp
                "EXPO_PUBLIC_API_URL" = $apiUrl
            }
            $saved = @{}
            foreach ($name in $expoEnvironment.Keys) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, "Process") }
            try {
                foreach ($name in $expoEnvironment.Keys) { Set-ProcessVariable $name $expoEnvironment[$name] }
                $expoWindow = Start-PhoneWindow $startup $mobileDir `
                    '$Host.UI.RawUI.WindowTitle = ''Clear Expo''; npm.cmd start'
            } finally {
                foreach ($name in $saved.Keys) { Set-ProcessVariable $name $saved[$name] }
            }
            Write-Host -NoNewline "Waiting for Metro in the 'Clear Expo' window"
            Wait-PhoneService $expoWindow $expoPort $LanIp "Expo" $projectRoot $expoRecord $null 120
            Write-Host ""
        }

        Write-Host ""
        # Either process may have exited while its partner was starting.
        if (-not (Test-RunningPhoneService $backendPort $LanIp "backend" $projectRoot $backendRecord $backendIdentity)) {
            throw "The backend stopped while Expo was starting."
        }
        if (-not (Test-RunningPhoneService $expoPort $LanIp "Expo" $projectRoot $expoRecord $null)) {
            throw "Expo stopped before the app was ready."
        }
    }
} catch { Stop-Launcher $_.Exception.Message }

# Use the verified LAN address and Metro port, without optional QR developer settings.
Write-Host "Next, on the iPhone:" -ForegroundColor Cyan
Write-Host "  1. Join the same Wi-Fi as this computer ('$networkName')."
Write-Host "  2. Open Expo Go and sign in to the same Expo account as this PC."
Write-Host "  3. Scan the 'Clear Expo' QR code with Camera, or type this address in Safari:"
Write-Host "     exp://${LanIp}:$expoPort" -ForegroundColor Green
Write-Host "     Allow Expo Go to find devices on the local network if asked."
Write-Host ""
Write-Host "If the app cannot connect:" -ForegroundColor Cyan
Write-Host "  - In Safari on the iPhone, open $apiUrl/health. It should show ok."
Write-Host "  - If Windows asked whether Node.js or Python may use the network, allow Private networks."
Write-Host "  - If Expo Go says 'Request timed out', this Wi-Fi may keep its devices apart."
Write-Host "    Turn on the iPhone's Personal Hotspot, close both Clear windows, connect this computer"
Write-Host "    to the hotspot and start the launcher again. It finds the new address itself."
Write-Host ""
Write-Host "To stop, close the 'Clear backend' and 'Clear Expo' windows."
