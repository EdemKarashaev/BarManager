using System.Diagnostics;

namespace BarManager.PrintService;

internal static class PrintSupervisor
{
    private static string ConfigPath =>
        DeviceConfig.ConfigDirectory;

    private static string PilotPath =>
        Path.Combine(ConfigPath, "update-pilot.enabled");

    private static string FailedPath =>
        Path.Combine(ConfigPath, "update-failed.txt");

    private static void Log(string message)
    {
        File.AppendAllText(
            Path.Combine(ConfigPath, "launcher.log"),
            $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}" +
            Environment.NewLine);
    }

    public static void Run()
    {
        try
        {
            Directory.CreateDirectory(ConfigPath);

            using var supervisorLock = new FileStream(
                Path.Combine(ConfigPath, "supervisor.lock"),
                FileMode.OpenOrCreate,
                FileAccess.ReadWrite,
                FileShare.None);

            string launcher = Environment.ProcessPath
                ?? throw new InvalidOperationException(
                    "Путь Launcher не определён.");

            string executable = Path.Combine(
                Path.GetDirectoryName(launcher)!,
                "BarManager.PrintService.exe");

            WorkerControl.EnsureStopped();

            using (var updateLock = UpdateLock.Acquire())
            {
                UpdateTransaction.Recover(executable);
            }

            Version current = ReadVersion(executable);

            Process worker = StartWorker(executable);

            using var cancellation =
                new CancellationTokenSource();

            Task<string?>? download = null;

            DateTimeOffset nextCheck =
                DateTimeOffset.UtcNow;

            try
            {
                while (!worker.HasExited)
                {
                    if (File.Exists(PilotPath) &&
                        download is null &&
                        DateTimeOffset.UtcNow >= nextCheck)
                    {
                        nextCheck = DateTimeOffset.UtcNow
                            .AddMinutes(30);

                        download = UpdateDownloader.CheckAsync(
                            cancellation.Token, current);
                    }

                    if (download is not null &&
                        download.IsCompleted)
                    {
                        string? candidate = null;

                        try
                        {
                            candidate = download
                                .GetAwaiter().GetResult();

                            if (candidate is not null)
                            {
                                var target =
                                    UpdateValidator.Validate(
                                        candidate, current);

                                string failed =
                                    File.Exists(FailedPath)
                                    ? File.ReadAllText(FailedPath).Trim()
                                    : "";

                                if (failed != target.ToString() &&
                                    PrintJournal.Load() is null &&
                                    File.Exists(PilotPath))
                                {
                                    UpdateProcess.CheckExecutable(
                                        candidate, target);

                                    if (worker.HasExited)
                                        break;

                                    WorkerControl.RequestStop();

                                    if (!worker.WaitForExit(90000))
                                    {
                                        Log("Рабочий процесс не остановился.");
                                        worker.WaitForExit();
                                        return;
                                    }

                                    worker.Dispose();

                                    try
                                    {
                                        Install(
                                            executable,
                                            candidate,
                                            current,
                                            target);

                                        worker = StartWorker(executable);

                                        bool ready =
                                            UpdateHealth.WaitForReady(
                                                target,
                                                worker,
                                                executable);

                                        if (!ready)
                                        {
                                            WorkerControl.RequestStop();

                                            if (!worker.WaitForExit(90000))
                                            {
                                                Log("Откат отложен: процесс активен.");
                                                worker.WaitForExit();
                                            }

                                            worker.Dispose();

                                            throw new InvalidOperationException(
                                                "Новая версия не готова.");
                                        }

                                        UpdateTransaction.Commit();

                                        current = target;

                                        try
                                        {
                                            File.Delete(
                                                UpdateFiles.BackupPath(
                                                    executable));

                                            UpdateTransaction.Complete();
                                        }
                                        catch (Exception cleanupError)
                                        {
                                            Log("Очистка отложена: " +
                                                cleanupError.Message);
                                        }

                                        Log($"Обновление {current} завершено.");
                                    }
                                    catch (Exception ex)
                                    {
                                        Log("Ошибка обновления: " + ex.Message);

                                        WorkerControl.EnsureStopped();

                                        using (var updateLock =
                                            UpdateLock.Acquire())
                                        {
                                            UpdateTransaction.Recover(
                                                executable);
                                        }

                                        File.WriteAllText(
                                            FailedPath,
                                            target.ToString());

                                        current = ReadVersion(executable);

                                        worker = StartWorker(executable);
                                    }
                                }
                            }
                        }
                        catch (Exception ex)
                        {
                            Log("Проверка обновлений: " + ex.Message);

                            if (!WorkerControl.IsRunning())
                                throw;
                        }
                        finally
                        {
                            download = null;

                            if (candidate is not null)
                            {
                                try
                                {
                                    Directory.Delete(
                                        Path.GetDirectoryName(candidate)!,
                                        true);
                                }
                                catch { }
                            }
                        }
                    }

                    Thread.Sleep(1000);
                }

                Environment.ExitCode = worker.ExitCode;
            }
            finally
            {
                cancellation.Cancel();
                worker.Dispose();
            }
        }
        catch (Exception ex)
        {
            Log("Ошибка Launcher: " + ex.Message);
            Environment.ExitCode = 1;
        }
    }

    private static void Install(
        string executable,
        string candidate,
        Version current,
        Version target)
    {
        using var updateLock = UpdateLock.Acquire();

        WorkerControl.EnsureStopped();

        if (PrintJournal.Load() is not null)
            throw new InvalidOperationException(
                "Есть неподтверждённое задание.");

        var manifest = UpdateValidator.ReadManifest(
            Path.GetDirectoryName(candidate)!);

        var transaction = new UpdateTransaction
        {
            PreviousVersion = current.ToString(),
            TargetVersion = target.ToString(),
            PreviousSha256 =
                UpdateTransaction.Hash(executable),
            TargetSha256 = manifest.Sha256
        };

        UpdateHealth.Reset();

        transaction.Save();

        UpdateTransaction.BeginTesting();

        UpdateFiles.Replace(
            executable,
            candidate,
            current);

        UpdateProcess.CheckExecutable(
            executable,
            target);
    }

    private static Version ReadVersion(string executable)
    {
        var info = FileVersionInfo.GetVersionInfo(executable);

        return new Version(
            info.FileMajorPart,
            info.FileMinorPart,
            info.FileBuildPart);
    }

    private static Process StartWorker(string executable)
    {
        var info = new ProcessStartInfo
        {
            FileName = executable,
            WorkingDirectory =
                Path.GetDirectoryName(executable)!,
            UseShellExecute = false,
            CreateNoWindow = true
        };

        info.ArgumentList.Add("--background");

        return Process.Start(info)
            ?? throw new InvalidOperationException(
                "Не удалось запустить фоновую печать.");
    }
}
