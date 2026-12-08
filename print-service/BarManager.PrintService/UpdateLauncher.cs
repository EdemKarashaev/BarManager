using System.Diagnostics;

namespace BarManager.PrintService;

internal static class UpdateLauncher
{
    public static void Start(string updatePath)
    {
        string currentExe = Environment.ProcessPath
            ?? throw new InvalidOperationException(
                "Путь программы не определён.");

        updatePath = Path.GetFullPath(updatePath);

        var version = UpdateValidator.Validate(
            updatePath,
            Version.Parse(ServerConfig.Version));

        string folder = Path.GetDirectoryName(updatePath)!;

        string helper = Path.Combine(
            folder, "BarManager.UpdateHelper.exe");

        File.Copy(currentExe, helper, false);

        var info = new ProcessStartInfo
        {
            FileName = helper,
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = folder
        };

        info.ArgumentList.Add("--apply-update");
        info.ArgumentList.Add(
            Environment.ProcessId.ToString());
        info.ArgumentList.Add(currentExe);
        info.ArgumentList.Add(updatePath);

        using var process = Process.Start(info)
            ?? throw new InvalidOperationException(
                "Не удалось запустить обновление.");

        Console.WriteLine(
            $"Подготовлено обновление до {version}.");
    }
}
