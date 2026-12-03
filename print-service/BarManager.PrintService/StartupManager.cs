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

        process.WaitForExit();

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

        string user = WindowsIdentity.GetCurrent().Name;

        Execute($$"""
            $ErrorActionPreference = 'Stop'
            $name = {{Quote(TaskName)}}
            $user = {{Quote(user)}}

            $action = New-ScheduledTaskAction `
                -Execute {{Quote(exe)}} `
                -Argument '--background'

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

    public static void Stop()
    {
        Execute($$"""
            $ErrorActionPreference = 'Stop'
            Stop-ScheduledTask -TaskName {{Quote(TaskName)}}
            """);

        Console.WriteLine("Остановка фоновой печати запрошена.");
    }

    public static void Remove()
    {
        Execute($$"""
            $ErrorActionPreference = 'Stop'
            $name = {{Quote(TaskName)}}

            $task = Get-ScheduledTask `
                -TaskName $name `
                -ErrorAction SilentlyContinue

            if ($task) {
                if ($task.State -eq 'Running') {
                    Stop-ScheduledTask -TaskName $name
                }

                Unregister-ScheduledTask `
                    -TaskName $name `
                    -Confirm:$false
            }
            """);

        Console.WriteLine("Автозапуск отключён.");
    }
}
