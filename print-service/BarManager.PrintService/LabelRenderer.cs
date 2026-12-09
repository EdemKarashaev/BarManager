using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;

namespace BarManager.PrintService;

internal static class LabelRenderer
{
    public static void Draw(Graphics g, LabelData data)
    {
        g.PageUnit = GraphicsUnit.Millimeter;
        g.SmoothingMode = SmoothingMode.HighQuality;
        g.TextRenderingHint =
            TextRenderingHint.SingleBitPerPixelGridFit;

        if (data.WidthMm < 25 || data.WidthMm > 110 ||
            data.HeightMm < 25 || data.HeightMm > 200)
            throw new LabelLayoutException(
                "Недопустимый размер этикетки.");

        int maxSteps = data.HeightMm < 50 ? 8 : 4;

        for (int step = 0; step <= maxSteps; step++)
        {
            float scale = 1f - step * 0.05f;

            if (Layout(g, data, scale, false) <= data.HeightMm - 3.5f)
            {
                Layout(g, data, scale, true);
                return;
            }
        }

        throw new LabelLayoutException(
            $"Текст не помещается на этикетке " +
            $"{data.WidthMm} × {data.HeightMm} мм.");
    }

    private static float Layout(
        Graphics g, LabelData data,
        float scale, bool draw)
    {
        bool compact = data.HeightMm < 50;
        float x = compact ? 2.8f : 3.8f;
        float width = data.WidthMm - x * 2;

        float y = compact ? 2.8f : 3.8f;
        float spacing = compact ? 0.45f : 1f;

        using var brand = new Font(
            "Arial", 14 * scale, FontStyle.Bold);
        using var subtitle = new Font(
            "Arial", 5.2f * scale);
        using var name = new Font(
            "Arial", 11 * scale, FontStyle.Bold);
        using var body = new Font(
            "Arial", 7 * scale);
        using var small = new Font(
            "Arial", 6.5f * scale);
        using var bold = new Font(
            "Arial", 7 * scale, FontStyle.Bold);
        using var dateTitle = new Font(
            "Arial", 7f * scale, FontStyle.Bold);
        using var pen = new Pen(Color.Black, 0.2f);
        using var frame = new Pen(Color.Black, 0.32f);

        string Value(string? value) =>
            string.IsNullOrWhiteSpace(value) ? "—" : value;

        float Block(
            string text, Font font,
            float left, float top, float w,
            bool centered = false)
        {
            using var format = new StringFormat
            {
                Alignment = centered
                    ? StringAlignment.Center
                    : StringAlignment.Near
            };

            var size = g.MeasureString(
                text, font, new SizeF(w, 1000), format);

            if (draw)
                g.DrawString(
                    text, font, Brushes.Black,
                    new RectangleF(
                        left, top, w, size.Height + 0.2f),
                    format);

            return size.Height;
        }

        void Text(
            string text, Font font,
            bool centered = false,
            float gap = 0.65f)
        {
            y += Block(
                text, font, x, y, width, centered);
            y += gap * scale * spacing;
        }

        void Line()
        {
            y += 0.65f * scale * spacing;

            if (draw)
                g.DrawLine(pen, x, y, x + width, y);

            y += 0.9f * scale * spacing;
        }

        if (draw)
        {
            using var path = new GraphicsPath();

            path.AddArc(2, 2, 3.6f, 3.6f, 180, 90);
            path.AddArc(data.WidthMm - 5.6f, 2, 3.6f, 3.6f, 270, 90);
            path.AddArc(data.WidthMm - 5.6f, data.HeightMm - 5.6f, 3.6f, 3.6f, 0, 90);
            path.AddArc(2, data.HeightMm - 5.6f, 3.6f, 3.6f, 90, 90);

            path.CloseFigure();

            g.DrawPath(frame, path);
        }

        Text("KETCH UP", brand, true, 0.8f);

        Line();

        Text(
            "ПРОДУКЦИЯ СОБСТВЕННОГО ПРИГОТОВЛЕНИЯ",
            subtitle, true, 0.7f);

        Text(
            Value(data.Name).ToUpperInvariant(),
            name, true, 0.7f);

        Line();

        Text("Состав: " + Value(data.Composition), body);
        Text("Выход порции: " + Value(data.YieldText), body);

        if (!string.IsNullOrWhiteSpace(data.AlcoholStrength))
            Text("Крепость: " + data.AlcoholStrength, bold);
        Text("Температура: " + Value(data.Temperature), small);
        Text("Хранение: " + Value(data.Conditions), small);
        Text("Срок хранения: " + Value(data.ShelfLife), small);

        Line();

        const float columnGap = 2f;
        float columnWidth = (width - columnGap) / 2f;
        float right = x + columnWidth + columnGap;

        float leftTitle = Block(
            "ИЗГОТОВЛЕНО",
            dateTitle, x, y, columnWidth);

        float rightTitle = Block(
            "ГОДЕН ДО",
            dateTitle, right, y, columnWidth);

        y += Math.Max(leftTitle, rightTitle) + 0.3f;

        float leftDate = Block(
            Value(data.ManufacturedAt),
            small, x, y, columnWidth);

        float rightDate = Block(
            Value(data.ExpiresAt),
            bold, right, y, columnWidth);

        y += Math.Max(leftDate, rightDate) + 0.5f;

        Line();

        Text("Ресторан: " + Value(data.Restaurant), small);
        Text("Сотрудник: " + Value(data.Employee), small);

        y += 0.5f;

        Text("Подпись: " +
            new string('_', Math.Min(22,
                Math.Max(5, (int)(width / 2)))),
            body);

        return y;
    }
}

internal sealed class LabelLayoutException : Exception
{
    public LabelLayoutException(string message)
        : base(message) { }
}
