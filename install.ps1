# Installs crew for Claude Code on Windows: builds it, puts crew.exe on the user PATH, installs the
# /crew command, and adds the SessionStart/SessionEnd hooks so every session joins the crew.
#   pwsh -File install.ps1 -Tags windows,maintainer,github [-Hub host:4747] [-Token secret]
# Run it again after `git pull` to update; it changes nothing it already set.
param(
    [string]$Tags = "windows",
    [string]$Hub = "",
    [string]$Token = ""
)
$ErrorActionPreference = "Stop"
$repo = $PSScriptRoot

Write-Host "building crew (velt build --release)..."
Push-Location $repo
try { velt build --release; if ($LASTEXITCODE -ne 0) { throw "velt build failed" } } finally { Pop-Location }

$bin = Join-Path $HOME ".crew\bin"
New-Item -ItemType Directory -Force $bin | Out-Null
Copy-Item (Join-Path $repo "target\velt\crew.exe") (Join-Path $bin "crew.exe") -Force
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (($userPath -split ";") -notcontains $bin) {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$bin", "User")
    Write-Host "added $bin to your PATH (new terminals see it)"
}
$env:Path = "$env:Path;$bin"

[Environment]::SetEnvironmentVariable("CREW_TAGS", $Tags, "User")
if ($Hub -ne "") { [Environment]::SetEnvironmentVariable("CREW_HUB", $Hub, "User") }
if ($Token -ne "") { [Environment]::SetEnvironmentVariable("CREW_TOKEN", $Token, "User") }

$claude = Join-Path $HOME ".claude"
New-Item -ItemType Directory -Force (Join-Path $claude "commands") | Out-Null
Copy-Item (Join-Path $repo "claude\commands\crew.md") (Join-Path $claude "commands\crew.md") -Force

# Hooks in ~/.claude/settings.json, by absolute path so they work before PATH is refreshed.
$exe = (Join-Path $bin "crew.exe") -replace "\\", "/"
$settingsPath = Join-Path $claude "settings.json"
$settings = if (Test-Path $settingsPath) { Get-Content $settingsPath -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
if (-not $settings.PSObject.Properties["hooks"]) { $settings | Add-Member hooks ([pscustomobject]@{}) }
foreach ($pair in @(@("SessionStart", "session-start", 10), @("SessionEnd", "session-end", 5))) {
    $evName, $sub, $secs = $pair
    $cmd = "`"$exe`" $sub"
    $entries = @()
    if ($settings.hooks.PSObject.Properties[$evName]) {
        # Drop an older crew hook (another path or version), keep everyone else's.
        $entries = @($settings.hooks.$evName | Where-Object { -not ($_.hooks | Where-Object { $_.command -match "crew(\.exe)?`"? $sub" }) })
    }
    $entries += [pscustomobject]@{ hooks = @([pscustomobject]@{ type = "command"; command = $cmd; timeout = $secs }) }
    $settings.hooks | Add-Member $evName $entries -Force
}
if (Test-Path $settingsPath) { Copy-Item $settingsPath "$settingsPath.bak" -Force }
[IO.File]::WriteAllText($settingsPath, ($settings | ConvertTo-Json -Depth 20))  # UTF-8, no BOM
Write-Host "hooks added to $settingsPath (backup: settings.json.bak)"

Write-Host ""
& (Join-Path $bin "crew.exe") who | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Host "hub reachable. New Claude Code sessions join the crew with tags: $Tags" }
else { Write-Host "no hub found yet: start one (crew hub) or pass -Hub host:4747. Sessions join once it's up." }
