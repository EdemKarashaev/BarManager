namespace BarManager.PrintService;

internal sealed class UpdateMonitor : IDisposable
{
    private readonly bool enabled;
    private readonly CancellationTokenSource cancellation;
    private Task? check;
    private DateTime nextCheck =
        DateTime.UtcNow.AddMinutes(1);

    public UpdateMonitor(
        bool enabled,
        CancellationToken token)
    {
        this.enabled = enabled;
        cancellation =
            CancellationTokenSource
                .CreateLinkedTokenSource(token);
    }

    public void Tick()
    {
        if (!enabled ||
            DateTime.UtcNow < nextCheck ||
            check is { IsCompleted: false })
            return;

        nextCheck = DateTime.UtcNow.AddMinutes(30);

        var token = cancellation.Token;

        check = Task.Run(async () =>
        {
            try
            {
                string? path =
                    await UpdateDownloader.CheckAsync(token);

                if (path is not null)
                {
                    UpdateValidator.Validate(
                        path,
                        Version.Parse(ServerConfig.Version));

                    Console.WriteLine(
                        "Обновление проверено: " + path);

                    Directory.Delete(
                        Path.GetDirectoryName(path)!, true);
                }
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                Console.WriteLine(
                    "Проверка обновлений: " + ex.Message);
            }
        }, token);
    }

    public void Dispose()
    {
        cancellation.Cancel();
        cancellation.Dispose();
    }
}
