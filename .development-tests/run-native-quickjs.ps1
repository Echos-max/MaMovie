param([string]$Compiler = 'gcc.exe')
$ErrorActionPreference = 'Stop'
$gcc = (Get-Command $Compiler -CommandType Application).Source
$oldPath = $env:Path
$out = Join-Path ([System.IO.Path]::GetTempPath()) ('marco-qjs-' + [Guid]::NewGuid().ToString('N'))
$folder = New-Item -ItemType Directory -Path $out
Push-Location -LiteralPath (Split-Path -Path $PSScriptRoot -Parent)
try {
    $env:Path = (Split-Path -Path $gcc -Parent) + ';' + $oldPath
    $q = 'modules/marco-quickjs/ios'
    foreach ($test in @('quickjs-module-loader-smoke', 'quickjs-bridge')) {
        $inputs = @(".development-tests/$test.c", '.development-tests/windows-quickjs-host.c',
            "$q/quickjs-ng/quickjs.c", "$q/quickjs-ng/dtoa.c", "$q/quickjs-ng/libregexp.c", "$q/quickjs-ng/libunicode.c")
        & $gcc -std=gnu11 -D_GNU_SOURCE -O1 "-I$q" "-I$q/quickjs-ng" @inputs -lm -lbcrypt -o "$out/$test.exe"
        if ($LASTEXITCODE -ne 0) { throw "Compiling $test failed." }
    }
    & "$out/quickjs-module-loader-smoke.exe"
    if ($LASTEXITCODE -ne 0) { throw 'QuickJS module loader test failed.' }
    node .development-tests/quickjs-port.test.cjs "$out/quickjs-bridge.exe"
    if ($LASTEXITCODE -ne 0) { throw 'QuickJS Spider test failed.' }
} finally {
    $env:Path = $oldPath
    Pop-Location
    foreach ($name in @('quickjs-module-loader-smoke.exe', 'quickjs-bridge.exe')) {
        $file = Join-Path $folder.FullName $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    if (!(Get-ChildItem -LiteralPath $folder.FullName -Force)) { Remove-Item -LiteralPath $folder.FullName }
}
