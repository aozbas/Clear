# No real downloads or changes to PATH, installed tools, or the user's cache.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "phone_tools.ps1")

function Assert-Failure([scriptblock]$Run, [string]$Pattern) {
    try { & $Run } catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected an error matching $Pattern."
}

$abc = [Text.Encoding]::ASCII.GetBytes("abc")
$digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
Confirm-PhoneArchive $abc SHA256 $digest
Assert-Failure { Confirm-PhoneArchive $abc SHA512 $digest } "verification failed"
Assert-Failure { Confirm-PhoneArchive @(1, 2, 3) SHA256 $digest } "verification failed"
if (Test-PhonePython "C:\Microsoft\WindowsApps\python.exe") { throw "Accepted the Store shortcut." }

# Run the real probe with simulated Windows extension ABIs, without installing other Pythons.
function Invoke-TestPythonAbi {
    $probe = $args[-1]
    & python.exe -I -B -c "import sysconfig; sysconfig.get_config_vars()['SOABI'] = '$abi'; $probe"
}
foreach ($abi in "cp313-win_amd64", "cp313t-win_amd64", "cp313-win_arm64", "cp312-win_amd64") {
    $compatible = $abi -eq "cp313-win_amd64"
    if ((Test-PhonePython Invoke-TestPythonAbi) -ne $compatible -or
        (Test-PhonePython Invoke-TestPythonAbi -Runtime) -ne $compatible) {
        throw "Incorrect Python compatibility result for $abi."
    }
}

$root = "C:\Offline Tools"
$installed = @{}
$downloads = @()
$system = $false
function Get-Command {
    [CmdletBinding()]
    param([string]$Name, [string]$CommandType)
    if ($Name.StartsWith($root)) { return [pscustomobject]@{ Source = $Name } }
    if ($system) {
        [pscustomobject]@{ Source = "system-$Name" }
        [pscustomobject]@{ Source = "other-$Name" }
    }
}
function Test-PhonePython($File) {
    return $File -eq "system-python" -or ($File -like "$root\*\tools\python.exe" -and $installed.Count -gt 0)
}
function Test-PhoneNode($File) {
    return $File -eq "system-node" -or ($File -like "$root\*\node.exe" -and $installed.Count -eq 2)
}
function Test-Path($LiteralPath) { return $installed.ContainsKey($LiteralPath) -or $LiteralPath.EndsWith("\npm.cmd") }
function Install-PhoneTool($Folder, $Url, $Algorithm, $Digest) {
    if ($Url -notmatch '^https://(api\.nuget\.org|nodejs\.org)/' -or
        $Digest -notmatch '^[a-f0-9]+$' -or $Digest.Length * 4 -ne [int]$Algorithm.Substring(3)) {
        throw "Expected pinned runtime downloads."
    }
    $script:downloads += $Url
    $installed.Add($Folder, $true)
}

Assert-Failure { Get-PhoneTools $root -ValidateOnly } "Python 3.13"
if ($downloads.Count) { throw "Validation downloaded a runtime." }
$tools = Get-PhoneTools $root
if ($downloads.Count -ne 2 -or $tools.Python -notlike "$root\*" -or $tools.Node -notlike "$root\*") {
    throw "First start did not install missing tools."
}
$again = Get-PhoneTools $root
if ($downloads.Count -ne 2 -or $again.Python -ne $tools.Python -or $again.Node -ne $tools.Node) {
    throw "Second start failed to reuse both runtimes."
}
$system = $true
$tools = Get-PhoneTools $root
if ($downloads.Count -ne 2 -or $tools.Python -ne "system-python" -or $tools.Node -ne "system-node") {
    throw "Did not prefer compatible installed tools."
}
Write-Host "Phone runtime checks passed."
