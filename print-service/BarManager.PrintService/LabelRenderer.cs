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

        if (data.WidthMm != 58 || data.HeightMm is not (35 or 60))
            throw new LabelLayoutException("Неподдерживаемый размер этикетки.");

        // Keep the existing layout for labels that already fit.
        // On 58 × 60 mm only, retry with tighter vertical gaps before
        // rejecting a long label. No text is removed or clipped.
        float[] spacings = data.HeightMm == 35
            ? new[] { 0.45f }
            : new[] { 1f, 0.75f, 0.5f, 0.25f };

        foreach (float spacing in spacings)
        {
            for (int step = 0; step <= 10; step++)
            {
                float scale = (data.HeightMm == 35 ? 0.78f : 1f) - step * 0.025f;

                if (Layout(g, data, scale, spacing, false) <= data.HeightMm - 3.5f)
                {
                    Layout(g, data, scale, spacing, true);
                    return;
                }
            }
        }

        throw new LabelLayoutException(
            $"Текст не помещается на этикетке " +
            $"{data.WidthMm} × {data.HeightMm} мм.");
    }

    private static float Layout(
        Graphics g, LabelData data,
        float scale, float spacing, bool draw)
    {
        bool compact = data.HeightMm == 35;
        float x = compact ? 2.8f : 3.8f;
        float width = 58 - 2 * x;
        float y = x;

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

        if (compact)
        {
            float leftWidth = (width - 1.5f) * 0.55f;
            float rightX = x + leftWidth + 1.5f;
            float rightWidth = width - leftWidth - 1.5f;
            float ly = y, ry = y;
            void Left(string t, Font f) { ly += Block(t, f, x, ly, leftWidth) + 0.25f; }
            void Right(string t, Font f) { ry += Block(t, f, rightX, ry, rightWidth) + 0.25f; }
            Left("Состав: " + Value(data.Composition), body);
            Left("Выход порции: " + Value(data.YieldText), body);
            if (!string.IsNullOrWhiteSpace(data.AlcoholStrength))
                Left("Крепость: " + data.AlcoholStrength, bold);
            Right("Температура: " + Value(data.Temperature), small);
            Right("Хранение: " + Value(data.Conditions), small);
            Right("Срок хранения: " + Value(data.ShelfLife), small);
            Right("Ресторан: " + Value(data.Restaurant), small);
            y = Math.Max(ly, ry);
        }
        else
        {
        Text("Состав: " + Value(data.Composition), body);
        Text("Выход порции: " + Value(data.YieldText), body);

        if (!string.IsNullOrWhiteSpace(data.AlcoholStrength))
            Text("Крепость: " + data.AlcoholStrength, bold);
        Text("Температура: " + Value(data.Temperature), small);
        Text("Хранение: " + Value(data.Conditions), small);
        Text("Срок хранения: " + Value(data.ShelfLife), small);
        }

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

        if (!compact) Text("Ресторан: " + Value(data.Restaurant), small);
        Text("Сотрудник: " + Value(data.Employee), small);

        y += compact ? 1.2f : 0.5f;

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
