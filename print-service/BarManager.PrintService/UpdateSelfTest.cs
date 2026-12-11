using System.Reflection;
using System.Security.Cryptography;

namespace BarManager.PrintService;

internal static class UpdateSelfTest
{
    public static void Run(string expectedVersion)
    {
        if (!Version.TryParse(expectedVersion, out var expected) ||
            Version.Parse(ServerConfig.Version) != expected)
        {
            throw new InvalidOperationException(
                "Версия программы не совпадает.");
        }

        using var resource = Assembly.GetExecutingAssembly()
            .GetManifestResourceStream(
                "BarManager.UpdatePublicKey.pem")
            ?? throw new InvalidOperationException(
                "Ключ обновлений отсутствует.");

        using var reader = new StreamReader(resource);
        using var rsa = RSA.Create();

        rsa.ImportFromPem(reader.ReadToEnd());

        if (rsa.KeySize != 3072)
        {
            throw new InvalidOperationException(
                "Некорректный ключ обновлений.");
        }

        Console.WriteLine(
            $"SELF_TEST_OK {ServerConfig.Version}");
    }
}
