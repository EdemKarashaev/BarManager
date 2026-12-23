using System.Diagnostics;
using System.Collections.Concurrent;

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
            var remote = new RemoteUpdateClient();
            var reportedVersions = new ConcurrentQueue<Version>();
            Version? latest = null;
            DateTimeOffset checkStarted = DateTimeOffset.UtcNow;
            DateTimeOffset nextCheck = DateTimeOffset.UtcNow;
            DateTimeOffset nextPoll = DateTimeOffset.MinValue;
            remote.State(File.Exists(PilotPath) ? "idle" : "disabled");

            try
            {
                while (!worker.HasExited)
                {
                    bool automatic = File.Exists(PilotPath);

                    if (reportedVersions.TryDequeue(out var version))
                    {
                        latest = version;
                        remote.State(remote.Command == "check" || version <= current
                            ? "checking" : "downloading", version);
                        nextPoll = DateTimeOffset.MinValue;
                    }

                    if (DateTimeOffset.UtcNow >= nextPoll)
                    {
                        remote.Exchange(automatic, download is null);
                        nextPoll = DateTimeOffset.UtcNow.AddSeconds(15);
                    }

                    if (download is null &&
                        (remote.Command is not null ||
                         (automatic && DateTimeOffset.UtcNow >= nextCheck)))
                    {
                        nextCheck = DateTimeOffset.UtcNow.AddMinutes(30);
                        checkStarted = DateTimeOffset.UtcNow;
                        latest = null;
                        remote.State("checking");
                        nextPoll = DateTimeOffset.MinValue;

                        download = UpdateDownloader.CheckAsync(
                            cancellation.Token, current,
                            remote.Command == "check",
                            v => reportedVersions.Enqueue(v));
                    }

                    if (download is not null && download.IsCompleted)
                    {
                        string? candidate = null;
                        bool defer = false;

                        try
                        {
                            candidate = download.GetAwaiter().GetResult();
                            // The callback can finish after the preceding poll.
                            while (reportedVersions.TryDequeue(out var reported))
                                latest = reported;

                            if (candidate is null)
                            {
                                remote.State(latest is not null && latest > current
                                    ? "available" : "up_to_date", latest);
                            }
                            else
                            {
                                var target = UpdateValidator.Validate(candidate, current);
                                latest = target;
                                string failed = File.Exists(FailedPath)
                                    ? File.ReadAllText(FailedPath).Trim() : "";
                                bool manualInstall = remote.Command == "install";

                                if (!manualInstall && !File.Exists(PilotPath))
                                {
                                    remote.State("available", target,
                                        "Автоматическое обновление отключено.");
                                }
                                else if (!manualInstall && failed == target.ToString())
                                {
                                    remote.State("failed", target,
                                        "Предыдущая попытка завершилась откатом; требуется команда администратора.");
                                }
                                else if (DateTimeOffset.UtcNow - checkStarted > TimeSpan.FromMinutes(12))
                                {
                                    remote.State("failed", target,
                                        "Истекло время ожидания безопасной установки.");
                                }
                                else if (PrintJournal.Load() is not null)
                                {
                                    // Keep the verified candidate until the print
                                    // journal is clear. Never cancel a print job.
                                    remote.State("waiting_print", target);
                                    defer = true;
                                }
                                else
                                {
                                    remote.State("installing", target);
                                    remote.Exchange(File.Exists(PilotPath), false);

                                    UpdateProcess.CheckExecutable(candidate, target);

                                    if (worker.HasExited)
                                        break;

                                    WorkerControl.RequestStop();

                                    if (!worker.WaitForExit(90000))
                                    {
                                        remote.State("failed", target,
                                            "Рабочий процесс не остановился; установка отменена.");
                                        remote.Complete();
                                        remote.Exchange(File.Exists(PilotPath), false);
                                        Log("Рабочий процесс не остановился.");
                                        worker.WaitForExit();
                                        return;
                                    }

                                    worker.Dispose();

                                    try
                                    {
                                        Install(executable, candidate, current, target);
                                        worker = StartWorker(executable);

                                        bool ready = UpdateHealth.WaitForReady(
                                            target, worker, executable);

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
                                        remote.State("updated", target);

                                        try
                                        {
                                            File.Delete(UpdateFiles.BackupPath(executable));
                                            UpdateTransaction.Complete();
                                            if (File.Exists(FailedPath))
                                                File.Delete(FailedPath);
                                        }
                                        catch (Exception cleanupError)
                                        {
                                            Log("Очистка отложена: " + cleanupError.Message);
                                        }
                                        Log($"Обновление {current} завершено.");
                                    }
                                    catch (Exception ex)
                                    {
                                        Log("Ошибка обновления: " + ex.Message);
                                        remote.State("failed", target, ex.Message);
                                        WorkerControl.EnsureStopped();

                                        using (var updateLock = UpdateLock.Acquire())
                                            UpdateTransaction.Recover(executable);

                                        File.WriteAllText(FailedPath, target.ToString());
                                        current = ReadVersion(executable);
                                        worker = StartWorker(executable);
                                        remote.State("rolled_back", target, ex.Message);
                                    }
                                }
                            }
                        }
                        catch (Exception ex)
                        {
                            Log("Проверка обновлений: " + ex.Message);
                            remote.State("failed", latest, ex.Message);
                            if (!WorkerControl.IsRunning())
                                throw;
                        }
                        finally
                        {
                            if (!defer)
                            {
                                download = null;
                                remote.Complete();
                                remote.Exchange(File.Exists(PilotPath), false);
                                nextPoll = DateTimeOffset.UtcNow.AddSeconds(15);

                                if (candidate is not null)
                                {
                                    try { Directory.Delete(Path.GetDirectoryName(candidate)!, true); }
                                    catch { }
                                }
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
