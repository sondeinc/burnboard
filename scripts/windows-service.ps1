# Invoked by lib/service.js in Windows PowerShell as the signed-in user.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    $name = $config.name
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $marker = if ($config.native) { "Burnboard Windows login task for $owner" } else { "Burnboard WSL login task for $owner" }
    $dir = Join-Path $env:LOCALAPPDATA 'Burnboard'
    $file = Join-Path $dir "$name.js"
    $task = Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -eq $name
    if ($task -and $task.Description -ne $marker) { throw "Unrelated task already exists: $name" }

    if ($config.action -eq 'status') {
        if (!$task) { Write-Output "$name is not installed"; exit 0 }
        Write-Output "$name is $($task.State)."
        if ($task.State -ne 'Running') {
            $info = Get-ScheduledTaskInfo -InputObject $task
            Write-Output "Last result: $($info.LastTaskResult)"
        }
    } elseif ($config.action -eq 'uninstall') {
        if ($task) {
            Disable-ScheduledTask -InputObject $task | Out-Null
            Stop-ScheduledTask -InputObject $task
            Unregister-ScheduledTask -InputObject $task -Confirm:$false
            if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
        }
        Write-Output "$name removed. Sharing settings retained."
    } else {
        if ($task) { throw "Already installed. Uninstall before replacing $name." }
        $hostPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
        if (!(Test-Path $hostPath)) { throw 'Windows Script Host is required.' }
        $action = New-ScheduledTaskAction -Execute $hostPath -Argument ('//B //E:JScript "' + $file + '"')
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $owner
        $principal = New-ScheduledTaskPrincipal -UserId $owner -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
        [IO.Directory]::CreateDirectory($dir) | Out-Null
        New-Item -ItemType File -Path $file -ErrorAction Stop | Out-Null
        try {
            [IO.File]::WriteAllText($file, $config.launcher, [Text.Encoding]::Unicode)
            $task = Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $marker
            Start-ScheduledTask -InputObject $task
        } catch {
            if ($task) { Unregister-ScheduledTask -InputObject $task -Confirm:$false }
            Remove-Item -LiteralPath $file -Force
            throw
        }
        Write-Output "$name registered for Windows login and started."
    }
} catch {
    Write-Output $_.Exception.Message
    exit 1
}
