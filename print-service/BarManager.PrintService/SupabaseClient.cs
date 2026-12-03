using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;

namespace BarManager.PrintService;

internal sealed class SupabaseClient
{
    private static readonly HttpClient Http = new(
        new HttpClientHandler
        {
            AllowAutoRedirect = false
        })
    {
        Timeout = TimeSpan.FromSeconds(20)
    };

    private readonly string _url;
    private readonly string _key;

    public SupabaseClient(string url, string key)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !uri.Host.EndsWith(
                ".supabase.co",
                StringComparison.OrdinalIgnoreCase)
            || uri.AbsolutePath != "/"
            || !string.IsNullOrEmpty(uri.UserInfo)
            || !string.IsNullOrEmpty(uri.Query)
            || !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new ArgumentException(
                "Некорректный адрес Supabase.");
        }

        if (!key.StartsWith(
            "sb_publishable_",
            StringComparison.Ordinal))
        {
            throw new ArgumentException(
                "Требуется публичный ключ Supabase.");
        }

        _url = url.TrimEnd('/');
        _key = key;
    }

    public async Task<JsonElement> RpcAsync(
        string function,
        object parameters,
        CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            $"{_url}/rest/v1/rpc/{function}");

        request.Headers.Add("apikey", _key);
        request.Content = JsonContent.Create(parameters);

        using var response = await Http.SendAsync(
            request, cancellationToken);

        string body = await response.Content
            .ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            string message =
                $"Ошибка сервера: {(int)response.StatusCode}";

            try
            {
                using var error = JsonDocument.Parse(body);

                if (error.RootElement.TryGetProperty(
                    "message", out var value))
                {
                    message = value.GetString() ?? message;
                }
            }
            catch (JsonException)
            {
            }

            throw new InvalidOperationException(message);
        }

        using var result = JsonDocument.Parse(body);
        return result.RootElement.Clone();
    }
}
