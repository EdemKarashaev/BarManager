using System.Diagnostics;

namespace BarManager.PrintService;

internal static class UpdateHealth
{
    private static string HealthPath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "update-health.txt");

    public static void Reset()
    {
        if (File.Exists(HealthPath))
            File.Delete(HealthPath);
    }

    public static void ReportReady()
    {
        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        string temporary = HealthPath + ".tmp";

        using var process = Process.GetCurrentProcess();

        File.WriteAllText(
            temporary,
            $"{ServerConfig.Version}|{process.Id}|" +
            $"{process.StartTime.ToUniversalTime().Ticks}");

        File.Move(
            temporary,
            HealthPath,
            overwrite: true);
    }

    public static bool WaitForReady(
        Version expectedVersion, Process worker, string executable)
    {
        var timer = Stopwatch.StartNew();

        while (timer.Elapsed < TimeSpan.FromSeconds(90))
        {
            try
            {
                if (File.Exists(HealthPath))
                {
                    string value =
                        File.ReadAllText(HealthPath).Trim();

                    var parts = value.Split('|');

                    if (parts.Length == 3 &&
                        Version.TryParse(parts[0], out var version) &&
                        version == expectedVersion &&
                        int.TryParse(parts[1], out int processId) &&
                        long.TryParse(parts[2], out long startTicks))
                    {
                        try
                        {
                            using var process =
                                Process.GetProcessById(processId);

                            if (!worker.HasExited &&
                                process.Id == worker.Id &&
                                !process.HasExited &&
                                string.Equals(
                                    process.MainModule?.FileName,
                                    executable,
                                    StringComparison.OrdinalIgnoreCase) &&
                                process.StartTime.ToUniversalTime().Ticks
                                    == startTicks)
                            {
                                return true;
                            }
                        }
                        catch (ArgumentException)
                        {
                            // Процесс уже завершился.
                        }
                        catch (InvalidOperationException)
                        {
                            // Процесс недоступен.
                        }
                    }
                }
            }
            catch (IOException)
            {
                // Файл ещё записывается.
            }

            Thread.Sleep(1000);
        }

        return false;
    }
}
