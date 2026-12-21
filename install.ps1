# Installs crew for Claude Code on Windows: builds it, puts crew.exe on the user PATH, installs the
# /crew command, and adds the SessionStart/SessionEnd/Stop hooks so every session joins the crew
# and keeps its crew watch running.
#   pwsh -File install.ps1 -Tags windows,maintainer,github [-Hub host:4747] [-Token secret]
#   pwsh -File install.ps1 ... -RunHub [-HubData <file>] [-Repo owner/name] [-Tunnel quick|token|<name>]
#   pwsh -File install.ps1 ... -RunRunner [-Roots C:\code,D:\work] [-NoBypass] [-Profiles name=dir,...] [-DefaultProfile name]
#   ... -Unattended   the hub and runner start with Windows, signed in or not (asks your password once)
# -RunHub also makes this machine the hub: it builds the dashboard (web/dist) and registers a
# scheduled task, `crew-hub`, that starts the hub at logon, and starts it now. -RunRunner registers
# `crew-runner`, which starts Claude Code sessions for the crew in the -Roots directories.
# Run it again after `git pull` to update; it changes nothing it already set.
param(
    [string]$Tags = "windows",
    [string]$Hub = "",
    [string]$Token = "",
    [switch]$RunHub,
    [string]$HubData = "",
    [Alias("Repo")][string]$GitHubRepo = "",  # not $Repo: PowerShell names ignore case, and $repo is this folder
    [string]$Tunnel = "",
    [string]$TunnelToken = "",
    [string]$PublicUrl = "",
    [switch]$RunRunner,
    [string]$Roots = "",
    [switch]$NoBypass,
    [switch]$AllowBypass,  # the old opt-in: bypass is allowed by default now; accepted, changes nothing
    [string]$Profiles = "",
    [string]$DefaultProfile = "",
    [string]$AlertWebhook = "",
    [string]$MaxSessions = "",
    # The hub and runner start when Windows starts, whether or not anyone signs in (a Windows
    # Update restart while you're away), as you, with your password stored for the tasks.
    [switch]$Unattended
)
$ErrorActionPreference = "Stop"
$repo = $PSScriptRoot
$taskName = "crew-hub"

# Registering the hub's and runner's scheduled tasks needs an elevated PowerShell. Find out now, not
# after the build: run again elevated (a UAC prompt), or say how.
if ($RunHub -or $RunRunner) {
    $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        $again = @("-NoExit", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"")
        foreach ($p in $PSBoundParameters.GetEnumerator()) {
            if ($p.Value -is [switch]) { if ($p.Value.IsPresent) { $again += "-$($p.Key)" } }
            else { $again += "-$($p.Key)"; $again += "`"$($p.Value)`"" }
        }
        $shell = (Get-Process -Id $PID).Path
        # A session under a service (session 0) has no desktop to show a UAC prompt on.
        $canAsk = [Environment]::UserInteractive -and (Get-Process -Id $PID).SessionId -ne 0
        if ($canAsk) {
            Write-Host "-RunHub/-RunRunner register scheduled tasks, which needs an elevated PowerShell: asking Windows (UAC)..."
            try {
                Start-Process -FilePath $shell -ArgumentList $again -Verb RunAs -WorkingDirectory $repo | Out-Null
                Write-Host "the install goes on in the elevated window (it stays open: read how it went there)"
                exit 0
            } catch {
                throw "not elevated, and the UAC prompt was declined: run install.ps1 from a PowerShell opened with 'Run as administrator'"
            }
        }
        throw ("-RunHub/-RunRunner need an elevated PowerShell, and this one can't show a UAC prompt (no desktop: a session started by a service?). " +
            "On the machine's desktop, in a PowerShell opened with 'Run as administrator', run: & `"$PSCommandPath`" " + (($again | Select-Object -Skip 6) -join " "))
    }
}

Write-Host "building crew (velt build --release)..."
Push-Location $repo
try { velt build --release; if ($LASTEXITCODE -ne 0) { throw "velt build failed" } } finally { Pop-Location }

$bin = Join-Path $HOME ".crew\bin"
New-Item -ItemType Directory -Force $bin | Out-Null
# A running crew (the hub, a `crew watch`) holds crew.exe open, and Windows can't overwrite a
# running executable, but it can rename one: the old file moves aside and goes once nothing runs it.
$exePath = Join-Path $bin "crew.exe"
if (Test-Path $exePath) { Rename-Item $exePath (".crew.exe.old-" + [guid]::NewGuid().ToString("N")) }
Copy-Item (Join-Path $repo "target\velt\crew.exe") $exePath
# The hub and runner run under `crew supervise` (updates from the dashboard, rolled back by
# themselves when bad), from a copy only this script replaces: a bad release can't break it.
$supervisor = Join-Path $bin "crew-supervisor.exe"
if (Test-Path $supervisor) { Rename-Item $supervisor (".crew.exe.old-" + [guid]::NewGuid().ToString("N")) }
Copy-Item (Join-Path $repo "target\velt\crew.exe") $supervisor
Get-ChildItem $bin -Filter ".crew.exe.old-*" -Force | Remove-Item -Force -ErrorAction SilentlyContinue
# An install from source is what runs now: the hub and runner start from it, not from an update.
Remove-Item (Join-Path $HOME ".crew\update-hub.json"), (Join-Path $HOME ".crew\update-runner.json") -Force -ErrorAction SilentlyContinue

# Ends a crew hub or runner however it was started: its supervisor first (or it starts it again),
# then the process itself (stopping the task ends the supervisor, not what it started).
function Stop-CrewProcess($role) {
    Get-CimInstance Win32_Process -Filter "Name = 'crew-supervisor.exe'" |
        Where-Object { $_.CommandLine -match "supervise\s+$role(\s|$)" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name = 'crew.exe'" |
        Where-Object { $_.CommandLine -match "`"?crew(\.exe)?`"?\s+$role(\s|$)" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (($userPath -split ";") -notcontains $bin) {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$bin", "User")
    Write-Host "added $bin to your PATH (new terminals see it)"
}
$env:Path = "$env:Path;$bin"

# ~/.crew/env: the settings every crew command reads (hooks don't see a fresh user environment).
$envFile = Join-Path $HOME ".crew\env"
$lines = @(if (Test-Path $envFile) { Get-Content $envFile })
function Set-CrewSetting($name, $value) {
    $script:lines = @($script:lines | Where-Object { $_ -notmatch "^export $name=" }) + "export $name=$value"
}
# Tags given, or none set yet: running it again to update keeps the machine's tags.
if ($PSBoundParameters.ContainsKey("Tags") -or -not ($lines | Where-Object { $_ -match "^export CREW_TAGS=" })) { Set-CrewSetting "CREW_TAGS" $Tags }
# Where crew's own releases are: this checkout's GitHub origin (as install.sh does). Not -Repo,
# the project the crew works on, whose releases are not crew builds.
$origin = ""
try { $origin = (git -C $repo remote get-url origin 2>$null) } catch { }
$origin = "$origin" -replace '^(https://github\.com/|git@github\.com:)', '' -replace '\.git$', ''
if ($origin -match '^[^/\s]+/[^/\s]+$') { Set-CrewSetting "CREW_RELEASE_REPO" $origin }
if ($Hub -ne "") { Set-CrewSetting "CREW_HUB" $Hub }
if ($Token -ne "") { Set-CrewSetting "CREW_TOKEN" $Token }
if ($Roots -ne "") { Set-CrewSetting "CREW_RUNNER_ROOTS" $Roots }
if ($Tunnel -ne "") { Set-CrewSetting "CREW_TUNNEL" $Tunnel }
if ($TunnelToken -ne "") { Set-CrewSetting "CREW_TUNNEL_TOKEN" $TunnelToken }
if ($PublicUrl -ne "") { Set-CrewSetting "CREW_PUBLIC_URL" $PublicUrl }
if ($Profiles -ne "") { Set-CrewSetting "CREW_PROFILES" ($Profiles -replace "\\", "/") }
if ($DefaultProfile -ne "") { Set-CrewSetting "CREW_DEFAULT_PROFILE" $DefaultProfile }
if ($AlertWebhook -ne "") { Set-CrewSetting "CREW_ALERT_WEBHOOK" $AlertWebhook }
if ($MaxSessions -ne "") { Set-CrewSetting "CREW_MAX_SESSIONS" $MaxSessions }
if ($Tunnel -ne "" -and -not ($lines | Where-Object { $_ -match "^export CREW_TOKEN=." })) {
    throw "-Tunnel puts the hub on the internet: pass -Token <secret> too"
}
if ($RunRunner) {
    $claudeCmd = Get-Command claude -ErrorAction SilentlyContinue
    if (-not $claudeCmd) { throw "-RunRunner: claude is not on your PATH" }
    # The native claude.exe by path; an npm install (claude.ps1/claude.cmd) the runner finds
    # through PATH itself, and runs its .cmd shim under cmd.exe.
    if ($claudeCmd.Source -like "*.exe") { Set-CrewSetting "CREW_CLAUDE" ($claudeCmd.Source -replace "\\", "/") }
    # Codex is optional: a runner offers ~/.codex* profiles only where it is installed.
    $codexCmd = Get-Command codex -ErrorAction SilentlyContinue
    if ($codexCmd -and $codexCmd.Source -like "*.exe") { Set-CrewSetting "CREW_CODEX" ($codexCmd.Source -replace "\\", "/") }
}
[IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"))

# The password the tasks run with when -Unattended: asked once, given to Task Scheduler, which
# keeps it (not this script, nor any file). Your account password, not a Windows Hello PIN.
$taskCred = $null
if ($Unattended -and ($RunHub -or $RunRunner)) {
    Write-Host "-Unattended: the crew tasks will start with Windows, signed in or not, as $env:USERDOMAIN\$env:USERNAME."
    Write-Host "Task Scheduler needs your account password for that (not your PIN); it keeps it, crew doesn't."
    $taskCred = Get-Credential -UserName "$env:USERDOMAIN\$env:USERNAME" -Message "Your Windows account password, for the crew tasks"
    if (-not $taskCred) { throw "-Unattended needs your account password" }
}

# Registers (and starts) a crew task. At logon, or with -Unattended at startup too, as you whether
# signed in or not; every minute after that a hub or runner that died is started again (a run
# still going makes a repeat do nothing).
function Register-CrewTask($name, $action) {
    $repeat = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)).Repetition
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $logon.Repetition = $repeat
    $triggers = @($logon)
    if ($Unattended) {
        $boot = New-ScheduledTaskTrigger -AtStartup
        $boot.Delay = "PT1M"   # the network and services first
        $boot.Repetition = $repeat
        $triggers = @($boot, $logon)
    }
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -StartWhenAvailable -MultipleInstances IgnoreNew
    # Normal priority: a task's default (7, below normal) starves the hub while builds keep the
    # machine busy, so it took minutes to start and to answer.
    $settings.Priority = 4
    if ($Unattended) {
        Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $settings `
            -User $taskCred.UserName -Password $taskCred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null
    } else {
        Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
    }
    Start-ScheduledTask -TaskName $name
}

if ($RunHub) {
    Write-Host "building the dashboard (npm run build in web)..."
    Push-Location (Join-Path $repo "web")
    try {
        npm ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
        npm run build; if ($LASTEXITCODE -ne 0) { throw "dashboard build failed" }
    } finally { Pop-Location }
    if ($HubData -eq "") { $HubData = Join-Path $HOME ".crew\hub-state.json" }
    $log = Join-Path $HOME ".crew\hub.log"
    $hubArgs = "hub --data `"$HubData`" --web `"$(Join-Path $repo 'web\dist')`""
    if ($GitHubRepo -ne "") { $hubArgs += " --repo $GitHubRepo" }
    # crew.exe under a headless console host: no window, and no PowerShell or pipe in between
    # (a PowerShell wrapper could take minutes to start crew on a busy machine). The hub writes
    # ~/.crew/hub.log itself (--log).
    $hubArgs += " --log `"$log`""
    # crew supervise runs the hub (from ~/.crew/versions/<tag> after an update from the dashboard)
    # and goes back to the version before by itself when a new one fails.
    $action = New-ScheduledTaskAction -Execute "conhost.exe" `
        -Argument "--headless `"$supervisor`" supervise $hubArgs"
    $old = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($old -and $old.State -eq "Running") { Stop-ScheduledTask -TaskName $taskName }
    # Stopping the task ends its supervisor, not the crew.exe it started; a hub left running (or
    # one started by hand) keeps the port, and the new one would fail to bind.
    Stop-CrewProcess "hub"
    Start-Sleep 1
    if (Test-Path $log) { Move-Item $log "$log.1" -Force }   # each install starts a fresh log
    Register-CrewTask $taskName $action
    # The local network reaches the hub through a port rule: Windows' own prompt makes a rule for
    # one crew.exe path, and an update runs the hub from another (~/.crew/versions/<tag>), which
    # nobody is there to allow. TCP 4747 for the hub, UDP 47470 for discovery, the local subnet only.
    foreach ($fw in @(@("crew hub (TCP 4747, local network)", "TCP", 4747), @("crew discovery (UDP 47470, local network)", "UDP", 47470))) {
        $fwName, $proto, $fwPort = $fw
        if (-not (Get-NetFirewallRule -DisplayName $fwName -ErrorAction SilentlyContinue)) {
            New-NetFirewallRule -DisplayName $fwName -Direction Inbound -Action Allow -Protocol $proto -LocalPort $fwPort -RemoteAddress LocalSubnet -Profile Any | Out-Null
            Write-Host "firewall: allowed $proto $fwPort from the local network (survives updates)"
        }
    }
    Start-Sleep 3
    # The hub's own machine reaches it locally, whatever CREW_HUB other machines use.
    if ($Hub -eq "") { $env:CREW_HUB = "127.0.0.1:4747" }
    $when = if ($Unattended) { "starts with Windows, signed in or not" } else { "starts at logon" }
    Write-Host "hub registered as scheduled task '$taskName' ($when; log: $log, state: $HubData)"
}

if ($RunRunner) {
    $runnerTask = "crew-runner"
    $log = Join-Path $HOME ".crew\runner.log"
    $runnerArgs = "runner --log `"$log`""
    if ($NoBypass) { $runnerArgs += " --no-bypass" }
    $action = New-ScheduledTaskAction -Execute "conhost.exe" `
        -Argument "--headless `"$supervisor`" supervise $runnerArgs" -WorkingDirectory $HOME
    $old = Get-ScheduledTask -TaskName $runnerTask -ErrorAction SilentlyContinue
    if ($old -and $old.State -eq "Running") { Stop-ScheduledTask -TaskName $runnerTask }
    Stop-CrewProcess "runner"
    Register-CrewTask $runnerTask $action
    $where = if ($Roots -ne "") { $Roots } else { $HOME }
    Write-Host "runner registered as scheduled task '$runnerTask' (log: $log); sessions may start in: $where"
}

# Every Claude Code config directory: ~/.claude, ~/.claude-* and $env:CLAUDE_CONFIG_DIR.
$exe = (Join-Path $bin "crew.exe") -replace "\\", "/"
$dirs = @(Get-ChildItem -Directory -Force $HOME | Where-Object { $_.Name -eq ".claude" -or $_.Name -like ".claude-*" } | ForEach-Object { $_.FullName })
if ($env:CLAUDE_CONFIG_DIR) { $dirs += $env:CLAUDE_CONFIG_DIR }
if ($dirs.Count -eq 0) { $dirs = @(Join-Path $HOME ".claude") }
foreach ($claude in ($dirs | Sort-Object -Unique)) {
    New-Item -ItemType Directory -Force (Join-Path $claude "commands") | Out-Null
    Copy-Item (Join-Path $repo "claude\commands\crew.md") (Join-Path $claude "commands\crew.md") -Force
    $settingsPath = Join-Path $claude "settings.json"
    $settings = if (Test-Path $settingsPath) { Get-Content $settingsPath -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
    if (-not $settings.PSObject.Properties["hooks"]) { $settings | Add-Member hooks ([pscustomobject]@{}) }
    foreach ($pair in @(@("SessionStart", "session-start", 10), @("SessionEnd", "session-end", 5), @("Stop", "session-stop", 5))) {
        $evName, $sub, $secs = $pair
        $entries = @()
        if ($settings.hooks.PSObject.Properties[$evName]) {
            # Drop an older crew hook (another path or version), keep everyone else's.
            $entries = @($settings.hooks.$evName | Where-Object { -not ($_.hooks | Where-Object { $_.command -match "crew(\.exe)?`"? $sub" }) })
        }
        $entries += [pscustomobject]@{ hooks = @([pscustomobject]@{ type = "command"; command = "`"$exe`" $sub"; timeout = $secs }) }
        $settings.hooks | Add-Member $evName $entries -Force
    }
    if ((Test-Path $settingsPath) -and -not (Test-Path "$settingsPath.bak")) { Copy-Item $settingsPath "$settingsPath.bak" }
    [IO.File]::WriteAllText($settingsPath, ($settings | ConvertTo-Json -Depth 20))  # UTF-8, no BOM
    Write-Host "hooks added to $settingsPath"
}

# Every Codex home (~/.codex, ~/.codex-*): crew's hooks in its hooks.json, trusted there.
if (Get-ChildItem -Directory -Force $HOME | Where-Object { $_.Name -eq ".codex" -or $_.Name -like ".codex-*" }) {
    & (Join-Path $bin "crew.exe") install-hooks --engine codex
}

Write-Host ""
& (Join-Path $bin "crew.exe") who | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Host "hub reachable. New Claude Code sessions join the crew with tags: $Tags" }
else { Write-Host "no hub found yet: start one (crew hub) or pass -Hub host:4747. Sessions join once it's up." }
