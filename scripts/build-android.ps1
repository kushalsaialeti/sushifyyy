[CmdletBinding()]
param([switch]$Preview, [switch]$Bundle)
$ErrorActionPreference = 'Stop'
if ($Preview -and $Bundle) { throw 'Choose an APK preview or a release bundle.' }
Set-Location (Split-Path -Parent $PSScriptRoot)
function Invoke-SushifyCheck {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Check failed: $Program $($Arguments[0])" }
}
if (!$Preview) {
  Invoke-SushifyCheck 'npm.cmd' @('run','release:check')
  Invoke-SushifyCheck 'npm.cmd' @('audit','--audit-level=moderate')
}
foreach ($task in @('check:android-config','typecheck','lint','test:release','admin:build')) {
  Invoke-SushifyCheck 'npm.cmd' @('run',$task)
}
$env:NODE_ENV = 'production'
$env:CI = '1'
$task = if ($Preview) { 'assembleStudioPreview' } elseif ($Bundle) { 'bundleRelease' } else { 'assembleRelease' }
$abi = if ($Preview) { 'arm64-v8a' } else { 'arm64-v8a,armeabi-v7a' }
Push-Location android
try {
  Invoke-SushifyCheck '.\gradlew.bat' @(":app:$task","-PreactNativeArchitectures=$abi",'--max-workers=1','--console=plain')
  $folder = 'app\build\outputs'
  if ($Bundle) {
    $artifact = Join-Path $folder 'bundle\release\app-release.aab'
    Invoke-SushifyCheck 'jarsigner.exe' @('-verify',$artifact)
    $signer = & keytool.exe -printcert -jarfile $artifact
    if ($LASTEXITCODE -ne 0 -or $signer -match 'CN=Android Debug' -or !($signer -match 'SHA256:')) { throw 'Check bundle signature.' }
  } else {
    $filename = if ($Preview) { 'studioPreview\app-studioPreview.apk' } else { 'release\app-release.apk' }
    $artifact = Join-Path "$folder\apk" $filename
    $tools = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory | Where-Object Name -Match '^\d+\.\d+\.\d+$' |
      Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1
    $signature = & "$($tools.FullName)\apksigner.bat" verify --verbose --print-certs $artifact
    if ($LASTEXITCODE -ne 0 -or (!$Preview -and $signature -match 'CN=Android Debug')) { throw 'Invalid APK signing identity.' }
    if (!$Preview -and (!($signature -match 'Verified using v2 scheme .*: true') -or
        !($signature -match 'Verified using v3 scheme .*: true'))) {
      throw 'Expected both APK v2 and v3 signatures.'
    }
    $signature | Select-String 'SHA-256 digest'
    $info = & "$($tools.FullName)\aapt.exe" dump badging $artifact
    $package = if ($Preview) { 'com.sushifyyyy.studio.preview' } else { 'com.sushifyyyy.studio' }
    if ($LASTEXITCODE -ne 0 -or !($info -match "package: name='$([regex]::Escape($package))'") -or
        $info -match 'application-debuggable|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|READ_MEDIA_|SYSTEM_ALERT_WINDOW|android.permission.RECORD_AUDIO|android.permission.CAMERA') {
      throw 'Unexpected application identity, debug flag or Android permissions.'
    }
    $tree = & "$($tools.FullName)\aapt.exe" dump xmltree $artifact AndroidManifest.xml
    if ($LASTEXITCODE -ne 0 -or $tree -match 'android:extractNativeLibs.*0x0$') {
      throw 'APK must permit installer extraction of native libraries.'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $artifact).Path)
    try {
      $required = @('assets/index.android.bundle')
      foreach ($architecture in $abi.Split(',')) {
        $required += "lib/$architecture/libreactnative.so", "lib/$architecture/libhermesvm.so"
      }
      foreach ($entry in $required) {
        if ($archive.GetEntry($entry).Length -le 0) { throw "Missing APK content: $entry" }
      }
    } finally { $archive.Dispose() }
    Invoke-SushifyCheck "$($tools.FullName)\zipalign.exe" @('-c','-P','16','4',$artifact)
  }
  Invoke-SushifyCheck 'node.exe' @((Join-Path $PSScriptRoot 'android-checksum.mjs'), $artifact)
  if ($Preview) { Write-Warning 'Private test APK only. Uses a development signing key.' }
  Write-Output (Resolve-Path $artifact).Path
} finally { Pop-Location }
