& node (Join-Path $PSScriptRoot "../backend.mjs") run.docker @args
exit $LASTEXITCODE
