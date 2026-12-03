namespace BarManager.PrintService;

internal static class RegistrationRecovery
{
    public static void Reset()
    {
        WorkerControl.EnsureStopped();

        Console.WriteLine();
        Console.WriteLine(
            "Сначала отключите компьютер в Bar Manager.");
        Console.WriteLine(
            "Настройки принтера будут сохранены.");
        Console.WriteLine(
            "Незавершённые задания не будут напечатаны повторно.");

        Console.Write(
            "Подтвердите отключение администратором (RESET): ");

        if (Console.ReadLine()?.Trim() != "RESET")
        {
            Console.WriteLine("Сброс отменён.");
            return;
        }

        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        using var workerLock = new FileStream(
            Path.Combine(
                DeviceConfig.ConfigDirectory,
                "worker.lock"),
            FileMode.OpenOrCreate,
            FileAccess.ReadWrite,
            FileShare.None);

        string journal = Path.Combine(
            DeviceConfig.ConfigDirectory,
            "pending-job.json");

        if (File.Exists(journal))
        {
            string archive = Path.Combine(
                DeviceConfig.ConfigDirectory,
                "archive");

            Directory.CreateDirectory(archive);

            File.Move(
                journal,
                Path.Combine(
                    archive,
                    $"job-{Guid.NewGuid():N}.json"));

            Console.WriteLine(
                "Незавершённое задание сохранено в архиве.");
        }

        foreach (string filename in new[]
        {
            "device.dat",
            "device.dat.tmp"
        })
        {
            string path = Path.Combine(
                DeviceConfig.ConfigDirectory,
                filename);

            if (File.Exists(path))
                File.Delete(path);
        }

        Console.WriteLine("Локальная регистрация сброшена.");
        Console.WriteLine(
            "Для подключения используйте пункт 5.");
    }
}
