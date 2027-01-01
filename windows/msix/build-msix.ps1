param([switch]$SkipTests,[string]$NodePath)
$ErrorActionPreference='Stop'
$msixDir=$PSScriptRoot
$winDir=Split-Path $msixDir -Parent
$root=Split-Path $winDir -Parent
Set-Location -LiteralPath $root

# 1. Build PocketNode.exe and validate source inventory
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $winDir 'build.ps1') -Force
if($LASTEXITCODE -ne 0){throw 'PocketNode.exe build failed'}

# 2. Locate 64-bit Node.js 24.18+ executable to bundle in runtime\node.exe
if(!$NodePath){
 $NodePath=(Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
 if(!$NodePath -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")){$NodePath="$env:ProgramFiles\nodejs\node.exe"}
}
if(!$NodePath -or !(Test-Path -LiteralPath $NodePath)){throw 'Node.js 24.18+ x64 executable not found for MSIX bundling.'}

# 3. Locate Windows SDK makeappx.exe
$makeappx=(Get-Command makeappx.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
if(!$makeappx){
 $makeappx=Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter 'makeappx.exe' -ErrorAction SilentlyContinue |
  Where-Object {$_.FullName -match '\\x64\\'} | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if(!$makeappx){throw 'Windows SDK makeappx.exe not found. Install Windows 10/11 SDK or run via GitHub Actions.'}

# 4. Stage MSIX package contents
$stage=Join-Path $msixDir 'stage'
if(Test-Path -LiteralPath $stage){Remove-Item -LiteralPath $stage -Recurse -Force}
New-Item -ItemType Directory -Force $stage | Out-Null

$files=Get-Content -LiteralPath (Join-Path $winDir 'package-files.txt') | Where-Object {$_ -and !$_.StartsWith('#') -and $_ -ne 'PocketNode-Uninstall.exe'}
foreach($file in $files){
 $dest=Join-Path $stage $file
 $destDir=Split-Path $dest -Parent
 if(!(Test-Path -LiteralPath $destDir)){New-Item -ItemType Directory -Force $destDir | Out-Null}
 Copy-Item -LiteralPath (Join-Path $root $file) -Destination $dest -Force
}

New-Item -ItemType Directory -Force (Join-Path $stage 'runtime') | Out-Null
Copy-Item -LiteralPath $NodePath -Destination (Join-Path $stage 'runtime\node.exe') -Force
Copy-Item -LiteralPath (Join-Path $msixDir 'AppxManifest.xml') -Destination (Join-Path $stage 'AppxManifest.xml') -Force
Copy-Item -LiteralPath (Join-Path $msixDir 'Assets') -Destination (Join-Path $stage 'Assets') -Recurse -Force

$outMsix=Join-Path $root 'PocketNode-0.23.0-x64.msix'
if(Test-Path -LiteralPath $outMsix){Remove-Item -LiteralPath $outMsix -Force}
& $makeappx pack /d $stage /p $outMsix /o
if($LASTEXITCODE -ne 0){throw 'makeappx pack failed'}

Remove-Item -LiteralPath $stage -Recurse -Force
$hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $outMsix).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($outMsix+'.sha256') -Encoding ASCII -Value "$hash  PocketNode-0.23.0-x64.msix"
Write-Host "MSIX built successfully: $outMsix"
