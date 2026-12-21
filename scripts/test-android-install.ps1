[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Serial,
  [Parameter(Mandatory)][string]$Apk,
  [switch]$Upgrade
)
$ErrorActionPreference = 'Stop'
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
$tools = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory | Where-Object Name -Match '^\d+\.\d+\.\d+$' |
  Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1
$package = 'com.sushifyyyy.studio'
$expected = 'c614e3fc95395d6cf48e30552ebde97fac4fea9683ee97432060465cb954bf7c'
$Apk = (Resolve-Path -LiteralPath $Apk).Path
$signature = & "$($tools.FullName)\apksigner.bat" verify --print-certs $Apk
if ($LASTEXITCODE -ne 0 -or !($signature -match "certificate SHA-256 digest: $expected$")) {
  throw 'Expected the original signed Sushifyyyy release.'
}
$info = & "$($tools.FullName)\aapt.exe" dump badging $Apk
if ($LASTEXITCODE -ne 0 -or !($info -match "^package: name='$([regex]::Escape($package))'")) {
  throw 'Wrong APK package.'
}
function Invoke-DeviceCommand {
  param([string[]]$Arguments)
  $result = & $adb -s $Serial @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Android command failed. $result" }
  $result
}
Invoke-DeviceCommand @('shell','getprop','ro.product.model')
Invoke-DeviceCommand @('shell','getprop','ro.build.version.release')
Invoke-DeviceCommand @('shell','getprop','ro.product.cpu.abilist')
$installed = Invoke-DeviceCommand @('shell','pm','list','packages',$package)
$existing = $installed -contains "package:$package"
if ($existing -and !$Upgrade) { throw 'Already installed. Use -Upgrade only for an intended update.' }
$installArgs = @('install','--no-streaming')
if ($Upgrade) { $installArgs += '-r' }
$installArgs += $Apk
Invoke-DeviceCommand $installArgs
$launch = Invoke-DeviceCommand @('shell','am','start','-W','-n',"$package/.MainActivity")
$launch
if (!($launch -match 'Status: ok')) { throw 'Android could not start the activity.' }
Start-Sleep -Seconds 15
$processId = & $adb -s $Serial shell pidof $package
if (!$processId) { throw 'App exited during startup. Check AndroidRuntime for this package.' }
$activities = Invoke-DeviceCommand @('shell','dumpsys','activity','activities')
if (!($activities -match "(?i)(ResumedActivity|topResumedActivity).*com\.sushifyyyy\.studio/")) {
  throw 'App is running but not in the foreground. Check the device screen.'
}
Write-Output "PASS installed and resumed $package (PID $processId)."
