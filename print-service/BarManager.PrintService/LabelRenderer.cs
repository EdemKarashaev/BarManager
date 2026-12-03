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
        g.TextRenderingHint = TextRenderingHint.SingleBitPerPixelGridFit;

        for (float scale = 1f; scale >= 0.79f; scale -= 0.05f)
        {
            if (Layout(g, data, scale, false) <= 57f)
            {
                Layout(g, data, scale, true);
                return;
            }
        }

        throw new InvalidOperationException(
            "Текст не помещается на этикетке 58 × 60 мм."
        );
    }

    private static float Layout(
        Graphics g, LabelData data, float scale, bool draw)
    {
        const float x = 3.5f;
        const float width = 51f;

        float y = 3.5f;

        using var brand = new Font(
            "Arial", 13 * scale, FontStyle.Bold);
        using var subtitle = new Font(
            "Arial", 4.5f * scale, FontStyle.Bold);
        using var name = new Font(
            "Arial", 10 * scale, FontStyle.Bold);
        using var body = new Font(
            "Arial", 6.5f * scale);
        using var bold = new Font(
            "Arial", 7.5f * scale, FontStyle.Bold);
        using var pen = new Pen(Color.Black, 0.2f);

        void Text(string value, Font font, bool centered = false)
        {
            using var format = new StringFormat
            {
                Alignment = centered
                    ? StringAlignment.Center
                    : StringAlignment.Near
            };

            var size = g.MeasureString(
                value, font, new SizeF(width, 1000), format);

            if (draw)
            {
                g.DrawString(
                    value, font, Brushes.Black,
                    new RectangleF(x, y, width, size.Height + 0.2f),
                    format);
            }

            y += size.Height + 0.35f;
        }

        void Line()
        {
            y += 0.5f;

            if (draw)
                g.DrawLine(pen, x, y, x + width, y);

            y += 0.7f;
        }

        string Value(string value) =>
            string.IsNullOrWhiteSpace(value) ? "—" : value;

        if (draw)
            g.DrawRectangle(pen, 2, 2, 54, 56);

        Text("KETCH UP", brand, true);
        Text("ПРОДУКЦИЯ СОБСТВЕННОГО ПРИГОТОВЛЕНИЯ",
            subtitle, true);

        Line();

        Text(data.Name.ToUpperInvariant(), name, true);

        Line();

        Text("Состав: " + Value(data.Composition), body);
        Text("Выход порции: " + Value(data.YieldText), body);
        Text("Температура: " + Value(data.Temperature), body);
        Text("Хранение: " + Value(data.Conditions), body);
        Text("Срок хранения: " + Value(data.ShelfLife), body);

        Line();

        Text("Изготовлено: " + Value(data.ManufacturedAt), body);
        Text("ГОДЕН ДО: " + Value(data.ExpiresAt), bold);

        Line();

        Text("Ресторан: " + Value(data.Restaurant), body);
        Text("Сотрудник: " + Value(data.Employee), body);

        y += 0.5f;

        Text("Подпись: __________________", body);

        return y;
    }
}
