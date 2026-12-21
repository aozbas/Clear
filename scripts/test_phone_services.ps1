# No processes, network calls, package installs or filesystem changes. Simulate both services,
# including a delayed Metro response, an early exit, and a listener that changes during startup.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "phone_services.ps1")
$wrapper = Get-Content -LiteralPath (Join-Path $root "Start-Clear.cmd") -Raw
if (-not $wrapper.Contains('-File "%~dp0scripts\start_clear.ps1" %*')) {
    throw "Start-Clear.cmd must pass arguments to the Clear launcher."
}
foreach ($file in "scripts\start_clear.ps1", "backend\run_for_phone.ps1") {
    $errors = $null
    $tree = [Management.Automation.Language.Parser]::ParseFile((Join-Path $root $file), [ref]$null, [ref]$errors)
    if ($errors.Count) { throw $errors[0] }
    if ($file -eq "scripts\start_clear.ps1") {
        # Exercise only the startup block, without running setup or touching the network.
        $invoke = $tree.Find({
            param($node)
            $node -is [Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq "Invoke-PhoneStartup"
        }, $true)
        $launch = $invoke.CommandElements[1].ScriptBlock.GetScriptBlock()
    }
}

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}
function Assert-Failure([scriptblock]$Run, [string]$Pattern) {
    try { & $Run } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected an error matching $Pattern."
}

$ip = "192.168.1.42"
$window = [pscustomobject]@{ Id = 40; HasExited = $false }
$server = [pscustomobject]@{ LocalPort = 8000; OwningProcess = 41; LocalAddress = $ip }
$metro = [pscustomobject]@{ LocalPort = 8081; OwningProcess = 42; LocalAddress = "::" }
$model = '{"mode":"model","model_version":"v1","min_prediction_confidence":0.6,"classifier_sha256":"a","gate_sha256":"b","model_checkpoint_present":true,"photo_gate_present":true}' | ConvertFrom-Json
$mock = '{"mode":"mock","model_version":"mock","min_prediction_confidence":0.6,"classifier_sha256":null,"gate_sha256":null,"model_checkpoint_present":false,"photo_gate_present":false}' | ConvertFrom-Json
$backendReply = $model | ConvertTo-Json | ConvertFrom-Json
$backendReply | Add-Member -NotePropertyName status -NotePropertyValue "ready"
$backendReply | Add-Member -NotePropertyName pid -NotePropertyValue 41
$project = Join-Path $root "mobile"
$metroReply = @{
    StatusCode = 200
    Headers = @{ "X-React-Native-Project-Root" = [Uri]::EscapeDataString($project) }
    Content = "packager-status:running"
}
Assert-True (Test-MetroResponse $metroReply $project) "Metro must accept an encoded path."
Assert-True (-not (Test-MetroResponse $metroReply $root)) "Wrong project accepted."
Assert-True (-not (Test-BackendResponse $backendReply $mock 41)) "Model mistaken for mock."
Assert-True (-not (Test-BackendResponse $backendReply $model 42)) "Listener PID ignored."
foreach ($field in $model.PSObject.Properties) {
    $wrong = $backendReply | ConvertTo-Json | ConvertFrom-Json
    $wrong.($field.Name) = "changed"
    Assert-True (-not (Test-BackendResponse $wrong $model 41)) "Mismatched $($field.Name) accepted."
}
$mockReply = $mock | ConvertTo-Json | ConvertFrom-Json
$mockReply | Add-Member -NotePropertyName status -NotePropertyValue "ready"
$mockReply | Add-Member -NotePropertyName pid -NotePropertyValue 41
Assert-True (Test-BackendResponse $mockReply $mock 41) "Mock failed with no weights."
Assert-True (-not (Test-BackendResponse $mockReply $model 41)) "Scripted backend accepted as real."
$mockReply.PSObject.Properties.Remove("gate_sha256")
Assert-True (-not (Test-BackendResponse $mockReply $mock 41)) "Incomplete response accepted."

# Controlled Windows process, transport, clock and state file operations.
$sessions = @{}
$ticks = 0
$changeOwner = $false
function Get-PhoneListener($Port) { if ($Port -eq 8000) { return $server }; return $metro }
function Get-PhoneStartTime($ProcessId) { return "start-$ProcessId" }
function Get-CimInstance { return [pscustomobject]@{ ParentProcessId = 40 } }
function New-Item { }
function Set-Content($LiteralPath) { process { $sessions[$LiteralPath] = [string]$_ } }
function Get-Content($LiteralPath) { return $sessions[$LiteralPath] }
function Start-Sleep {
    $script:ticks++
    if ($script:ticks -gt 3) { throw "Readiness never succeeded." }
    $script:metroReply.Content = [Text.Encoding]::UTF8.GetBytes("packager-status:running")
}
function Invoke-WebRequest($Uri, [int]$MaximumRedirection) {
    if ($MaximumRedirection -ne 0) { throw "Redirects must be refused." }
    if ($Uri -eq "http://${ip}:8000/ready") {
        return @{ StatusCode = 200; Content = ($backendReply | ConvertTo-Json) }
    }
    if ($Uri -ne "http://${ip}:8081/status") { throw "Unexpected URL." }
    if ($script:changeOwner) { $script:metro.OwningProcess++ }
    return $metroReply
}

$backendPath = Join-Path $root "fake-backend.json"
$metroPath = Join-Path $root "fake-expo.json"
Assert-Failure { Test-RunningPhoneService 8000 $ip "backend" $root $backendPath $model } "already in use"
Wait-PhoneService $window 8000 $ip "backend" $root $backendPath $model 30
Assert-True (Test-RunningPhoneService 8000 $ip "backend" $root $backendPath $model) "Valid backend reuse failed."
Assert-Failure { Test-RunningPhoneService 8000 $ip "backend" $project $backendPath $model } "already in use"
Assert-Failure { Test-RunningPhoneService 8000 $ip "backend" $root $backendPath $mock } "failed verification"
Assert-Failure { Test-RunningPhoneService 8000 "192.168.1.99" "backend" $root $backendPath $model } "already in use"
$sessions[$backendPath] = $sessions[$backendPath].Replace("start-41", "previous")
Assert-Failure { Test-RunningPhoneService 8000 $ip "backend" $root $backendPath $model } "already in use"

$window.HasExited = $true
Assert-Failure { Wait-PhoneService $window 8081 $ip "Expo" $root $metroPath $null 30 } "exited"
$window.HasExited = $false
Assert-Failure { Wait-PhoneService $window 8081 $ip "Expo" $root $metroPath $null 0 } "in time"
$changeOwner = $true
Assert-Failure { Wait-PhoneService $window 8081 $ip "Expo" $root $metroPath $null 30 } "listener changed"
Assert-True (-not $sessions.ContainsKey($metroPath)) "Failed Metro launch left a session."
$changeOwner = $false
$metroReply.Content = "starting"
Wait-PhoneService $window 8081 $ip "Expo" $root $metroPath $null 30
Assert-True ($ticks -eq 1) "Readiness did not wait for Metro."
Assert-True (Test-RunningPhoneService 8081 $ip "Expo" $root $metroPath $null) "Valid Metro reuse failed."

# Stub the process and job APIs. Only a new window can join the launch's job.
& {
    $projectRoot = "C:\Test User's Clear"
    $mobileDir = Join-Path $projectRoot "mobile"
    $python = "C:\Test User's Tools\python.exe"
    $nodePath = "C:\Node"
    $lanIp = $ip
    $apiUrl = "http://${ip}:8000"
    $backendPort = 8000
    $expoPort = 8081
    $backendRecord = $backendPath
    $expoRecord = $metroPath
    $backendIdentity = $model
    $mock = $false
    function Write-Step { }
    function Set-ProcessVariable($Name, $Value) {
        if ($Name -eq "EXPO_NO_TELEMETRY") { $state.Telemetry = $Value }
    }
    function New-PhoneStartupJob {
        $job = [pscustomobject]@{ Members = @() }
        $job | Add-Member ScriptMethod Add {
            param($handle)
            if ($state.Gates[-1].WaitOne(0)) { throw "Window started before assignment." }
            if ($failure -eq "assignment" -and $handle -eq "Expo") { throw "assignment failed" }
            $this.Members += $handle
        }
        $job | Add-Member ScriptMethod Abort { $state.Stopped += $this.Members }
        $job | Add-Member ScriptMethod Dispose { $state.Closed++ }
        return $job
    }
    function Start-Process($FilePath, $WorkingDirectory, $ArgumentList, [switch]$PassThru) {
        if ($FilePath -ne "powershell.exe" -or -not $PassThru) { throw "Unexpected shell." }
        if ($ArgumentList -notmatch "OpenExisting\('([^']+)'\)") { throw "Missing startup gate." }
        $gate = [Threading.EventWaitHandle]::OpenExisting($Matches[1])
        $state.Gates += $gate
        $service = if ($WorkingDirectory -eq $projectRoot) { "backend" } else { "Expo" }
        if ($service -eq "Expo" -and $state.Telemetry -ne "1") {
            throw "Expo CLI telemetry must be disabled before starting Metro."
        }
        if ($service -eq "backend" -and -not $ArgumentList.Contains("-PythonCommand 'C:\Test User''s Tools\python.exe'")) {
            throw "Python path was not escaped."
        }
        $child = [pscustomobject]@{ Handle = $service; HasExited = $false; Gate = $gate }
        $child | Add-Member ScriptMethod Kill { $state.Stopped += $this.Handle }
        $state.Started += $service
        return $child
    }
    function Wait-PhoneService($Window) {
        if (-not $Window.Gate.WaitOne(0)) { throw "Assigned window did not start." }
        if ($failure -eq $Window.Handle) { throw "startup failed" }
    }
    function Test-RunningPhoneService { return $failure -ne "final" }
    function Check-Startup($backendRunning, $expoRunning, $failure, $expected) {
        $state = [pscustomobject]@{
            Started = @(); Stopped = @(); Gates = @(); Closed = 0
            Telemetry = $env:EXPO_NO_TELEMETRY
        }
        try {
            if ($failure) {
                Assert-Failure { Invoke-PhoneStartup $launch 6>$null } "startup failed|assignment failed|backend stopped"
            } else {
                Invoke-PhoneStartup $launch 6>$null
            }
            Assert-True (($state.Started -join ",") -eq $expected) "Unexpected new windows."
            Assert-True ($state.Telemetry -ceq $env:EXPO_NO_TELEMETRY) "Metro changed the caller's telemetry preference."
            $stopped = if ($failure) { $expected } else { "" }
            Assert-True ((($state.Stopped | Sort-Object) -join ",") -eq $stopped) "Wrong windows stopped."
            Assert-True ($state.Closed -eq [int][bool]$expected) "Job was leaked or created for existing sessions."
        } finally {
            foreach ($gate in $state.Gates) { $gate.Dispose() }
        }
    }
    Check-Startup $false $false "" "backend,Expo"
    Check-Startup $false $false "backend" "backend"
    Check-Startup $false $false "Expo" "backend,Expo"
    Check-Startup $false $false "assignment" "backend,Expo"
    Check-Startup $false $false "final" "backend,Expo"
    Check-Startup $true $false "Expo" "Expo"
    Check-Startup $false $true "final" "backend"
    Check-Startup $true $true "final" ""
}
Write-Host "Phone launcher service checks passed."
