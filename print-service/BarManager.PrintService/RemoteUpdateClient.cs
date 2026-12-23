using System.Text.Json;

namespace BarManager.PrintService;

// Only structured status and two fixed commands are exchanged. No shell
// commands, URLs or binaries are accepted from the database.
internal sealed class RemoteUpdateClient
{
    private readonly SupabaseClient client = new(ServerConfig.Url, ServerConfig.Key);
    private string? requestId;
    private bool done;
    private DateTimeOffset? checkedAt;
    private string phase = "idle";
    private string? detail;
    private Version? target;
    public string? Command { get; private set; }

    public void State(string value, Version? version = null, string? message = null)
    {
        phase = value;
        target = version;
        detail = message;
        if (value == "checking")
            checkedAt = DateTimeOffset.UtcNow;
    }

    public void Complete()
    {
        Command = null;
        done = requestId is not null;
    }

    public void Exchange(bool automatic, bool accept)
    {
        try
        {
            var credentials = DeviceCredentials.Load();
            if (credentials is null) return;

            var result = client.RpcAsync("bm_print_update_exchange", new
            {
                p_device_token = credentials.DeviceToken,
                p_launcher_version = ServerConfig.Version,
                p_automatic_enabled = automatic,
                p_phase = phase,
                p_checked_at = checkedAt,
                p_target_version = target?.ToString(),
                p_detail = detail is null ? null : detail[..Math.Min(detail.Length, 400)],
                p_request_id = requestId,
                p_done = done,
                p_accept = accept && (requestId is null || done)
            }).GetAwaiter().GetResult();

            if (done)
            {
                requestId = null;
                done = false;
            }

            if (result.TryGetProperty("request_id", out var id)
                && id.ValueKind == JsonValueKind.String
                && result.TryGetProperty("request_kind", out var kind)
                && kind.ValueKind == JsonValueKind.String
                && (kind.GetString() is "check" or "install"))
            {
                requestId = id.GetString();
                Command = kind.GetString();
            }
        }
        catch
        {
            // A legacy or temporarily unreachable server must not stop
            // printing or the existing local signed update mechanism.
        }
    }
}
