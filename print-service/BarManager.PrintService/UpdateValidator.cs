using System.Security.Cryptography;
using System.Text.Json;

namespace BarManager.PrintService;

internal static class UpdateValidator
{
    public static Version Validate(
        string exePath,
        Version currentVersion)
    {
        string folder = Path.GetDirectoryName(
            Path.GetFullPath(exePath))!;

        string manifestPath =
            Path.Combine(folder, "manifest.json");

        string signaturePath =
            Path.Combine(folder, "manifest.sig");

        if (new FileInfo(manifestPath).Length > 16384 ||
            new FileInfo(signaturePath).Length > 4096)
        {
            throw new InvalidDataException(
                "Некорректный размер манифеста.");
        }

        if (!UpdateSignature.Verify(
            manifestPath,
            File.ReadAllBytes(signaturePath)))
        {
            throw new InvalidDataException(
                "Подпись обновления недействительна.");
        }

        var manifest =
            JsonSerializer.Deserialize<UpdateManifest>(
                File.ReadAllText(manifestPath))
            ?? throw new InvalidDataException(
                "Манифест отсутствует.");

        if (!Version.TryParse(
                manifest.Version, out var version) ||
            version <= currentVersion)
        {
            throw new InvalidDataException(
                "Недопустимая версия обновления.");
        }

        if (manifest.File != "BarManager.PrintService.exe" ||
            Path.GetFileName(exePath) != manifest.File ||
            manifest.Size <= 0 ||
            manifest.Size > 250L * 1024 * 1024 ||
            new FileInfo(exePath).Length != manifest.Size)
        {
            throw new InvalidDataException(
                "Некорректный файл обновления.");
        }

        using var stream = File.OpenRead(exePath);

        string hash = Convert.ToHexString(
            SHA256.HashData(stream));

        if (!string.Equals(
            hash,
            manifest.Sha256,
            StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException(
                "Файл обновления повреждён.");
        }

        return version;
    }
}
