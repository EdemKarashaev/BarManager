using System.Text.Json.Serialization;

namespace BarManager.PrintService;

internal sealed record UpdateManifest
{
    [JsonPropertyName("version")]
    public string Version { get; init; } = "";

    [JsonPropertyName("sha256")]
    public string Sha256 { get; init; } = "";

    [JsonPropertyName("size")]
    public long Size { get; init; }

    [JsonPropertyName("file")]
    public string File { get; init; } = "";
}
