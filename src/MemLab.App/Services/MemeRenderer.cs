using System.Globalization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MemLab.Core;

namespace MemLab.App.Services;

/// <summary>
/// Единый путь отрисовки: предпросмотр в редакторе и экспорт PNG рисуются
/// одним методом, поэтому WYSIWYG. Разница — только разрешение и направляющие.
/// </summary>
public static class MemeRenderer
{
    private static readonly CultureInfo RuCulture = CultureInfo.GetCultureInfo("ru-RU");
    private static readonly Typeface MemeTypeface = new(
        new FontFamily("Impact, Arial Black, Segoe UI"), FontStyles.Normal, FontWeights.Bold, FontStretches.Normal);

    public static BitmapSource Render(MemeProject project, BitmapSource source, int width, int height, bool showGuides)
    {
        ArgumentNullException.ThrowIfNull(project);
        ArgumentNullException.ThrowIfNull(source);
        if (width <= 0 || height <= 0) throw new ArgumentOutOfRangeException(nameof(width), "Размер кадра должен быть положительным.");

        var visual = new DrawingVisual();
        using (DrawingContext dc = visual.RenderOpen())
        {
            // Фон и изображение с обрезкой cover + масштаб + смещение.
            // DrawingContext не имеет публичной перегрузки DrawImage(source, sourceRect, destRect),
            // поэтому кадр задаём клипом, а положение картинки — матричной трансформацией.
            dc.DrawRectangle(Brushes.Black, null, new Rect(0, 0, width, height));
            var crop = CropCalculator.ComputeCover(
                source.PixelWidth, source.PixelHeight, width, height,
                project.CropScale, project.CropOffsetX, project.CropOffsetY);
            var clipGeometry = new RectangleGeometry(new Rect(0, 0, width, height));
            clipGeometry.Freeze();
            double scaleX = width / Math.Max(1, crop.Width);
            double scaleY = height / Math.Max(1, crop.Height);
            var matrix = new Matrix(scaleX, 0, 0, scaleY, -crop.X * scaleX, -crop.Y * scaleY);
            dc.PushClip(clipGeometry);
            dc.PushTransform(new MatrixTransform(matrix));
            dc.DrawImage(source, new Rect(0, 0, source.PixelWidth, source.PixelHeight));
            dc.Pop();
            dc.Pop();

            Brush textBrush = ParseTextBrush(project.TextColorHex);
            double fontPx = height * 0.042 * Math.Max(0.5, project.FontScale);
            double marginX = width * 0.04;
            double maxTextWidth = width * 0.92;

            var topFormatted = BuildFormatted(project.TopText, fontPx, maxTextWidth, project.TextAlignment, textBrush);
            var bottomFormatted = BuildFormatted(project.BottomText, fontPx, maxTextWidth, project.TextAlignment, textBrush);

            double topY = height * 0.115; // чуть ниже верхней направляющей безопасной зоны
            double bottomLimitY = height * SafeZones.BottomFraction;

            if (topFormatted is not null)
                DrawMemeText(dc, topFormatted, new Point(marginX, topY), fontPx, project, textBrush);

            if (bottomFormatted is not null)
            {
                double y = Math.Max(topY, bottomLimitY - bottomFormatted.Height);
                DrawMemeText(dc, bottomFormatted, new Point(marginX, y), fontPx, project, textBrush);
            }

            if (showGuides)
                DrawSafeZoneGuides(dc, width, height);
        }

        var bitmap = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(visual);
        bitmap.Freeze();
        return bitmap;
    }

    private static FormattedText? BuildFormatted(string? text, double fontPx, double maxWidth, string alignment, Brush brush)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var formatted = new FormattedText(
            text.Trim(), RuCulture, FlowDirection.LeftToRight, MemeTypeface, fontPx, brush, 96)
        {
            MaxTextWidth = maxWidth,
            MaxTextHeight = fontPx * 12,
            TextAlignment = alignment switch
            {
                "Left" => TextAlignment.Left,
                "Right" => TextAlignment.Right,
                _ => TextAlignment.Center,
            },
            LineHeight = fontPx * 1.08,
        };
        // Форсируем вычисление высоты/переноса строк.
        _ = formatted.Height;
        return formatted;
    }

    private static void DrawMemeText(
        DrawingContext dc, FormattedText formatted, Point origin,
        double fontPx, MemeProject project, Brush textBrush)
    {
        var geometry = formatted.BuildGeometry(origin);
        if (project.OutlineEnabled && project.OutlineWidth > 0)
        {
            double thickness = Math.Max(1.0, fontPx * 0.085 * project.OutlineWidth);
            var outlinePen = new Pen(Brushes.Black, thickness)
            {
                LineJoin = PenLineJoin.Round,
                StartLineCap = PenLineCap.Round,
                EndLineCap = PenLineCap.Round,
            };
            outlinePen.Freeze();
            dc.DrawGeometry(null, outlinePen, geometry);
        }
        dc.DrawGeometry(textBrush, null, geometry);
    }

    private static void DrawSafeZoneGuides(DrawingContext dc, int width, int height)
    {
        double topY = SafeZones.TopY(height);
        double bottomY = SafeZones.BottomY(height);
        double x = width * 0.04;
        double w = width * 0.92;

        // Затеняем зоны, где текст может перекрыть интерфейс плеера.
        var shade = new SolidColorBrush(Color.FromArgb(70, 0, 0, 0));
        shade.Freeze();
        dc.DrawRectangle(shade, null, new Rect(0, 0, width, topY));
        dc.DrawRectangle(shade, null, new Rect(0, bottomY, width, height - bottomY));

        var pen = new Pen(new SolidColorBrush(Color.FromArgb(230, 255, 45, 150)), Math.Max(1.5, height * 0.0012))
        {
            DashStyle = new DashStyle(new DoubleCollection { 8, 5 }, 0),
        };
        pen.Freeze();
        dc.DrawRectangle(null, pen, new Rect(x, topY, w, bottomY - topY));

        var labelBrush = new SolidColorBrush(Color.FromArgb(255, 255, 45, 150));
        labelBrush.Freeze();
        var label = new FormattedText(
            "текст лучше держать в этой зоне", RuCulture, FlowDirection.LeftToRight,
            new Typeface("Segoe UI"), Math.Max(11, height * 0.013), labelBrush, 96);
        dc.DrawText(label, new Point(x + 6, topY + 4));
    }

    private static Brush ParseTextBrush(string? hex)
    {
        try
        {
            if (!string.IsNullOrWhiteSpace(hex) &&
                ColorConverter.ConvertFromString(hex.Trim()) is Color color)
            {
                var brush = new SolidColorBrush(color);
                brush.Freeze();
                return brush;
            }
        }
        catch (Exception)
        {
            // Ниже — белый по умолчанию.
        }
        return Brushes.White;
    }
}
