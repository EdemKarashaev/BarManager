namespace BarManager.PrintService;

internal static class UpdateLock
{
    private static string LockPath =>
        Path.Combine(
            DeviceConfig.ConfigDirectory,
            "update.lock");

    public static FileStream Acquire()
    {
        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        return new FileStream(
            LockPath,
            FileMode.OpenOrCreate,
            FileAccess.ReadWrite,
            FileShare.None);
    }

    public static bool IsInstalling()
    {
        try
        {
            using var stream = Acquire();
            return false;
        }
        catch (IOException)
        {
            return true;
        }
    }
}
