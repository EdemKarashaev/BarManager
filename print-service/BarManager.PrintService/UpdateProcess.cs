using System.Diagnostics;

namespace BarManager.PrintService;

internal static class UpdateProcess
{
    public static void CheckExecutable(
        string exePath,
        Version expectedVersion)
    {
        var info = new ProcessStartInfo
        {
            FileName = Path.GetFullPath(exePath),
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory =
                Path.GetDirectoryName(
                    Path.GetFullPath(exePath))!
        };

        info.ArgumentList.Add("--self-test");
        info.ArgumentList.Add(expectedVersion.ToString());

        using var process = Process.Start(info)
            ?? throw new InvalidOperationException(
                "Не удалось запустить новую версию.");

        if (!process.WaitForExit(60000))
        {
            process.Kill(entireProcessTree: true);
            process.WaitForExit(10000);

            throw new TimeoutException(
                "Новая версия не прошла самопроверку.");
        }

        if (process.ExitCode != 0)
        {
            throw new InvalidOperationException(
                "Ошибка самопроверки новой версии: " +
                process.ExitCode);
        }
    }
}
