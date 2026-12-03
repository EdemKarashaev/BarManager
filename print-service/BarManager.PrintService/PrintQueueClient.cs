using System.Text.Json;

namespace BarManager.PrintService;

internal sealed record PrintJob(
    Guid Id,
    LabelData Data,
    int Copies,
    DateTimeOffset ExpiresAt);

internal sealed class PrintQueueClient
{
    private readonly SupabaseClient _client;
    private readonly DeviceCredentials _credentials;

    public PrintQueueClient(
        SupabaseClient client,
        DeviceCredentials credentials)
    {
        _client = client;
        _credentials = credentials;
    }

    public async Task<PrintJob?> ClaimAsync(
        CancellationToken cancellationToken = default)
    {
        var result = await _client.RpcAsync(
            "bm_print_claim_job",
            new
            {
                p_device_token = _credentials.DeviceToken
            },
            cancellationToken);

        if (result.ValueKind == JsonValueKind.Null)
            return null;

        var id = result.GetProperty("job_id").GetGuid();

        var data = result.GetProperty("label_data")
            .Deserialize<LabelData>(
                new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                })
            ?? throw new InvalidDataException(
                "Не удалось прочитать этикетку.");

        int copies = result.GetProperty("copies").GetInt32();

        var expiresAt = result
            .GetProperty("expires_at")
            .GetDateTimeOffset();

        return new PrintJob(
            id, data, copies, expiresAt);
    }

    public async Task FinishAsync(
        Guid jobId,
        string status,
        string? error = null,
        CancellationToken cancellationToken = default)
    {
        if (status is not ("submitted"
            or "failed" or "uncertain"))
        {
            throw new ArgumentException(
                "Некорректный статус задания.");
        }

        var result = await _client.RpcAsync(
            "bm_print_finish_job",
            new
            {
                p_device_token = _credentials.DeviceToken,
                p_job_id = jobId,
                p_status = status,
                p_error_message = error
            },
            cancellationToken);

        if (!result.GetProperty("ok").GetBoolean()
            || result.GetProperty("status").GetString()
                != status)
        {
            throw new InvalidOperationException(
                "Сервер не подтвердил результат.");
        }
    }
}
