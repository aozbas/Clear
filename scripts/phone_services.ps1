# Shared checks for new and existing Clear backend and Expo sessions.
# Keep compatible with Windows PowerShell 5.1, used by Start-Clear.cmd.

function Set-PhoneNetworkEnvironment([string]$Address) {
    $env:ALLOWED_HOSTS = "localhost,127.0.0.1,testserver,$Address"
    $env:CORS_ORIGINS = "http://localhost:8081,http://${Address}:8081"
}

function Get-PhoneBackendIdentity([string]$Python, [string]$Checker, [bool]$MockMode, [string]$Address) {
    if (-not (Test-Path -LiteralPath $Python)) { return $null }
    $arguments = @("-B", $Checker)
    if ($MockMode) { $arguments += "--mock" }
    $previousHosts = $env:ALLOWED_HOSTS
    $previousOrigins = $env:CORS_ORIGINS
    try {
        Set-PhoneNetworkEnvironment $Address
        $details = & $Python @arguments 2>$null
        if ($LASTEXITCODE -eq 0) { return ($details | ConvertFrom-Json) }
    } catch { }
    finally {
        $env:ALLOWED_HOSTS = $previousHosts
        $env:CORS_ORIGINS = $previousOrigins
    }
    return $null
}

function Get-PhoneListener([int]$Port) {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
    if ($listeners.Count -gt 1) { throw "More than one listener uses port $Port. Close the other servers and try again." }
    if ($listeners.Count -eq 1) { return $listeners[0] }
}

# A Windows job tracks new windows and their descendants, even if a window
# exits first. Closing the handle on success leaves both services running.
function New-PhoneStartupJob {
    if (-not ("ClearPhoneJob" -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public sealed class ClearPhoneJob : IDisposable {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(SafeFileHandle job, uint exitCode);

    readonly SafeFileHandle job = CreateJobObject(IntPtr.Zero, null);
    public ClearPhoneJob() {
        if (job.IsInvalid) throw new Win32Exception();
    }
    public void Add(IntPtr process) {
        if (!AssignProcessToJobObject(job, process)) throw new Win32Exception();
    }
    public void Abort() {
        if (!TerminateJobObject(job, 1)) throw new Win32Exception();
    }
    public void Dispose() { job.Dispose(); }
}
'@
    }
    return [ClearPhoneJob]::new()
}

function Invoke-PhoneStartup([scriptblock]$Start) {
    $startup = [pscustomobject]@{ Job = $null; Gates = @() }
    $ready = $false
    try {
        & $Start $startup
        $ready = $true
    } finally {
        if ($startup.Job) {
            try {
                if (-not $ready) { $startup.Job.Abort() }
            } catch {
                Write-Warning "Close the newly opened Clear windows. Cleanup failed: $_"
            } finally {
                $startup.Job.Dispose()
            }
        }
        foreach ($gate in $startup.Gates) { $gate.Dispose() }
    }
}

function Start-PhoneWindow($Startup, [string]$Directory, [string]$Command) {
    if (-not $Startup.Job) { $Startup.Job = New-PhoneStartupJob }
    # Do not let a fast shell spawn a child before it joins this launch's job.
    # Keep the named event open until the service has started, even on a slow PC.
    $name = "Local\Clear-" + [guid]::NewGuid().ToString("N")
    $gate = [Threading.EventWaitHandle]::new($false, "AutoReset", $name)
    $Startup.Gates += $gate
    $run = "if ([Threading.EventWaitHandle]::OpenExisting('$name').WaitOne(30000)) { $Command }"
    $window = Start-Process -FilePath "powershell.exe" -WorkingDirectory $Directory -PassThru `
        -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"$run`""
    try {
        $Startup.Job.Add($window.Handle)
    } catch {
        # This window is still waiting and does not belong to the job yet.
        if (-not $window.HasExited) { $window.Kill() }
        throw
    }
    [void]$gate.Set()
    return $window
}

function Test-PhoneOwnership([int]$ProcessId, [int]$WindowId) {
    # Both Python and npm can run several levels below the window the launcher owns.
    $current = $ProcessId
    for ($depth = 0; $depth -lt 8 -and $current -gt 0; $depth++) {
        if ($current -eq $WindowId) { return $true }
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $current" -ErrorAction SilentlyContinue
        if (-not $process) { break }
        $current = [int]$process.ParentProcessId
    }
    return $false
}

function Get-PhoneStartTime([int]$ProcessId) {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    return $process.StartTime.ToUniversalTime().Ticks.ToString()
}

function New-PhoneRecord($Listener, [int]$WindowId, [string]$Root, [string]$Address, [string]$Service) {
    $owner = [int]$Listener.OwningProcess
    if ($Service -eq "backend" -and $Listener.LocalAddress -ne $Address) {
        throw "The backend is listening on another address."
    }
    if (-not (Test-PhoneOwnership $owner $WindowId)) {
        throw "The listener on port $($Listener.LocalPort) does not belong to this launch."
    }
    return [pscustomobject]@{
        service = $Service
        project = $Root
        address = $Address
        windowId = $WindowId
        windowStart = Get-PhoneStartTime $WindowId
        listenerId = $owner
        listenerStart = Get-PhoneStartTime $owner
    }
}

function Test-PhoneRecord($Record, $Listener, [string]$Root, [string]$Address, [string]$Service) {
    # Check start times as well as PIDs. A PID can be reused after a previous launch exits.
    try {
        $actual = New-PhoneRecord $Listener $Record.windowId $Root $Address $Service
        foreach ($field in $actual.PSObject.Properties) {
            if ($field.Value -cne $Record.($field.Name)) { return $false }
        }
        return $true
    } catch { return $false }
}

function Test-BackendResponse($Reply, $Expected, [int]$ListenerId) {
    if (-not $Expected -or -not $Reply) { return $false }
    if ($Reply.status -cne "ready" -or $Reply.pid -ne $ListenerId) { return $false }
    foreach ($field in $Expected.PSObject.Properties) {
        $value = $Reply.PSObject.Properties[$field.Name]
        if ($null -eq $value -or -not [object]::Equals($field.Value, $value.Value)) { return $false }
    }
    return $true
}

function Test-MetroResponse($Reply, [string]$MobileDir) {
    if (-not $Reply) { return $false }
    $content = $Reply.Content
    if ($content -is [byte[]]) { $content = [Text.Encoding]::UTF8.GetString($content) }
    if ($content -cne "packager-status:running") { return $false }
    # Metro URL-encodes this path and waits for the bundler before sending the status body.
    $header = [string]$Reply.Headers["X-React-Native-Project-Root"]
    if (-not $header) { return $false }
    $path = [Uri]::UnescapeDataString($header)
    return [IO.Path]::GetFullPath($path).TrimEnd("\") -eq [IO.Path]::GetFullPath($MobileDir).TrimEnd("\")
}

function Test-PhoneService($Listener, [string]$Address, [string]$Service, [string]$Root, $Expected) {
    $url = "http://${Address}:$($Listener.LocalPort)"
    try {
        if ($Service -eq "backend") {
            $reply = Invoke-WebRequest -Uri "$url/ready" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 30
            if ($reply.StatusCode -ne 200) { return $false }
            $body = $reply.Content
            if ($body -is [byte[]]) { $body = [Text.Encoding]::UTF8.GetString($body) }
            return Test-BackendResponse ($body | ConvertFrom-Json) $Expected $Listener.OwningProcess
        }
        $reply = Invoke-WebRequest -Uri "$url/status" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 5
        return $reply.StatusCode -eq 200 -and (Test-MetroResponse $reply (Join-Path $Root "mobile"))
    } catch { return $false }
}

function Test-RunningPhoneService([int]$Port, [string]$Address, [string]$Service, [string]$Root,
                                  [string]$RecordPath, $Expected) {
    $listener = Get-PhoneListener $Port
    if (-not $listener) { return $false }
    $record = $null
    try {
        $record = Get-Content -LiteralPath $RecordPath -Encoding UTF8 -Raw -ErrorAction Stop | ConvertFrom-Json
    } catch { }
    if (-not (Test-PhoneRecord $record $listener $Root $Address $Service)) {
        throw "Port $Port is already in use. Close the previous $Service or other program before starting this checkout."
    }
    if (-not (Test-PhoneService $listener $Address $Service $Root $Expected)) {
        throw "The running $Service failed verification. Check the mode, model files and packages, then close the $Service window and start again."
    }
    return $true
}

function Wait-PhoneService($Window, [int]$Port, [string]$Address, [string]$Service, [string]$Root,
                           [string]$RecordPath, $Expected, [int]$Seconds) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if ($Window.HasExited) { throw "The $Service exited before it was ready. Check its startup errors and try again." }
        $listener = Get-PhoneListener $Port
        if ($listener) {
            $record = New-PhoneRecord $listener $Window.Id $Root $Address $Service
            if (Test-PhoneService $listener $Address $Service $Root $Expected) {
                if ($Window.HasExited -or -not (Test-PhoneRecord $record (Get-PhoneListener $Port) $Root $Address $Service)) {
                    throw "The $Service stopped or its listener changed during startup."
                }
                New-Item -ItemType Directory -Path (Split-Path -Parent $RecordPath) -Force | Out-Null
                $record | ConvertTo-Json | Set-Content -LiteralPath $RecordPath -Encoding UTF8
                return
            }
        }
        Write-Host -NoNewline "."
        Start-Sleep -Seconds 2
    }
    throw "The $Service did not pass its readiness checks in time. Check the network and retry."
}
