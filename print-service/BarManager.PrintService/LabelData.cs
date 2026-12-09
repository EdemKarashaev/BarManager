namespace BarManager.PrintService;

internal sealed record LabelData
{
    public int WidthMm { get; init; } = 58;
    public int HeightMm { get; init; } = 60;

    public string Name { get; init; } = "";
    public string Composition { get; init; } = "";
    public string YieldText { get; init; } = "";
    public string AlcoholStrength { get; init; } = "";
    public string Temperature { get; init; } = "";
    public string Conditions { get; init; } = "";
    public string ShelfLife { get; init; } = "";
    public string ManufacturedAt { get; init; } = "";
    public string ExpiresAt { get; init; } = "";
    public string Restaurant { get; init; } = "";
    public string Employee { get; init; } = "";
}
