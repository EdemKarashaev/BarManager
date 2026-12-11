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
            new PaperSize($"58 x {data.HeightMm} mm", 228, (int)Math.Round(data.HeightMm / 25.4 * 100));

        document.DefaultPageSettings.Margins =
            new Margins(0, 0, 0, 0);

        document.DefaultPageSettings.Landscape = false;
        document.PrinterSettings.Copies = 1;


        using (var bitmap = new Bitmap(464, (int)Math.Round(data.HeightMm / 25.4 * 203)))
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

    public static void PrintTest(string printerName)
    {
        using var document = new PrintDocument();

        document.DocumentName = "Bar Manager - Test";
        document.PrinterSettings.PrinterName = printerName;

        if (!document.PrinterSettings.IsValid)
            throw new InvalidOperationException(
                "Выбранный принтер недоступен."
            );

        document.PrintController =
            new StandardPrintController();

        document.DefaultPageSettings.PaperSize =
            new PaperSize("58 x 60 mm", 228, 236);

        document.DefaultPageSettings.Margins =
            new Margins(0, 0, 0, 0);

        document.DefaultPageSettings.Landscape = false;

        document.PrintPage += (_, e) =>
        {
            var g = e.Graphics
                ?? throw new InvalidOperationException(
                    "Ошибка формирования страницы."
                );

            g.PageUnit = GraphicsUnit.Millimeter;

            g.TranslateTransform(
                -e.PageSettings.HardMarginX * 0.254f,
                -e.PageSettings.HardMarginY * 0.254f
            );

            using var border = new Pen(Color.Black, 0.25f);
            using var brand = new Font(
                "Arial", 15, FontStyle.Bold
            );
            using var heading = new Font(
                "Arial", 9, FontStyle.Bold
            );
            using var body = new Font("Arial", 8);

            using var center = new StringFormat
            {
                Alignment = StringAlignment.Center
            };

            g.DrawRectangle(border, 2, 2, 54, 56);

            g.DrawString(
                "KETCH UP", brand, Brushes.Black,
                new RectangleF(3, 5, 52, 8), center
            );

            g.DrawString(
                "ТЕСТОВАЯ ПЕЧАТЬ",
                heading, Brushes.Black,
                new RectangleF(3, 15, 52, 7), center
            );

            g.DrawLine(border, 4, 23, 54, 23);

            g.DrawString(
                "Формат: 58 x 60 мм",
                body, Brushes.Black, 4, 27
            );

            g.DrawString(
                "Проверка кириллицы: Ёё",
                body, Brushes.Black, 4, 33
            );

            g.DrawString(
                "Bar Manager Print Service",
                body, Brushes.Black, 4, 39
            );

            g.DrawString(
                DateTime.Now.ToString("dd.MM.yyyy HH:mm"),
                body, Brushes.Black, 4, 45
            );

            e.HasMorePages = false;
        };

        document.Print();
    }
}
