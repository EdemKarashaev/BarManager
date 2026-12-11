namespace BarManager.PrintService;

internal static class UpdateFiles
{
    public static string BackupPath(string currentExe)
    {
        return currentExe + ".backup";
    }

    public static void Replace(
        string currentExe,
        string downloadedExe,
        Version currentVersion)
    {
        currentExe = Path.GetFullPath(currentExe);
        downloadedExe = Path.GetFullPath(downloadedExe);

        var version = UpdateValidator.Validate(
            downloadedExe, currentVersion);

        string folder =
            Path.GetDirectoryName(downloadedExe)!;

        var manifest =
            UpdateValidator.ReadManifest(folder);

        string backup = BackupPath(currentExe);
        string temporary = currentExe + ".incoming";

        if (!File.Exists(currentExe))
        {
            throw new FileNotFoundException(
                "Основная программа не найдена.");
        }

        if (File.Exists(backup))
        {
            throw new InvalidOperationException(
                "Обнаружена предыдущая резервная копия.");
        }

        try
        {
            File.Copy(downloadedExe, temporary, false);

            using (var stream = new FileStream(
                temporary,
                FileMode.Open,
                FileAccess.ReadWrite,
                FileShare.None))
            {
                stream.Flush(flushToDisk: true);
            }

            if (new FileInfo(temporary).Length != manifest.Size ||
                !UpdateSignature.VerifyFile(
                    temporary, manifest.Sha256))
            {
                throw new InvalidDataException(
                    "Подготовленный файл повреждён.");
            }

            File.Replace(
                temporary,
                currentExe,
                backup);

            Console.WriteLine(
                $"Установлена версия {version}.");
        }
        finally
        {
            if (File.Exists(temporary))
                File.Delete(temporary);
        }
    }

    public static void Rollback(string currentExe)
    {
        currentExe = Path.GetFullPath(currentExe);

        string backup = BackupPath(currentExe);

        if (!File.Exists(backup))
        {
            throw new FileNotFoundException(
                "Резервная копия отсутствует.");
        }

        if (File.Exists(currentExe))
        {
            File.Replace(
                backup,
                currentExe,
                null);
        }
        else
        {
            File.Move(backup, currentExe);
        }

        Console.WriteLine(
            "Предыдущая версия восстановлена.");
    }
}
