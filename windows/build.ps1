param([switch]$Launch,[switch]$Installer,[switch]$Force)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root
$csc=Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $csc)){throw '64-bit .NET Framework 4.7.2 or later is required.'}
$version='1.0.2903.40'
$libs=@('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')
$ready=(Test-Path -LiteralPath 'PocketNode.exe') -and (Test-Path -LiteralPath 'windows\desktop-0.23.0.built')
foreach($name in $libs){if(!(Test-Path -LiteralPath $name)){$ready=$false}}
if($Force -or !$ready){
 $haveLibs=$true
 foreach($name in $libs){if(!(Test-Path -LiteralPath $name)){$haveLibs=$false}}
 if(!$haveLibs){
 $pkg=Join-Path $PSScriptRoot "Microsoft.Web.WebView2.$version.nupkg"
 if(!(Test-Path -LiteralPath $pkg)){
  Write-Host 'First run needs the Microsoft WebView2 SDK from NuGet (one-time download).'
  Write-Host 'The desktop dashboard will run locally after this step. No Pocket Node cloud server is used.'
  $answer=Read-Host 'Download the official SDK and compile the desktop app? [Y/N]'
  if($answer -notmatch '^[yY]$'){throw 'Cancelled. You may place the pinned NuGet package in the windows folder and try again.'}
  [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
  $part=$pkg+'.partial'
  try{
   Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $part
   Move-Item -LiteralPath $part -Destination $pkg
  }finally{if(Test-Path -LiteralPath $part){Remove-Item -LiteralPath $part -Force}}
 }
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $stage=Join-Path $PSScriptRoot ('sdk-'+[Guid]::NewGuid().ToString('N'))
 try{
  [IO.Compression.ZipFile]::ExtractToDirectory($pkg,$stage)
  $core=Join-Path $stage 'lib\net462\Microsoft.Web.WebView2.Core.dll'
  $forms=Join-Path $stage 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
  $loader=Get-ChildItem -LiteralPath $stage -Filter 'WebView2Loader.dll' -Recurse |
    Where-Object {$_.FullName -match '[\\/](x64|win-x64)[\\/]'} | Select-Object -First 1
  if(!(Test-Path -LiteralPath $core) -or !(Test-Path -LiteralPath $forms) -or !$loader){throw 'WebView2 SDK package is missing the expected .NET Framework / x64 files.'}
  Copy-Item -LiteralPath $core,$forms,$loader.FullName -Destination $root -Force
 }finally{if(Test-Path -LiteralPath $stage){Remove-Item -LiteralPath $stage -Recurse -Force}}
 }
 $opts=@('/nologo','/target:winexe','/platform:x64','/optimize+','/win32icon:windows\app.ico','/r:System.Windows.Forms.dll','/r:System.Drawing.dll')
 $facade=Join-Path (Split-Path $csc -Parent) 'Facades\System.Runtime.dll'
 if(Test-Path -LiteralPath $facade){$opts+=('/r:'+$facade)}
 & $csc @opts '/r:Microsoft.Web.WebView2.Core.dll' '/r:Microsoft.Web.WebView2.WinForms.dll' '/out:PocketNode.exe' 'windows\Tray.cs' 'windows\DesktopWindow.cs' 'windows\ReleaseInfo.cs' 'windows\Requirements.cs' 'windows\InstallSupport.cs' '/r:Microsoft.CSharp.dll'
 if($LASTEXITCODE -ne 0){throw 'Desktop launcher compilation failed. Check the output above.'}
 Set-Content -LiteralPath 'windows\desktop-0.23.0.built' -Value '0.23.0'
 Write-Host 'PocketNode.exe built successfully.'
}
if($Installer){
 Add-Type -AssemblyName System.IO.Compression
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $opts=@('/nologo','/target:winexe','/platform:x64','/optimize+','/win32icon:windows\app.ico','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:Microsoft.CSharp.dll','/resource:windows\package-files.txt,package-files.txt')
 $facade=Join-Path (Split-Path $csc -Parent) 'Facades\System.Runtime.dll'
 if(Test-Path -LiteralPath $facade){$opts+=('/r:'+$facade)}
 $common=@('windows\ReleaseInfo.cs','windows\InstallSupport.cs')
 & $csc @opts '/out:PocketNode-Uninstall.exe' @common 'windows\Uninstall.cs'
 if($LASTEXITCODE -ne 0){throw 'Uninstaller compilation failed'}
 & node release-package.mjs --manifest windows/payload.manifest
 if($LASTEXITCODE -ne 0){throw 'Package validation failed'}
 $files=Get-Content -LiteralPath 'windows\package-files.txt' | Where-Object {$_ -and !$_.StartsWith('#')}
 $payload=Join-Path $PSScriptRoot 'payload.zip'
 $zip=[IO.Compression.ZipArchive]::new([IO.File]::Create($payload),[IO.Compression.ZipArchiveMode]::Create)
 try{
  foreach($file in $files){[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $root $file),$file)}
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $PSScriptRoot 'payload.manifest'),'PocketNode.manifest')
 }finally{$zip.Dispose()}
 & $csc @opts '/r:System.IO.Compression.dll' '/r:System.IO.Compression.FileSystem.dll' '/resource:windows\payload.zip,payload.zip' '/out:PocketNode-Setup.exe' @common 'windows\Setup.cs' 'windows\Requirements.cs'
 if($LASTEXITCODE -ne 0){throw 'Setup compilation failed'}
 $check=Start-Process -FilePath (Join-Path $root 'PocketNode-Setup.exe') -ArgumentList '--verify' -PassThru -Wait
 if($check.ExitCode -ne 0){throw 'Setup integrity verification failed'}
 $hash=(Get-FileHash -Algorithm SHA256 -LiteralPath 'PocketNode-Setup.exe').Hash.ToLowerInvariant()
 Set-Content -LiteralPath 'PocketNode-Setup.exe.sha256' -Encoding ASCII -Value "$hash  PocketNode-Setup.exe"
 Write-Host 'Unsigned installer built and payload verified.'
}
if($Launch){Start-Process -FilePath (Join-Path $root 'PocketNode.exe') -WorkingDirectory $root}
