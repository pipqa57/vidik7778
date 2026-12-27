namespace MemLab.Core;

public readonly record struct CropRect(double X, double Y, double Width, double Height);

public static class MemeFormatExtensions
{
    /// <summary>Размер экспорта в пикселях. Основной вертикальный формат — 1080×1920.</summary>
    public static (int Width, int Height) GetExportSize(this MemeFormat format) => format switch
    {
        MemeFormat.Portrait45 => (1080, 1350),
        MemeFormat.Square11 => (1080, 1080),
        _ => (1080, 1920),
    };

    public static string LabelRu(this MemeFormat format) => format switch
    {
        MemeFormat.Portrait45 => "4:5",
        MemeFormat.Square11 => "1:1",
        _ => "9:16",
    };

    public static string FullLabelRu(this MemeFormat format) => format switch
    {
        MemeFormat.Portrait45 => "4:5 (1080×1350)",
        MemeFormat.Square11 => "1:1 (1080×1080)",
        _ => "9:16 вертикальный (1080×1920)",
    };
}

/// <summary>Чистая математика обрезки «cover» с масштабом и смещением. Тестируется без UI.</summary>
public static class CropCalculator
{
    public static CropRect ComputeCover(
        double sourceWidth, double sourceHeight,
        double targetWidth, double targetHeight,
        double scale, double offsetX, double offsetY)
    {
        if (sourceWidth <= 0 || sourceHeight <= 0)
            throw new ArgumentOutOfRangeException(nameof(sourceWidth), "Размер исходного изображения должен быть положительным.");
        if (targetWidth <= 0 || targetHeight <= 0)
            throw new ArgumentOutOfRangeException(nameof(targetWidth), "Размер целевого кадра должен быть положительным.");

        scale = Math.Max(1.0, scale);
        offsetX = Math.Clamp(offsetX, -1, 1);
        offsetY = Math.Clamp(offsetY, -1, 1);

        double targetRatio = targetWidth / targetHeight;
        double sourceRatio = sourceWidth / sourceHeight;

        double cropW, cropH;
        if (sourceRatio > targetRatio)
        {
            cropH = sourceHeight;
            cropW = cropH * targetRatio;
        }
        else
        {
            cropW = sourceWidth;
            cropH = cropW / targetRatio;
        }

        // Масштаб крупнее плана: окно обрезки меньше, но не больше исходника.
        cropW = Math.Min(sourceWidth, cropW / scale);
        cropH = Math.Min(sourceHeight, cropH / scale);

        double slackX = Math.Max(0, sourceWidth - cropW);
        double slackY = Math.Max(0, sourceHeight - cropH);
        double x = slackX / 2.0 + offsetX * slackX / 2.0;
        double y = slackY / 2.0 + offsetY * slackY / 2.0;

        return new CropRect(x, y, cropW, cropH);
    }
}

/// <summary>
/// Безопасные зоны вертикального кадра: сверху и снизу интерфейсы плеера могут
/// перекрывать текст, поэтому редактор показывает направляющие. Это ориентир
/// для компоновки, а не обещание алгоритма платформы.
/// </summary>
public static class SafeZones
{
    public const double TopFraction = 0.10;
    public const double BottomFraction = 0.82; // текст не ниже этой доли высоты

    public static double TopY(double height) => height * TopFraction;
    public static double BottomY(double height) => height * BottomFraction;
}
