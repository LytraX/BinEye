# Builds Read format's PE samples into -Out from the sources beside this script, which it copies
# there first (the compilers see relative names only):
#   pe-x86.dll, pe-x64.dll, pe-arm64.dll  sample.c, sample.def, sample.rc, ordlib.def
#   pe-arm64ec.dll, pe-arm64x.dll         the same, ARM64EC (and ARM64 beside it for ARM64X)
#   pe-clr.dll                            Sample.cs
#
# The committed samples were built on Windows 11 x64 with:
#   Visual Studio 18 Community, MSVC 14.50.35717 (cl 19.50, link, lib), and rc of the Windows SDK
#   10.0.26100, through vcvarsall.bat (x64_x86, x64, x64_arm64);
#   Roslyn's csc 5.4.0 (MSBuild\Current\Bin\Roslyn in the same Visual Studio).
# /Brepro and -deterministic make the output depend on the inputs alone; /pdbaltpath:sample.pdb
# keeps the build's folder out of the debug directory. The output names (pe32-x86.dll …, clr.dll)
# are the ones the samples were linked as; each is copied to its sample's name at the end.
#
#   pwsh build.ps1 -Out <an empty folder outside the repo>
param([Parameter(Mandatory = $true)][string]$Out)
$ErrorActionPreference = 'Stop'

$vs = 'C:\Program Files\Microsoft Visual Studio\18\Community'
$vcvars = "$vs\VC\Auxiliary\Build\vcvarsall.bat"
$csc = "$vs\MSBuild\Current\Bin\Roslyn\csc.exe"

New-Item -ItemType Directory -Force -Path $Out | Out-Null
foreach ($f in 'sample.c', 'sample.def', 'ordlib.def', 'sample.rc', 'Sample.cs') {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $Out
}
Push-Location $Out
try {
  # One cmd.exe with the environment vcvarsall.bat sets, its commands after it (!VAR! expands
  # after vcvarsall.bat has run)
  function Invoke-Vc([string]$arch, [string[]]$commands) {
    $line = "call `"$vcvars`" $arch >nul && " + ($commands -join ' && ')
    & cmd.exe /v:on /c $line
    if ($LASTEXITCODE -ne 0) { throw "failed ($arch): $line" }
  }

  $link = '/nologo /dll /Brepro /debug /pdbaltpath:sample.pdb'
  $libs = 'kernel32.lib user32.lib delayimp.lib /delayload:user32.dll'
  foreach ($t in @(
      @('x64_x86', 'x86', 'pe32-x86'),
      @('x64', 'x64', 'pe32plus-x64'),
      @('x64_arm64', 'arm64', 'pe32plus-arm64'))) {
    $arch, $machine, $name = $t
    Invoke-Vc $arch @(
      "lib /nologo /def:ordlib.def /machine:$machine /out:ordlib-$name.lib >nul",
      "rc /nologo /fo sample-$name.res sample.rc",
      "cl /nologo /c /O1 /MD /GS- /Brepro /Fosample-$name.obj sample.c",
      "link $link /machine:$machine /def:sample.def /out:$name.dll sample-$name.obj sample-$name.res ordlib-$name.lib $libs")
  }

  # ARM64EC: the x64-compatible ABI on ARM64. ARM64X: ARM64 and ARM64EC code in one image, its
  # native exports from the same .def
  Invoke-Vc 'x64_arm64' @(
    'set "LIB=!VCToolsInstallDir!lib\arm64ec;!LIB!"',
    'lib /nologo /def:ordlib.def /machine:arm64ec /out:ordlib-ec.lib >nul',
    'lib /nologo /def:ordlib.def /machine:arm64 /out:ordlib-a.lib >nul',
    'rc /nologo /fo sample-ec.res sample.rc',
    'cl /nologo /c /O1 /MD /GS- /Brepro /arm64EC /Fosample-ec.obj sample.c',
    "link $link /machine:arm64ec /def:sample.def /out:pe32plus-arm64ec.dll sample-ec.obj sample-ec.res ordlib-ec.lib $libs",
    'cl /nologo /c /O1 /MD /GS- /Brepro /Fosample-a64.obj sample.c',
    "link $link /machine:arm64x /defArm64Native:sample.def /def:sample.def /out:pe32plus-arm64x.dll sample-a64.obj sample-ec.obj sample-ec.res ordlib-a.lib ordlib-ec.lib $libs")

  & $csc -nologo -target:library -deterministic -debug- -out:clr.dll Sample.cs
  if ($LASTEXITCODE -ne 0) { throw 'csc failed' }

  $names = @{
    'pe32-x86.dll' = 'pe-x86.dll'; 'pe32plus-x64.dll' = 'pe-x64.dll';
    'pe32plus-arm64.dll' = 'pe-arm64.dll'; 'pe32plus-arm64ec.dll' = 'pe-arm64ec.dll';
    'pe32plus-arm64x.dll' = 'pe-arm64x.dll'; 'clr.dll' = 'pe-clr.dll'
  }
  foreach ($k in $names.Keys) { Copy-Item -LiteralPath $k -Destination $names[$k] }
} finally {
  Pop-Location
}
