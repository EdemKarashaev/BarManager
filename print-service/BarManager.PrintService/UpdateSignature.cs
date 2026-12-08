using System.Reflection;
using System.Security.Cryptography;

namespace BarManager.PrintService;

internal static class UpdateSignature
{
    public static bool Verify(
        string filePath,
        byte[] signature)
    {
        using var resource =
            Assembly.GetExecutingAssembly()
                .GetManifestResourceStream(
                    "BarManager.UpdatePublicKey.pem")
            ?? throw new InvalidOperationException(
                "Ключ обновления отсутствует.");

        using var reader = new StreamReader(resource);
        using var rsa = RSA.Create();

        rsa.ImportFromPem(reader.ReadToEnd());

        using var file = File.OpenRead(filePath);

        return rsa.VerifyData(
            file,
            signature,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
    }
}
