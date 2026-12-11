using System.Drawing;
using System.Drawing.Imaging;

namespace BarManager.PrintService;

internal static class LabelPreviewExporter
{
    public static void Save(LabelData data, string path)
    {
        const float dpi = 203;

        int width = (int)Math.Ceiling(data.WidthMm / 25.4 * dpi);
        int height = (int)Math.Ceiling(data.HeightMm / 25.4 * dpi);

        using var bitmap = new Bitmap(width, height);

        bitmap.SetResolution(dpi, dpi);

        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.Clear(Color.White);
            LabelRenderer.Draw(graphics, data);
        }

        bitmap.Save(path, ImageFormat.Png);
    }
}
