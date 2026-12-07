& node (Join-Path $PSScriptRoot "../backend.mjs") build.docker @args
exit $LASTEXITCODE
