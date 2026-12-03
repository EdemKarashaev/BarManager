using System.Security.Cryptography;
using System.Text.Json;

namespace BarManager.PrintService;

internal sealed record DeviceCredentials
{
    public string DeviceId { get; init; } = "";
    public string DeviceToken { get; init; } = "";
    public string LocationId { get; init; } = "";
    public string LocationName { get; init; } = "";

    private static string CredentialsPath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "device.dat");

    public static DeviceCredentials? Load()
    {
        if (!File.Exists(CredentialsPath))
            return null;

        byte[] encrypted =
            File.ReadAllBytes(CredentialsPath);

        byte[] plain = ProtectedData.Unprotect(
            encrypted,
            null,
            DataProtectionScope.CurrentUser);

        try
        {
            return JsonSerializer
                .Deserialize<DeviceCredentials>(plain)
                ?? throw new InvalidDataException(
                    "Не удалось прочитать данные устройства.");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plain);
        }
    }

    public void Save()
    {
        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        byte[] plain =
            JsonSerializer.SerializeToUtf8Bytes(this);

        try
        {
            byte[] encrypted = ProtectedData.Protect(
                plain,
                null,
                DataProtectionScope.CurrentUser);

            string temporaryPath =
                CredentialsPath + ".tmp";

            File.WriteAllBytes(
                temporaryPath, encrypted);

            File.Move(
                temporaryPath,
                CredentialsPath,
                true);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plain);
        }
    }
}
