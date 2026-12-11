using System.Text.Json;

namespace BarManager.PrintService;

internal static class UpdateValidator
{
    private const long MaxSize = 250L * 1024 * 1024;

    public static UpdateManifest ReadManifest(
        string folder)
    {
        string manifestPath =
            Path.Combine(folder, "manifest.json");

        string signaturePath =
            Path.Combine(folder, "manifest.sig");

        if (new FileInfo(manifestPath).Length > 16384 ||
            new FileInfo(signaturePath).Length != 384)
        {
            throw new InvalidDataException(
                "Некорректный размер манифеста или подписи.");
        }

        byte[] manifestBytes =
            File.ReadAllBytes(manifestPath);

        byte[] signature =
            File.ReadAllBytes(signaturePath);

        if (manifestBytes.Length > 16384 ||
            signature.Length != 384 ||
            !UpdateSignature.VerifyManifest(
                manifestBytes, signature))
        {
            throw new InvalidDataException(
                "Подпись обновления недействительна.");
        }

        var manifest =
            JsonSerializer.Deserialize<UpdateManifest>(
                manifestBytes)
            ?? throw new InvalidDataException(
                "Манифест отсутствует.");

        if (!Version.TryParse(
                manifest.Version, out var version) ||
            version.Build < 0 ||
            version.Revision >= 0 ||
            manifest.File != "BarManager.PrintService.exe" ||
            manifest.Size <= 0 ||
            manifest.Size > MaxSize ||
            manifest.Sha256 is null ||
            manifest.Sha256.Length != 64 ||
            !manifest.Sha256.All(Uri.IsHexDigit))
        {
            throw new InvalidDataException(
                "Некорректные параметры обновления.");
        }

        return manifest;
    }

    public static Version Validate(
        string exePath,
        Version currentVersion)
    {
        string fullPath = Path.GetFullPath(exePath);

        string folder =
            Path.GetDirectoryName(fullPath)!;

        var manifest = ReadManifest(folder);

        var version = Version.Parse(manifest.Version);

        if (version <= currentVersion)
        {
            throw new InvalidDataException(
                "Недопустимая версия обновления.");
        }

        if (Path.GetFileName(fullPath) != manifest.File ||
            new FileInfo(fullPath).Length != manifest.Size ||
            !UpdateSignature.VerifyFile(
                fullPath, manifest.Sha256))
        {
            throw new InvalidDataException(
                "Файл обновления повреждён.");
        }

        return version;
    }
}
