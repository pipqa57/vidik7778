namespace MemLab.Core;

public sealed class ImageImportException : Exception
{
    public ImageImportException(string message) : base(message) { }
}

/// <summary>
/// Проверка локально загружаемых PNG/JPEG по сигнатуре и заголовкам, без UI.
/// Произвольные внешние URL сюда не принимаются: валидируются только байты файла.
/// </summary>
public static class ImageFileValidator
{
    /// <summary>Ограничение размера загружаемого файла: 20 МБ.</summary>
    public const long DefaultMaxBytes = 20L * 1024 * 1024;

    public static (int Width, int Height, string MediaType, string Extension) ValidateBytes(
        byte[] bytes, long maxBytes = DefaultMaxBytes)
    {
        if (bytes is null || bytes.Length == 0)
            throw new ImageImportException("Файл пустой. Выберите другое изображение.");
        if (bytes.Length > maxBytes)
            throw new ImageImportException(
                $"Файл слишком большой: {bytes.Length / (1024 * 1024)} МБ при ограничении {maxBytes / (1024 * 1024)} МБ. " +
                "Уменьшите изображение и попробуйте снова.");

        if (IsPng(bytes))
        {
            var (w, h) = ReadPngSize(bytes);
            return (w, h, "image/png", ".png");
        }

        if (IsJpeg(bytes))
        {
            var (w, h) = ReadJpegSize(bytes);
            return (w, h, "image/jpeg", ".jpg");
        }

        throw new ImageImportException(
            "Поддерживаются только PNG и JPEG. Судя по содержимому файла, это другой формат " +
            "(или файл повреждён). Сохраните изображение как PNG/JPG и попробуйте снова.");
    }

    public static bool IsPng(byte[] b) =>
        b.Length >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47 &&
        b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A;

    public static bool IsJpeg(byte[] b) =>
        b.Length >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF;

    public static (int Width, int Height) ReadPngSize(byte[] b)
    {
        // PNG: сигнатура(8) + длина(4) + "IHDR"(4) + ширина(4 BE) + высота(4 BE)
        if (b.Length < 24 || !(b[12] == 'I' && b[13] == 'H' && b[14] == 'D' && b[15] == 'R'))
            throw new ImageImportException("Не удалось прочитать размеры PNG: повреждённый заголовок IHDR.");
        int w = BigEndian32(b, 16);
        int h = BigEndian32(b, 20);
        if (w <= 0 || h <= 0)
            throw new ImageImportException("Не удалось прочитать размеры PNG.");
        return (w, h);
    }

    public static (int Width, int Height) ReadJpegSize(byte[] b)
    {
        int pos = 2; // после SOI (FF D8)
        while (pos + 9 < b.Length)
        {
            if (b[pos] != 0xFF)
            {
                pos++;
                continue;
            }
            byte marker = b[pos + 1];
            // SOF0/SOF1/SOF2: FF C0|C1|C2, затем длина(2), точность(1), высота(2 BE), ширина(2 BE)
            if (marker is 0xC0 or 0xC1 or 0xC2)
            {
                int h = BigEndian16(b, pos + 5);
                int w = BigEndian16(b, pos + 7);
                if (w <= 0 || h <= 0)
                    throw new ImageImportException("Не удалось прочитать размеры JPEG.");
                return (w, h);
            }
            // Маркеры без сегмента: TEM (01), RST0-7 (D0-D7), SOI (D8), EOI (D9)
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD9))
            {
                pos += 2;
                continue;
            }
            int segLen = BigEndian16(b, pos + 2);
            if (segLen < 2)
                throw new ImageImportException("Не удалось прочитать размеры JPEG: повреждённый сегмент.");
            pos += 2 + segLen;
        }
        throw new ImageImportException("Не удалось найти размеры JPEG (SOF-маркер не найден). Файл может быть повреждён.");
    }

    private static int BigEndian16(byte[] b, int offset) => (b[offset] << 8) | b[offset + 1];

    private static int BigEndian32(byte[] b, int offset) =>
        (b[offset] << 24) | (b[offset + 1] << 16) | (b[offset + 2] << 8) | b[offset + 3];
}
