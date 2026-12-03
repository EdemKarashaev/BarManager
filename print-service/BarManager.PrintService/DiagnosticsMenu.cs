using System.Text;

namespace BarManager.PrintService;

internal static class DiagnosticsMenu
{
    public static void Show()
    {
        Console.WriteLine();
        Console.WriteLine("Диагностика Print Service");
        Console.WriteLine("------------------------");

        Console.WriteLine(
            "Версия: " + ServerConfig.Version);

        Console.WriteLine(
            "Обработчик: " +
            (WorkerControl.IsRunning()
                ? "Запущен"
                : "Остановлен"));

        Console.WriteLine(
            "Папка данных: " +
            DeviceConfig.ConfigDirectory);

        string journal = Path.Combine(
            DeviceConfig.ConfigDirectory,
            "pending-job.json");

        Console.WriteLine(
            "Незавершённое задание: " +
            (File.Exists(journal) ? "Есть" : "Нет"));

        string path = Path.Combine(
            DeviceConfig.ConfigDirectory,
            "worker.log");

        Console.WriteLine();
        Console.WriteLine("Последние события:");

        if (!File.Exists(path))
        {
            Console.WriteLine("Журнал пока отсутствует.");
            return;
        }

        using var stream = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite);

        using var reader = new StreamReader(
            stream, Encoding.UTF8);

        var lines = new Queue<string>();

        long limit = stream.Length;

        while (stream.Position < limit || !reader.EndOfStream)
        {
            string? line = reader.ReadLine();

            if (line is null)
                break;

            lines.Enqueue(line);

            if (lines.Count > 50)
                lines.Dequeue();
        }

        foreach (string line in lines)
            Console.WriteLine(line);
    }
}
