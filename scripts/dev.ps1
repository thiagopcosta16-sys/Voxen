param(
  [switch]$Build
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$nodeBin = Join-Path $env:LOCALAPPDATA "VOXEN-devtools\node"
$rustBin = Join-Path $env:USERPROFILE ".cargo\bin"
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"

if (Test-Path -LiteralPath $nodeBin) {
  $env:PATH = "$nodeBin;$env:PATH"
}
if (Test-Path -LiteralPath $rustBin) {
  $env:PATH = "$rustBin;$env:PATH"
}

if (-not (Test-Path -LiteralPath $vswhere)) {
  throw "Visual Studio Installer não foi encontrado. Instale as ferramentas C++ do Visual Studio."
}

$vcvars = & $vswhere -latest -products "*" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find "VC\Auxiliary\Build\vcvars64.bat"
if (-not $vcvars) {
  throw "As ferramentas C++ x64 do Visual Studio não foram encontradas."
}

$npmScript = if ($Build) { "build" } else { "dev" }
$cmdFile = Join-Path $env:TEMP "voxen-dev.cmd"
$serverProcess = $null

if (-not $Build) {
  $nodeExe = Join-Path $nodeBin "node.exe"
  if (-not (Test-Path -LiteralPath $nodeExe)) {
    $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
  }
  $serverScript = Join-Path $repoRoot "server\signaling.js"
  $serverProcess = Start-Process -FilePath $nodeExe -ArgumentList @("`"$serverScript`"") -WindowStyle Hidden -PassThru
  Start-Sleep -Milliseconds 500
  if ($serverProcess.HasExited) {
    throw "O servidor local de sinalização não iniciou. Confira se a porta 17315 está livre."
  }
}

$cmdText = @"
@echo off
call "$vcvars"
if errorlevel 1 exit /b 1
set "PATH=%LOCALAPPDATA%\VOXEN-devtools\node;%USERPROFILE%\.cargo\bin;%PATH%"
cd /d "$repoRoot"
npm.cmd run $npmScript
"@
Set-Content -LiteralPath $cmdFile -Value $cmdText -Encoding Ascii
try {
  & cmd.exe /c $cmdFile
  $exitCode = $LASTEXITCODE
} finally {
  if ($serverProcess -and -not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id
  }
}
exit $exitCode
