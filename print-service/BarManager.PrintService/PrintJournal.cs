using System.Text.Json;

namespace BarManager.PrintService;

internal sealed record PrintJournal
{
    public Guid JobId { get; init; }
    public string DeviceId { get; init; } = "";
    public string Status { get; init; } = "uncertain";
    public string? Error { get; init; }

    private static string JournalPath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "pending-job.json");

    public static PrintJournal? Load()
    {
        if (!File.Exists(JournalPath))
            return null;

        return JsonSerializer.Deserialize<PrintJournal>(
            File.ReadAllText(JournalPath))
            ?? throw new InvalidDataException(
                "Ошибка чтения журнала печати.");
    }

    public void Save()
    {
        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        string temporaryPath = JournalPath + ".tmp";

        byte[] bytes =
            JsonSerializer.SerializeToUtf8Bytes(this);

        using (var stream = new FileStream(
            temporaryPath,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None))
        {
            stream.Write(bytes);
            stream.Flush(flushToDisk: true);
        }

        File.Move(
            temporaryPath,
            JournalPath,
            true);
    }

    public static void Clear()
    {
        if (File.Exists(JournalPath))
            File.Delete(JournalPath);
    }
}
