using System.Text.Json;

namespace BarManager.PrintService;

internal sealed record DeviceConfig
{
    public string PrinterName { get; init; } = "";

    public static string ConfigDirectory =>
        Path.Combine(
            Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData),
            "BarManager",
            "PrintService");

    public static string ConfigPath =>
        Path.Combine(ConfigDirectory, "config.json");

    public static DeviceConfig Load()
    {
        if (!File.Exists(ConfigPath))
            return new DeviceConfig();

        return JsonSerializer.Deserialize<DeviceConfig>(
            File.ReadAllText(ConfigPath))
            ?? throw new InvalidDataException(
                "Не удалось прочитать настройки.");
    }

    public void Save()
    {
        Directory.CreateDirectory(ConfigDirectory);

        string temporaryPath = ConfigPath + ".tmp";

        File.WriteAllText(
            temporaryPath,
            JsonSerializer.Serialize(
                this,
                new JsonSerializerOptions
                {
                    WriteIndented = true
                }));

        File.Move(temporaryPath, ConfigPath, true);
    }
}
