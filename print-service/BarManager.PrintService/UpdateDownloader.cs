using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;

namespace BarManager.PrintService;

internal static class UpdateDownloader
{
    private const string BaseUrl =
        "https://github.com/EdemKarashaev/BarManager/" +
        "releases/download/print-service-stable/";

    private const string ExeName =
        "BarManager.PrintService.exe";

    private const long MaxSize = 250L * 1024 * 1024;

    private static readonly HttpClient Http = new()
    {
        Timeout = TimeSpan.FromMinutes(3)
    };

    private static async Task DownloadAsync(
        string name,
        string destination,
        long limit,
        CancellationToken token)
    {
        using var response = await Http.GetAsync(
            BaseUrl + name,
            HttpCompletionOption.ResponseHeadersRead,
            token);

        response.EnsureSuccessStatusCode();

        if (response.Content.Headers.ContentLength > limit)
            throw new InvalidDataException(
                "Превышен размер файла обновления.");

        await using var input =
            await response.Content.ReadAsStreamAsync(token);

        await using var output = new FileStream(
            destination,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None);

        byte[] buffer = new byte[65536];
        long total = 0;
        int count;

        while ((count = await input.ReadAsync(
            buffer.AsMemory(), token)) > 0)
        {
            total += count;

            if (total > limit)
                throw new InvalidDataException(
                    "Превышен размер файла обновления.");

            await output.WriteAsync(
                buffer.AsMemory(0, count), token);
        }

        await output.FlushAsync(token);
    }

    public static async Task<string?> CheckAsync(
        CancellationToken token)
    {
        using var timeout =
            CancellationTokenSource
                .CreateLinkedTokenSource(token);

        timeout.CancelAfter(TimeSpan.FromMinutes(5));
        token = timeout.Token;

        string folder = Path.Combine(
            DeviceConfig.ConfigDirectory,
            "updates",
            Guid.NewGuid().ToString("N"));

        Directory.CreateDirectory(folder);

        bool keep = false;

        try
        {
            string manifestPath =
                Path.Combine(folder, "manifest.json");

            string signaturePath =
                Path.Combine(folder, "manifest.sig");

            await DownloadAsync(
                "manifest.json", manifestPath, 16384, token);

            await DownloadAsync(
                "manifest.sig", signaturePath, 4096, token);

            byte[] signature =
                await File.ReadAllBytesAsync(
                    signaturePath, token);

            if (!UpdateSignature.Verify(
                manifestPath, signature))
            {
                throw new InvalidDataException(
                    "Подпись обновления недействительна.");
            }

            var manifest =
                JsonSerializer.Deserialize<UpdateManifest>(
                    await File.ReadAllTextAsync(
                        manifestPath, token))
                ?? throw new InvalidDataException(
                    "Некорректный манифест.");

            if (!Version.TryParse(
                manifest.Version, out var latest))
            {
                throw new InvalidDataException(
                    "Некорректная версия обновления.");
            }

            var current = Version.Parse(ServerConfig.Version);

            if (latest <= current)
                return null;

            if (manifest.File != ExeName ||
                manifest.Size <= 0 ||
                manifest.Size > MaxSize ||
                manifest.Sha256.Length != 64)
            {
                throw new InvalidDataException(
                    "Некорректные параметры обновления.");
            }

            string exe = Path.Combine(folder, ExeName);

            await DownloadAsync(
                ExeName, exe, manifest.Size, token);

            if (new FileInfo(exe).Length != manifest.Size)
                throw new InvalidDataException(
                    "Размер обновления не совпадает.");

            await using var file = File.OpenRead(exe);

            string hash = Convert.ToHexString(
                await SHA256.HashDataAsync(file, token));

            if (!string.Equals(
                hash,
                manifest.Sha256,
                StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException(
                    "Контрольная сумма не совпадает.");
            }

            keep = true;
            return exe;
        }
        finally
        {
            if (!keep)
            {
                try { Directory.Delete(folder, true); }
                catch { }
            }
        }
    }
}
