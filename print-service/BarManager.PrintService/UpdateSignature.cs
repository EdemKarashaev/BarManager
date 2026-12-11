using System.Reflection;
using System.Security.Cryptography;

namespace BarManager.PrintService;

internal static class UpdateSignature
{
    private static RSA LoadPublicKey()
    {
        using var stream = Assembly.GetExecutingAssembly()
            .GetManifestResourceStream(
                "BarManager.UpdatePublicKey.pem")
            ?? throw new InvalidOperationException(
                "Ключ проверки обновлений не найден.");

        using var reader = new StreamReader(stream);

        var rsa = RSA.Create();

        try
        {
            rsa.ImportFromPem(reader.ReadToEnd());
            return rsa;
        }
        catch
        {
            rsa.Dispose();
            throw;
        }
    }

    public static bool VerifyManifest(
        byte[] manifest,
        byte[] signature)
    {
        using var rsa = LoadPublicKey();

        return rsa.VerifyData(
            manifest,
            signature,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
    }

    public static bool VerifyFile(
        string path,
        string expectedSha256)
    {
        byte[] expected =
            Convert.FromHexString(expectedSha256);

        if (expected.Length != 32)
            return false;

        using var stream = File.OpenRead(path);

        byte[] actual = SHA256.HashData(stream);

        return CryptographicOperations.FixedTimeEquals(
            actual, expected);
    }
}
