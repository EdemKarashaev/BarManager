using System.Runtime.InteropServices;
using System.Text;

namespace BarManager.PrintService;

internal static class BackgroundWorker
{
    [DllImport("kernel32.dll")]
    private static extern bool FreeConsole();

    public static void Run()
    {
        FreeConsole();

        if (UpdateLock.IsInstalling())
        {
            Environment.ExitCode = 1;
            return;
        }

        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        string path = Path.Combine(
            DeviceConfig.ConfigDirectory,
            "worker.log");

        string previous = path + ".previous";

        if (File.Exists(path) &&
            new FileInfo(path).Length > 5 * 1024 * 1024)
        {
            File.Move(path, previous, true);
        }

        using var stream = new FileStream(
            path,
            FileMode.Append,
            FileAccess.Write,
            FileShare.Read);

        using var writer = new StreamWriter(
            stream, new UTF8Encoding(false))
        {
            AutoFlush = true
        };

        var output = TextWriter.Synchronized(writer);

        Console.SetOut(output);
        Console.SetError(output);

        try
        {
            Console.WriteLine(
                $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] " +
                "Фоновая печать запущена.");

            PrintWorker.Run(DeviceConfig.Load(), background: true);
        }
        catch (Exception ex)
        {
            Console.WriteLine(
                $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] " +
                $"Ошибка запуска: {ex.GetType().Name}");

            Environment.ExitCode = 1;
        }
        finally
        {
            Console.WriteLine(
                $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] " +
                "Фоновая печать остановлена.");
        }
    }
}
