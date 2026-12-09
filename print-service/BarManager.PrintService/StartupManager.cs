using System.Diagnostics;
using System.Security.Principal;

namespace BarManager.PrintService;

internal static class StartupManager
{
    private static string TaskName =>
        "BarManagerPrint-" +
        WindowsIdentity.GetCurrent().User!.Value;

    private static void Execute(string script)
    {
        string encoded = Convert.ToBase64String(
            System.Text.Encoding.Unicode.GetBytes(script));

        var info = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            UseShellExecute = false,
            CreateNoWindow = true
        };

        info.ArgumentList.Add("-NoProfile");
        info.ArgumentList.Add("-NonInteractive");
        info.ArgumentList.Add("-EncodedCommand");
        info.ArgumentList.Add(encoded);

        using var process = Process.Start(info)
            ?? throw new InvalidOperationException(
                "Не удалось запустить PowerShell.");

        if (!process.WaitForExit(90000))
        {
            process.Kill(entireProcessTree: true);
            process.WaitForExit(10000);

            throw new TimeoutException(
                "Превышено время выполнения PowerShell.");
        }

        if (process.ExitCode != 0)
        {
            throw new InvalidOperationException(
                "Не удалось выполнить операцию автозапуска.");
        }
    }

    private static string Quote(string value)
    {
        return "'" + value.Replace("'", "''") + "'";
    }

    public static void Install()
    {
        if (DeviceCredentials.Load() is null)
        {
            throw new InvalidOperationException(
                "Сначала подключите ресторан.");
        }

        var config = DeviceConfig.Load();

        if (string.IsNullOrWhiteSpace(config.PrinterName))
        {
            throw new InvalidOperationException(
                "Сначала выберите принтер.");
        }

        string exe = Environment.ProcessPath
            ?? throw new InvalidOperationException(
                "Не удалось определить путь программы.");

        if (!string.Equals(
            Path.GetFileName(exe),
            "BarManager.PrintService.exe",
            StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Имя программы должно быть BarManager.PrintService.exe.");
        }

        string launcher = Path.Combine(
            Path.GetDirectoryName(exe)!,
            "BarManager.PrintLauncher.exe");

        if (!string.Equals(
            exe, launcher,
            StringComparison.OrdinalIgnoreCase))
        {
            File.Copy(exe, launcher, overwrite: true);
        }

        string user = WindowsIdentity.GetCurrent().Name;

        Execute($$"""
            $ErrorActionPreference = 'Stop'
            $name = {{Quote(TaskName)}}
            $user = {{Quote(user)}}

            $action = New-ScheduledTaskAction `
                -Execute {{Quote(launcher)}} `
                -Argument '--supervisor'

            $trigger = New-ScheduledTaskTrigger `
                -AtLogOn -User $user

            $principal = New-ScheduledTaskPrincipal `
                -UserId $user `
                -LogonType Interactive `
                -RunLevel Limited

            $settings = New-ScheduledTaskSettingsSet `
                -MultipleInstances IgnoreNew `
                -ExecutionTimeLimit ([TimeSpan]::Zero) `
                -RestartCount 3 `
                -RestartInterval (New-TimeSpan -Minutes 1) `
                -AllowStartIfOnBatteries `
                -DontStopIfGoingOnBatteries `
                -StartWhenAvailable

            Register-ScheduledTask `
                -TaskName $name `
                -Action $action `
                -Trigger $trigger `
                -Principal $principal `
                -Settings $settings `
                -Force | Out-Null
            """);

        Console.WriteLine("Автозапуск настроен.");
    }

    public static void Start()
    {
        Execute($$"""
            $ErrorActionPreference = 'Stop'
            Start-ScheduledTask -TaskName {{Quote(TaskName)}}
            """);

        Console.WriteLine("Запуск фоновой печати запрошен.");
    }

    public static void WaitUntilStopped()
    {
        Execute($$"""
            $ErrorActionPreference = 'Stop'
            $name = {{Quote(TaskName)}}
            $deadline = (Get-Date).AddSeconds(60)

            do {
                $task = Get-ScheduledTask -TaskName $name

                if ($task.State -eq 'Ready') {
                    return
                }

                if ($task.State -eq 'Disabled') {
                    throw 'Автозапуск отключён.'
                }

                Start-Sleep -Milliseconds 500

            } while ((Get-Date) -lt $deadline)

            throw 'Задача не завершилась вовремя.'
            """);
    }

    public static void Stop()
    {
        WorkerControl.RequestStop();
    }

    public static void Remove()
    {
        WorkerControl.EnsureStopped();

        Execute($$"""
            $ErrorActionPreference = 'Stop'
            $name = {{Quote(TaskName)}}

            $task = Get-ScheduledTask `
                -TaskName $name `
                -ErrorAction SilentlyContinue

            if ($task) {
                if ($task.State -eq 'Running') {
                    throw 'Сначала остановите фоновую печать.'
                }

                Unregister-ScheduledTask `
                    -TaskName $name `
                    -Confirm:$false
            }
            """);

        Console.WriteLine("Автозапуск отключён.");
    }
}
