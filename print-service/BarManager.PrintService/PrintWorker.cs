using System.Diagnostics;
using System.Drawing.Printing;

namespace BarManager.PrintService;

internal static class PrintWorker
{
    public static void Run(DeviceConfig config, bool background = false)
    {
        using var updateLock = UpdateLock.Acquire();

        var credentials = DeviceCredentials.Load()
            ?? throw new InvalidOperationException(
                "Сначала подключите ресторан.");

        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        using var workerLock = new FileStream(
            Path.Combine(
                DeviceConfig.ConfigDirectory,
                "worker.lock"),
            FileMode.OpenOrCreate,
            FileAccess.ReadWrite,
            FileShare.None);

        using var stopEvent = WorkerControl.CreateStopEvent();

        using var cancellation = new CancellationTokenSource();

        ConsoleCancelEventHandler handler = (_, e) =>
        {
            e.Cancel = true;
            cancellation.Cancel();
        };

        if (!background) Console.CancelKeyPress += handler;

        try
        {
            RunAsync(
                config,
                credentials,
                stopEvent,
                cancellation.Token,
                background
            ).GetAwaiter().GetResult();
        }
        catch (OperationCanceledException)
            when (cancellation.IsCancellationRequested)
        {
            Console.WriteLine("Приём заданий остановлен.");
        }
        finally
        {
            if (!background) Console.CancelKeyPress -= handler;
        }
    }

    private static async Task RunAsync(
        DeviceConfig config,
        DeviceCredentials credentials,
        EventWaitHandle stopEvent,
        CancellationToken cancellationToken,
        bool background)
    {
        var client = new SupabaseClient(
            ServerConfig.Url,
            ServerConfig.Key);

        var queue = new PrintQueueClient(
            client,
            credentials);

        var heartbeat = Stopwatch.StartNew();

        bool healthReported = false;
        bool connected = false;
        int retrySeconds = 3;

        Console.WriteLine();
        Console.WriteLine("KETCH UP — Print Service");
        Console.WriteLine(
            $"Ресторан: {credentials.LocationName}");
        Console.WriteLine(
            $"Принтер: {config.PrinterName}");
        Console.WriteLine("Ctrl+C — остановить приём.");
        Console.WriteLine();

        while (!cancellationToken.IsCancellationRequested
            && !stopEvent.WaitOne(0))
        {
            try
            {
                EnsurePrinter(config.PrinterName);

                if (!connected
                    || heartbeat.Elapsed.TotalSeconds >= 15)
                {
                    await DeviceRegistration.CheckConnectionAsync(
                        client,
                        credentials,
                        config.PrinterName,
                        ServerConfig.Version);

                    if (!connected)
                        Log("Связь с сервером установлена.");

                    connected = true;
                    heartbeat.Restart();
                }

                var pending = PrintJournal.Load();

                if (pending is not null)
                {
                    if (pending.DeviceId != credentials.DeviceId)
                    {
                        throw new InvalidDataException(
                            "Журнал принадлежит другому устройству.");
                    }

                    await ConfirmAsync(queue, pending);
                }

                cancellationToken.ThrowIfCancellationRequested();

                if (stopEvent.WaitOne(0))
                    break;

                if (background && !healthReported)
                {
                    UpdateHealth.ReportReady();
                    healthReported = true;

                    Log("Готовность фоновой печати подтверждена.");
                }

                if (File.Exists(Path.Combine(
                    DeviceConfig.ConfigDirectory,
                    "update-testing.flag")))
                {
                    await Task.Delay(
                        TimeSpan.FromSeconds(1),
                        cancellationToken);

                    continue;
                }

                var job = await queue.ClaimAsync(
                    cancellationToken);

                if (job is not null)
                {
                    ProcessJob(
                        config,
                        credentials,
                        job);

                    var result = PrintJournal.Load()
                        ?? throw new InvalidDataException(
                            "Результат печати не сохранён.");

                    await ConfirmAsync(queue, result);
                }

                retrySeconds = 3;

                if (stopEvent.WaitOne(0))
                    break;

                await Task.Delay(
                    TimeSpan.FromSeconds(3),
                    cancellationToken);
            }
            catch (OperationCanceledException)
                when (cancellationToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                connected = false;

                if (stopEvent.WaitOne(0))
                    break;

                Log("Обработка приостановлена: " + ex.Message);
                Log($"Следующая проверка через {retrySeconds} сек.");

                await Task.Delay(
                    TimeSpan.FromSeconds(retrySeconds),
                    cancellationToken);

                retrySeconds = Math.Min(
                    retrySeconds * 2, 30);
            }
        }
    }

    private static void ProcessJob(
        DeviceConfig config,
        DeviceCredentials credentials,
        PrintJob job)
    {
        var journal = new PrintJournal
        {
            JobId = job.Id,
            DeviceId = credentials.DeviceId,
            Status = "uncertain",
            Error = "Печать начата, результат не подтверждён."
        };

        // Записываем задание ДО обращения к принтеру.
        journal.Save();

        if (job.ExpiresAt <= DateTimeOffset.UtcNow)
        {
            journal = journal with
            {
                Status = "failed",
                Error = "Истекло время ожидания печати."
            };
        }
        else if (job.Copies < 1 || job.Copies > 99)
        {
            journal = journal with
            {
                Status = "failed",
                Error = "Некорректное количество этикеток."
            };
        }
        else
        {
            try
            {
                EnsurePrinter(config.PrinterName);
            }
            catch
            {
                journal = journal with
                {
                    Status = "failed",
                    Error = "Принтер недоступен."
                };

                journal.Save();
                return;
            }

            try
            {
                Log($"Печать: {job.Data.Name} × {job.Copies}");

                PrinterService.PrintLabel(
                    config.PrinterName,
                    job.Data,
                    job.Copies);

                journal = journal with
                {
                    Status = "submitted",
                    Error = null
                };
            }
            catch (LabelLayoutException ex)
            {
                journal = journal with
                {
                    Status = "failed",
                    Error = ex.Message
                };
            }
            catch
            {
                journal = journal with
                {
                    Status = "uncertain",
                    Error = "Windows не подтвердила результат печати."
                };
            }
        }

        // Сохраняем результат до отправки на сервер.
        journal.Save();
    }

    private static async Task ConfirmAsync(
        PrintQueueClient queue,
        PrintJournal journal)
    {
        await queue.FinishAsync(
            journal.JobId,
            journal.Status,
            journal.Error);

        PrintJournal.Clear();

        Log($"Задание {journal.JobId}: {journal.Status}");
    }

    private static void EnsurePrinter(string printerName)
    {
        if (string.IsNullOrWhiteSpace(printerName))
        {
            throw new InvalidOperationException(
                "Принтер не настроен.");
        }

        var settings = new PrinterSettings
        {
            PrinterName = printerName
        };

        if (!settings.IsValid)
        {
            throw new InvalidOperationException(
                "Принтер недоступен.");
        }
    }

    private static void Log(string message)
    {
        Console.WriteLine(
            $"[{DateTime.Now:HH:mm:ss}] {message}");
    }
}
