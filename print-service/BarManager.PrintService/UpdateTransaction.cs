using System.Diagnostics;
using System.Text.Json;

namespace BarManager.PrintService;

internal sealed record UpdateTransaction
{
    public bool Committed { get; init; }

    public string PreviousVersion { get; init; } = "";
    public string TargetVersion { get; init; } = "";
    public string PreviousSha256 { get; init; } = "";
    public string TargetSha256 { get; init; } = "";

    private static string StatePath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "update-transaction.json");

    public static string TestingPath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "update-testing.flag");

    public static UpdateTransaction? Load()
    {
        if (!File.Exists(StatePath))
            return null;

        return JsonSerializer.Deserialize<UpdateTransaction>(
            File.ReadAllText(StatePath))
            ?? throw new InvalidDataException(
                "Состояние обновления повреждено.");
    }

    public void Save()
    {
        string temporary = StatePath + ".tmp";

        using (var stream = new FileStream(
            temporary,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None))
        {
            JsonSerializer.Serialize(stream, this);
            stream.Flush(flushToDisk: true);
        }

        File.Move(temporary, StatePath, true);
    }

    public static void BeginTesting()
    {
        using var stream = new FileStream(
            TestingPath,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None);

        stream.WriteByte(1);
        stream.Flush(flushToDisk: true);
    }

    public static void Commit()
    {
        var state = Load()
            ?? throw new InvalidOperationException(
                "Состояние установки отсутствует.");

        (state with { Committed = true }).Save();
    }

    public static void Complete()
    {
        File.Delete(StatePath);
        File.Delete(TestingPath);
    }

    public static string Hash(string path)
    {
        using var stream = File.OpenRead(path);

        return Convert.ToHexString(
            System.Security.Cryptography.SHA256.HashData(stream));
    }

    public static void Recover(string executable)
    {
        WorkerControl.EnsureStopped();

        var state = Load();
        string backup = UpdateFiles.BackupPath(executable);

        if (state is null)
        {
            File.Delete(TestingPath);
            File.Delete(executable + ".incoming");
            File.Delete(backup);
            return;
        }

        if (state.Committed)
        {
            if (!File.Exists(executable) ||
                !UpdateSignature.VerifyFile(
                    executable, state.TargetSha256))
            {
                throw new InvalidDataException(
                    "Установленная версия повреждена.");
            }

            File.Delete(backup);
            File.Delete(executable + ".incoming");

            Complete();
            return;
        }

        if (PrintJournal.Load() is not null)
        {
            throw new InvalidOperationException(
                "Восстановление отложено: есть задание печати.");
        }

        if (File.Exists(backup))
        {
            if (!UpdateSignature.VerifyFile(
                backup, state.PreviousSha256))
            {
                throw new InvalidDataException(
                    "Резервная копия повреждена.");
            }

            UpdateFiles.Rollback(executable);
        }

        if (!File.Exists(executable) ||
            !UpdateSignature.VerifyFile(
                executable, state.PreviousSha256))
        {
            throw new InvalidDataException(
                "Не удалось восстановить предыдущую версию.");
        }

        File.Delete(executable + ".incoming");

        Complete();
    }
}
