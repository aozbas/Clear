# Windows PowerShell 5.1 and PowerShell 7. Only the launcher's children use these copies.
function Confirm-PhoneArchive([byte[]]$Bytes, [string]$Algorithm, [string]$Digest) {
    $hash = [Security.Cryptography.HashAlgorithm]::Create($Algorithm)
    try {
        $actual = [BitConverter]::ToString($hash.ComputeHash($Bytes)).Replace("-", "")
        if ($actual -ne $Digest) { throw "$Algorithm verification failed. Nothing was extracted." }
    } finally { $hash.Dispose() }
}

function Install-PhoneTool([string]$Folder, [string]$Url, [string]$Algorithm, [string]$Digest) {
    if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64" -and $env:PROCESSOR_ARCHITEW6432 -ne "AMD64") {
        throw "Automatic setup supports Windows x64. See the manual setup in mobile/README.md."
    }

    Add-Type -AssemblyName System.Net.Http
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.MaxResponseContentBufferSize = 64MB
    $client.Timeout = [TimeSpan]::FromMinutes(5)
    try {
        Write-Host "  Downloading $Url"
        $bytes = $client.GetByteArrayAsync($Url).GetAwaiter().GetResult()
        Confirm-PhoneArchive $bytes $Algorithm $Digest

        # A stopped download or extraction must never be treated as an installed runtime.
        # Keep the staging path short for Windows PowerShell's MAX_PATH limit.
        $stage = Join-Path (Split-Path -Parent $Folder) ([IO.Path]::GetRandomFileName())
        $stream = [IO.MemoryStream]::new($bytes, $false)
        $zip = [IO.Compression.ZipArchive]::new($stream)
        try {
            [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip, $stage)
            [IO.Directory]::Move($stage, $Folder)
        } finally {
            $zip.Dispose()
            $stream.Dispose()
        }
    } catch {
        throw "Could not set up $Folder. $($_.Exception.Message) See manual setup in mobile/README.md."
    } finally {
        $client.Dispose()
    }
}

function Test-PhonePython([string]$File, [switch]$Runtime) {
    # Avoid opening the Microsoft Store when Windows has only the python.exe shortcut.
    if (-not $File -or $File -like "*\Microsoft\WindowsApps\python*.exe" -or $File -like "*\py.exe") { return $false }
    # The pinned CPU wheels require regular x64 CPython 3.13. Free-threaded builds use cp313t.
    $modules = if ($Runtime) { "pip" } else { "venv, ensurepip" }
    try {
        & $File -I -B -c "import sys, sysconfig, $modules; sys.exit(sysconfig.get_config_var('SOABI') != 'cp313-win_amd64')" 2>$null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

function Find-PhonePython([string]$Command = "python") {
    $python = Get-Command $Command -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($python -and (Test-PhonePython $python.Source)) { return $python.Source }
    if ($Command -notin "python", "python.exe") { return $null }

    # Both the Python install manager and the legacy launcher list installed paths with
    # -0p. A launch command such as py -3.13 could install a missing runtime.
    $launcher = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $launcher) { return $null }
    # Windows PowerShell 5.1 can turn a harmless stderr heading into a terminating error.
    $previous = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $versions = @(& $launcher.Source -0p 2>$null)
    } catch { return $null }
    finally { $ErrorActionPreference = $previous }
    if ($LASTEXITCODE -ne 0) { return $null }
    foreach ($line in $versions) {
        if ($line -match '^\s*-(?:V:)?3\.13(?:-64|\[-64\])?\s+\*?\s*([a-z]:\\.+\\python\.exe)\s*$') {
            $file = $Matches[1]
            if (Test-PhonePython $file) { return $file }
        }
    }
    return $null
}

function Test-PhoneNode([string]$File) {
    if (-not $File) { return $false }
    try {
        $version = [version]((& $File --version).Trim().TrimStart("v"))
        return $LASTEXITCODE -eq 0 -and (
            ($version.Major -eq 22 -and $version.Minor -ge 13) -or
            ($version.Major -eq 24 -and $version.Minor -ge 3) -or $version.Major -ge 26
        )
    } catch { return $false }
}

# Pinned hashes from nodejs.org/dist/v22.24.0/SHASUMS256.txt and the NuGet catalog
# entry for the Python Software Foundation's python 3.13.17 package.
function Get-PhoneTools([string]$Root, [switch]$ValidateOnly) {
    $python = Find-PhonePython
    if (-not $python) {
        $folder = Join-Path $Root "python-3.13.17"
        $file = Join-Path $folder "tools\python.exe"
        if (-not (Test-Path -LiteralPath $folder) -and -not $ValidateOnly) {
            Write-Host "  Installing Python 3.13 for Clear (15 MB)..."
            Install-PhoneTool $folder "https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg" SHA512 `
                "0E667928BB4F19573C6CD88F65133B2E07B243A5C716F335B56AA66BB9EC6F82328256D22C3A29E23A0276AC5C6A6D786211FEAB524890AD1E56629196C6B29C"
        }
        if (-not (Test-PhonePython $file)) {
            throw "Standard CPython 3.13 (Windows x64) is missing or incomplete. Run normal setup or check $folder."
        }
        $python = $file
    }

    $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
    if (-not $node -or -not $npm -or -not (Test-PhoneNode $node.Source)) {
        $folder = Join-Path $Root "node-22.24.0"
        $nodeDir = Join-Path $folder "node-v22.24.0-win-x64"
        $file = Join-Path $nodeDir "node.exe"
        if (-not (Test-Path -LiteralPath $folder) -and -not $ValidateOnly) {
            Write-Host "  Installing Node.js and npm for Clear (36 MB)..."
            Install-PhoneTool $folder "https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip" SHA256 `
                "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366"
        }
        if (-not (Test-PhoneNode $file) -or -not (Test-Path -LiteralPath (Join-Path $nodeDir "npm.cmd"))) {
            throw "Node.js and npm are missing or incomplete. Run normal setup or check $folder."
        }
        $node = Get-Command $file -CommandType Application -ErrorAction Stop
    }
    return [pscustomobject]@{ Python = $python; Node = $node.Source }
}
