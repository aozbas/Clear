# Install the complete locked inventory even with a production or omit setting in npm.
function Install-PhoneAppPackages([string]$MobileDir) {
    Push-Location -LiteralPath $MobileDir
    try {
        & npm.cmd ci --include=dev --include=optional --no-fund --no-audit --prefer-offline
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed. The reason is above." }
    } finally {
        Pop-Location
    }
}

# Expo Go on a physical iPhone checks the account on both devices. Let the project's
# Expo CLI manage the browser login and its credentials.
function Get-PhoneExpoCommand {
    $command = ".\node_modules\.bin\expo.cmd"
    if (-not (Test-Path -LiteralPath $command -PathType Leaf)) {
        throw "Expo CLI is missing. Run npm ci --include=dev --include=optional in the mobile folder and start Clear again."
    }
    return $command
}

function Get-PhoneExpoAccount($Command) {
    # SDK 58 sends "Not logged in" to stderr with exit code 1. A network error also
    # exits with 1, but must not trigger a new login. PowerShell 5.1 wraps stderr in errors.
    $ErrorActionPreference = "Continue"
    $PSNativeCommandUseErrorActionPreference = $false
    $lines = @(& $Command whoami 2>&1)
    if ($LASTEXITCODE -eq 1 -and ($lines -join "`n") -cmatch '(?m)^Not logged in\s*$') {
        return $null
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Could not check the Expo account. Check your internet connection and run npx expo whoami in the mobile folder."
    }
    $stdout = ($lines | Where-Object { $_ -is [string] }) -join "`n"
    $username = ($stdout -replace '\x1b\[[0-9;]*m', '').Trim()
    if ($username -notmatch '^[A-Za-z0-9_.-]+$' -or $username -in "robot", "anonymous") {
        throw "Expo did not confirm a personal account. Run npx expo login in the mobile folder and try again."
    }
    return $username
}

function Connect-PhoneExpo([string]$MobileDir) {
    $previousTelemetry = $env:EXPO_NO_TELEMETRY
    Push-Location -LiteralPath $MobileDir
    try {
        $env:EXPO_NO_TELEMETRY = "1"
        $command = Get-PhoneExpoCommand
        $username = Get-PhoneExpoAccount $command
        if (-not $username) {
            Write-Host "  Expo Go needs a free Expo account. You can create one at https://expo.dev/signup."
            Write-Host "  Follow Expo's link to sign in on this PC, then return to this window."
            & $command login --browser
            if ($LASTEXITCODE -ne 0) {
                throw "Expo sign-in did not finish. Start Clear again to retry."
            }
            $username = Get-PhoneExpoAccount $command
            if (-not $username) {
                throw "Expo still shows you as signed out. Run npx expo login in the mobile folder and try again."
            }
        }
        Write-Host "  On your iPhone, sign in to Expo Go with the same account as this PC ($username)."
    } finally {
        $env:EXPO_NO_TELEMETRY = $previousTelemetry
        Pop-Location
    }
}
