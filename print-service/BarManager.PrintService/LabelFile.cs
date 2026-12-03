using System.Text.Json;

namespace BarManager.PrintService;

internal static class LabelFile
{
    public static LabelData Read(string path)
    {
        var data = JsonSerializer.Deserialize<LabelData>(
            File.ReadAllText(path),
            new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            });

        if (data is null ||
            string.IsNullOrWhiteSpace(data.Name) ||
            string.IsNullOrWhiteSpace(data.Composition) ||
            string.IsNullOrWhiteSpace(data.YieldText) ||
            string.IsNullOrWhiteSpace(data.Temperature) ||
            string.IsNullOrWhiteSpace(data.Conditions) ||
            string.IsNullOrWhiteSpace(data.ShelfLife) ||
            string.IsNullOrWhiteSpace(data.ManufacturedAt) ||
            string.IsNullOrWhiteSpace(data.ExpiresAt) ||
            string.IsNullOrWhiteSpace(data.Restaurant) ||
            string.IsNullOrWhiteSpace(data.Employee))
        {
            throw new InvalidDataException(
                "Не заполнены обязательные поля этикетки.");
        }

        return data;
    }
}
