# No real Expo commands, account access, browser sessions or HTTP requests.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "phone_expo.ps1")

function Assert-Failure([scriptblock]$Run, [string]$Pattern) {
    try { & $Run } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected an error matching $Pattern."
}

$originalDirectory = $PWD.Path
$originalTelemetry = $env:EXPO_NO_TELEMETRY
# Use an invalid LAN address to stop online runs before any network or tool lookup.
$launcher = Join-Path $PSScriptRoot "start_clear.ps1"
$originalOffline = $env:EXPO_OFFLINE
try {
    foreach ($value in "1", "TrUe", "invalid", "0", "FaLsE") {
        $env:EXPO_OFFLINE = $value
        $output = (& $launcher -LanIp "127.0.0.1" 6>&1) -join "`n"
        $expected = if ($value -in "0", "false") { "LanIp must be" } else { "EXPO_OFFLINE = '0'" }
        if ($LASTEXITCODE -ne 1 -or $output -notmatch $expected -or $env:EXPO_OFFLINE -cne $value) {
            throw "Unexpected launch with EXPO_OFFLINE=$value. $output"
        }
    }
    $env:EXPO_OFFLINE = "1"
    $output = (& $launcher -ValidateOnly -LanIp "127.0.0.1" 6>&1) -join "`n"
    if ($output -notmatch "LanIp must be") { throw "Offline mode blocked validation." }
} finally {
    if ($null -eq $originalOffline) { Remove-Item -LiteralPath Env:EXPO_OFFLINE -ErrorAction SilentlyContinue }
    else { $env:EXPO_OFFLINE = $originalOffline }
}

& {
    function npm.cmd {
        if ($PWD.Path -ne $PSScriptRoot -or $args[0] -ne 'ci' -or
            $args -notcontains '--include=dev' -or $args -notcontains '--include=optional') {
            throw "The Windows setup must install the complete app inventory in the mobile folder."
        }
        $script:LASTEXITCODE = $npmExit
    }
    $npmExit = 0
    Install-PhoneAppPackages $PSScriptRoot
    $npmExit = 1
    Assert-Failure { Install-PhoneAppPackages $PSScriptRoot } 'npm ci failed'
    if ($PWD.Path -ne $originalDirectory) { throw "npm changed the caller's directory." }
}

& {
    function Test-Path { return $false }
    Assert-Failure { Connect-PhoneExpo $PSScriptRoot } "Expo CLI is missing"
}

function Get-PhoneExpoCommand { return "Invoke-OfflineExpo" }
$responses = New-Object System.Collections.Queue
function Add-ExpoReply([string]$Command, [int]$ExitCode, [string]$Message) {
    $responses.Enqueue(@($Command, $ExitCode, $Message))
}
function Invoke-OfflineExpo {
    if ($env:EXPO_NO_TELEMETRY -ne "1") { throw "Expo CLI telemetry must be disabled during sign-in." }
    $command, $code, $message = $responses.Dequeue()
    if ($PWD.Path -ne $PSScriptRoot -or ($args -join " ") -cne $command) {
        throw "Unexpected Expo command or directory."
    }
    $script:LASTEXITCODE = $code
    if ($code -ne 0 -and $command -eq "whoami") { Write-Error $message }
    elseif ($message) { Write-Output $message }
}

Add-ExpoReply "whoami" 0 "example-user"
$instructions = Connect-PhoneExpo $PSScriptRoot 6>&1
if ("$instructions" -notmatch 'Expo Go.*example-user') { throw "Missing phone account instructions." }
Add-ExpoReply "whoami" 1 "Not logged in"
Add-ExpoReply "login --browser" 0 "Logged in"
Add-ExpoReply "whoami" 0 "$([char]27)[32macct_123$([char]27)[39m"
$instructions = (Connect-PhoneExpo $PSScriptRoot 6>&1) -join "`n"
if ($instructions -notmatch 'Expo Go.*\(acct_123\)') { throw "Login was not verified." }
Add-ExpoReply "whoami" 1 "Not logged in"
Add-ExpoReply "login --browser" 1 ""
Assert-Failure { Connect-PhoneExpo $PSScriptRoot 6>$null } "sign-in did not finish"
Add-ExpoReply "whoami" 1 "Not logged in"
Add-ExpoReply "login --browser" 0 ""
Add-ExpoReply "whoami" 1 "Not logged in"
Assert-Failure { Connect-PhoneExpo $PSScriptRoot 6>$null } "still shows you as signed out"
Add-ExpoReply "whoami" 1 "Network failure"
Assert-Failure { Connect-PhoneExpo $PSScriptRoot } "Could not check"
foreach ($invalid in "", "Not logged in", "anonymous", "robot", "build (robot)", "one`ntwo") {
    Add-ExpoReply "whoami" 0 $invalid
    Assert-Failure { Connect-PhoneExpo $PSScriptRoot } "personal account"
}
if ($responses.Count -or $PWD.Path -ne $originalDirectory) { throw "Incorrect CLI sequence or directory." }
if ($env:EXPO_NO_TELEMETRY -cne $originalTelemetry) { throw "Sign-in changed the caller's telemetry preference." }

Write-Host "Expo sign-in checks passed."
