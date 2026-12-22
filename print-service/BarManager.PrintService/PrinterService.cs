using System.Drawing;
using System.Drawing.Printing;

namespace BarManager.PrintService;

internal static class PrinterService
{

    public static void PrintLabel(
        string printerName,
        LabelData data,
        int copies)
    {
        if (data.WidthMm != 58 || data.HeightMm is not (35 or 60))
            throw new ArgumentException("Неподдерживаемый размер этикетки.");
        if (copies < 1 || copies > 100)
            throw new ArgumentOutOfRangeException(nameof(copies));

        using var document = new PrintDocument();

        document.DocumentName = "Bar Manager - " + data.Name;
        document.PrinterSettings.PrinterName = printerName;

        if (!document.PrinterSettings.IsValid)
            throw new InvalidOperationException(
                "Выбранный принтер недоступен.");

        document.PrintController = new StandardPrintController();

        document.DefaultPageSettings.PaperSize =
            new PaperSize(
                $"{data.WidthMm} x {data.HeightMm} mm",
                (int)Math.Round(data.WidthMm / 0.254),
                (int)Math.Round(data.HeightMm / 0.254));

        document.DefaultPageSettings.Margins =
            new Margins(0, 0, 0, 0);

        document.DefaultPageSettings.Landscape = false;
        document.PrinterSettings.Copies = 1;


        using (var bitmap = new Bitmap(
            (int)Math.Ceiling(data.WidthMm * 203 / 25.4),
            (int)Math.Ceiling(data.HeightMm * 203 / 25.4)))
        {
            bitmap.SetResolution(203, 203);

            using var graphics = Graphics.FromImage(bitmap);
            LabelRenderer.Draw(graphics, data);
        }

        int printed = 0;

        document.PrintPage += (_, e) =>
        {
            var g = e.Graphics
                ?? throw new InvalidOperationException(
                    "Ошибка формирования страницы.");

            g.PageUnit = GraphicsUnit.Millimeter;

            g.TranslateTransform(
                -e.PageSettings.HardMarginX * 0.254f,
                -e.PageSettings.HardMarginY * 0.254f);

            LabelRenderer.Draw(g, data);

            printed++;
            e.HasMorePages = printed < copies;
        };

        document.Print();
    }

    public static void PrintTest(
        string printerName,
        int widthMm = 58,
        int heightMm = 60)
    {
        var now = DateTime.Now;

        var data = new LabelData
        {
            WidthMm = widthMm,
            HeightMm = heightMm,
            Name = "НЕГРОНИ — ТЕСТ",
            Composition = "Джин, вермут, биттер",
            YieldText = "100 мл",
            Temperature = "ТЕСТ",
            Conditions = "ТЕСТ",
            ShelfLife = "ТЕСТ",
            ManufacturedAt = now.ToString("dd.MM.yyyy HH:mm"),
            ExpiresAt = "ТЕСТ",
            Restaurant = "Тестовая печать",
            Employee = "Тест"
        };

        PrintLabel(printerName, data, 1);
    }
}
