namespace MemLab.Core;

/// <summary>Статус прав на изображение. Никогда не меняется автоматически на «разрешено».</summary>
public enum RightsStatus
{
    Unknown = 0,
    UserOwned = 1,
    Licensed = 2,
    Restricted = 3,
}

public enum ImageSourceKind
{
    LocalFile = 0,
    PinterestOfficialApi = 1,
    ManualLink = 2,
}

public enum MemeFormat
{
    Vertical916 = 0,
    Portrait45 = 1,
    Square11 = 2,
}

public enum FeedbackKind
{
    Funny = 0,
    NotFunny = 1,
    TooTemplate = 2,
}

public enum RefineAction
{
    Shorter = 0,
    LessTemplate = 1,
    MoreAbsurd = 2,
    MoreLife = 3,
    DifferentAngle = 4,
}

public static class RefineActionExtensions
{
    public static string RussianLabel(this RefineAction action) => action switch
    {
        RefineAction.Shorter => "короче",
        RefineAction.LessTemplate => "менее шаблонно",
        RefineAction.MoreAbsurd => "более абсурдно",
        RefineAction.MoreLife => "более жизненно",
        RefineAction.DifferentAngle => "другой угол",
        _ => action.ToString(),
    };

    public static string Instruction(this RefineAction action) => action switch
    {
        RefineAction.Shorter =>
            "Сделай каждую подпись заметно короче: убери лишние слова, оставь только самую сильную фразу. Одна короткая строка лучше двух длинных.",
        RefineAction.LessTemplate =>
            "Убери шаблонные заходы (включая повторяющиеся «Когда …» и POV): начни с конкретной детали именно этого изображения, используй неожиданную формулировку.",
        RefineAction.MoreAbsurd =>
            "Усиль абсурд: доведи ситуацию до смешного преувеличения, но оставь связь с тем, что реально видно на картинке.",
        RefineAction.MoreLife =>
            "Сделай подписи более жизненными и узнаваемыми: повседневная ситуация, разговорный русский, минимум выдумки.",
        RefineAction.DifferentAngle =>
            "Полностью смени комедийный угол: не повторяй исходную мысль, попробуй другой формат (контраст, внутренний монолог, диалог, ожидание против реальности).",
        _ => string.Empty,
    };
}

/// <summary>Источник изображения и статус прав. Источник никогда не скрывается от пользователя.</summary>
public sealed class ImageSourceInfo : ObservableObject
{
    private ImageSourceKind _kind;
    private string? _localPath;
    private string? _originalFileName;
    private string? _sourceUrl;
    private string? _pinId;
    private RightsStatus _rights = RightsStatus.Unknown;
    private int _width;
    private int _height;
    private long _fileSizeBytes;

    public ImageSourceKind Kind { get => _kind; set { if (SetField(ref _kind, value)) OnPropertyChanged(nameof(KindLabelRu)); } }
    /// <summary>Путь к рабочей копии файла внутри папки приложения.</summary>
    public string? LocalPath { get => _localPath; set => SetField(ref _localPath, value); }
    public string? OriginalFileName { get => _originalFileName; set => SetField(ref _originalFileName, value); }
    /// <summary>Ссылка на Pinterest-пин (источник), если задана. Сама по себе картинку не импортирует.</summary>
    public string? SourceUrl { get => _sourceUrl; set => SetField(ref _sourceUrl, value); }
    public string? PinId { get => _pinId; set => SetField(ref _pinId, value); }
    public RightsStatus Rights { get => _rights; set => SetField(ref _rights, value); }
    public int Width { get => _width; set => SetField(ref _width, value); }
    public int Height { get => _height; set => SetField(ref _height, value); }
    public long FileSizeBytes { get => _fileSizeBytes; set => SetField(ref _fileSizeBytes, value); }

    public string RightsLabelRu => Rights switch
    {
        RightsStatus.UserOwned => "Моё изображение",
        RightsStatus.Licensed => "Лицензия / разрешение есть",
        RightsStatus.Restricted => "Ограничено (нельзя публиковать)",
        _ => "Права неизвестны",
    };

    public string KindLabelRu => Kind switch
    {
        ImageSourceKind.PinterestOfficialApi => "Официальный Pinterest API",
        ImageSourceKind.ManualLink => "Ссылка указана вручную",
        _ => "Файл с компьютера",
    };
}

/// <summary>
/// Описание того, что реально видно на изображении (Visual Analyst).
/// Никаких догадок о личностях, здоровье и обстоятельствах людей.
/// </summary>
public sealed class VisualAnalysis : ObservableObject
{
    private string _summary = string.Empty;
    private string _composition = string.Empty;
    private string _embeddedText = string.Empty;
    private string _memePotential = string.Empty;

    public string Summary { get => _summary; set => SetField(ref _summary, value); }
    public List<string> Objects { get; set; } = new();
    public List<string> Expressions { get; set; } = new();
    public List<string> Actions { get; set; } = new();
    public string Composition { get => _composition; set => SetField(ref _composition, value); }
    public string EmbeddedText { get => _embeddedText; set => SetField(ref _embeddedText, value); }
    public string MemePotential { get => _memePotential; set => SetField(ref _memePotential, value); }
    public List<string> Warnings { get; set; } = new();
}

/// <summary>
/// Редакторские оценки по шкале из задания (сумма 100). Это ориентир редакции,
/// а не «вероятность вирусности».
/// </summary>
public sealed class CaptionScores : ObservableObject
{
    public const int MaxRelevance = 25;
    public const int MaxClarity = 20;
    public const int MaxPunch = 20;
    public const int MaxSpecificity = 15;
    public const int MaxFreshness = 15;
    public const int MaxBrevity = 5;

    private int _relevance;
    private int _clarity;
    private int _punch;
    private int _specificity;
    private int _freshness;
    private int _brevity;

    public int Relevance { get => _relevance; set { if (SetField(ref _relevance, value)) OnPropertyChanged(nameof(Total)); } }
    public int Clarity { get => _clarity; set { if (SetField(ref _clarity, value)) OnPropertyChanged(nameof(Total)); } }
    public int Punch { get => _punch; set { if (SetField(ref _punch, value)) OnPropertyChanged(nameof(Total)); } }
    public int Specificity { get => _specificity; set { if (SetField(ref _specificity, value)) OnPropertyChanged(nameof(Total)); } }
    public int Freshness { get => _freshness; set { if (SetField(ref _freshness, value)) OnPropertyChanged(nameof(Total)); } }
    public int Brevity { get => _brevity; set { if (SetField(ref _brevity, value)) OnPropertyChanged(nameof(Total)); } }

    public int Total =>
        Clamp(Relevance, MaxRelevance) + Clamp(Clarity, MaxClarity) + Clamp(Punch, MaxPunch) +
        Clamp(Specificity, MaxSpecificity) + Clamp(Freshness, MaxFreshness) + Clamp(Brevity, MaxBrevity);

    public string BreakdownText =>
        $"связь {Clamp(Relevance, MaxRelevance)}/{MaxRelevance} · понятно {Clamp(Clarity, MaxClarity)}/{MaxClarity} · финал {Clamp(Punch, MaxPunch)}/{MaxPunch} · конкретно {Clamp(Specificity, MaxSpecificity)}/{MaxSpecificity} · свежо {Clamp(Freshness, MaxFreshness)}/{MaxFreshness} · кратко {Clamp(Brevity, MaxBrevity)}/{MaxBrevity}";

    public static int Clamp(int value, int max) => Math.Clamp(value, 0, max);

    public void ClampAll()
    {
        Relevance = Clamp(Relevance, MaxRelevance);
        Clarity = Clamp(Clarity, MaxClarity);
        Punch = Clamp(Punch, MaxPunch);
        Specificity = Clamp(Specificity, MaxSpecificity);
        Freshness = Clamp(Freshness, MaxFreshness);
        Brevity = Clamp(Brevity, MaxBrevity);
    }
}

/// <summary>Один вариант подписи: текст, формат, стиль и оценки редактора.</summary>
public sealed class CaptionVariant : ObservableObject
{
    private string _topText = string.Empty;
    private string _bottomText = string.Empty;
    private string _comedyFormat = string.Empty;
    private string _style = string.Empty;
    private string _judgeNote = string.Empty;
    private string _placementNote = string.Empty;

    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string TopText { get => _topText; set { if (SetField(ref _topText, value)) OnPropertyChanged(nameof(FullText)); } }
    public string BottomText { get => _bottomText; set { if (SetField(ref _bottomText, value)) OnPropertyChanged(nameof(FullText)); } }
    public string FullText => string.Join(" ", new[] { TopText, BottomText }.Where(t => !string.IsNullOrWhiteSpace(t))).Trim();
    public string ComedyFormat { get => _comedyFormat; set => SetField(ref _comedyFormat, value); }
    public string Style { get => _style; set => SetField(ref _style, value); }
    public CaptionScores Scores { get; set; } = new();
    public string JudgeNote { get => _judgeNote; set => SetField(ref _judgeNote, value); }
    /// <summary>Совет TikTok Editor по месту текста (без выдуманных трендов и звуков).</summary>
    public string PlacementNote { get => _placementNote; set => SetField(ref _placementNote, value); }
    /// <summary>True для демонстрационных данных mock-провайдера. Никогда не выдаётся за настоящий AI.</summary>
    public bool IsDemo { get; set; }
}

/// <summary>Результат работы AI-пайплайна после локального отбора Comedy Judge.</summary>
public sealed class AiMemeResult
{
    public VisualAnalysis Analysis { get; set; } = new();
    /// <summary>Черновики, прошедшие локальные фильтры судьи (не исходный сырой вывод модели).</summary>
    public List<CaptionVariant> Candidates { get; set; } = new();
    /// <summary>Пять лучших различающихся вариантов для показа пользователю.</summary>
    public List<CaptionVariant> Top5 { get; set; } = new();
    /// <summary>True, если все варианты слабые и редактор честно говорит об этом.</summary>
    public bool WeakResult { get; set; }
    public string? WeakReason { get; set; }
    public List<string> Warnings { get; set; } = new();
    public bool IsDemo { get; set; }
}

/// <summary>Настройки пользователя для генерации.</summary>
public sealed class MemePreferences : ObservableObject
{
    private string _topic = "Работа";
    private string _audience = string.Empty;
    private string _humorStyle = "Жизненно";
    private int _boldnessLevel = 1; // 0 мягко, 1 обычно, 2 дерзко, 3 очень дерзко
    private string _desiredLength = "Короткая";
    private string _avoidTopics = string.Empty;
    private string _avoidWords = string.Empty;

    public string Topic { get => _topic; set => SetField(ref _topic, value); }
    public string Audience { get => _audience; set => SetField(ref _audience, value); }
    public string HumorStyle { get => _humorStyle; set => SetField(ref _humorStyle, value); }
    public int BoldnessLevel { get => _boldnessLevel; set => SetField(ref _boldnessLevel, Math.Clamp(value, 0, 3)); }
    public string BoldnessLabelRu => BoldnessLevel switch
    {
        0 => "Мягко",
        2 => "Дерзко",
        3 => "Очень дерзко",
        _ => "Обычно",
    };
    public string DesiredLength { get => _desiredLength; set => SetField(ref _desiredLength, value); }
    /// <summary>Темы через запятую — фильтр на стороне приложения и в промпте.</summary>
    public string AvoidTopics { get => _avoidTopics; set => SetField(ref _avoidTopics, value); }
    /// <summary>Слова через запятую — варианты с ними отбрасываются локально.</summary>
    public string AvoidWords { get => _avoidWords; set => SetField(ref _avoidWords, value); }

    public List<string> AvoidTopicList => SplitCsv(AvoidTopics);
    public List<string> AvoidWordList => SplitCsv(AvoidWords);

    public static List<string> SplitCsv(string? csv)
    {
        if (string.IsNullOrWhiteSpace(csv)) return new List<string>();
        return csv.Split(new[] { ',', ';', '\n' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                  .Select(s => s.Trim())
                  .Where(s => s.Length > 0)
                  .ToList();
    }
}

/// <summary>Проект мема: изображение, тексты, оформление и теги для статистики.</summary>
public sealed class MemeProject : ObservableObject
{
    private string _title = string.Empty;
    private string _topText = string.Empty;
    private string _bottomText = string.Empty;
    private string _styleTag = string.Empty;
    private string _topicTag = string.Empty;
    private MemeFormat _format = MemeFormat.Vertical916;
    private bool _isFavorite;
    private double _cropScale = 1.0;
    private double _cropOffsetX;
    private double _cropOffsetY;
    private double _fontScale = 1.0;
    private string _textColorHex = "#FFFFFF";
    private bool _outlineEnabled = true;
    private double _outlineWidth = 1.0;
    private string _textAlignment = "Center";
    private string? _analysisJson;

    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public ImageSourceInfo Source { get; set; } = new();

    public string Title { get => _title; set => SetField(ref _title, value); }
    public string TopText { get => _topText; set => SetField(ref _topText, value); }
    public string BottomText { get => _bottomText; set => SetField(ref _bottomText, value); }
    /// <summary>Полный текст для кнопки «копировать подпись».</summary>
    public string CaptionFullText => string.Join(" ", new[] { TopText, BottomText }.Where(t => !string.IsNullOrWhiteSpace(t))).Trim();
    public string StyleTag { get => _styleTag; set => SetField(ref _styleTag, value); }
    public string TopicTag { get => _topicTag; set => SetField(ref _topicTag, value); }
    public MemeFormat Format { get => _format; set => SetField(ref _format, value); }
    public bool IsFavorite { get => _isFavorite; set => SetField(ref _isFavorite, value); }

    /// <summary>Масштаб обрезки: 1 = «покрыть кадр», больше = крупнее план. Минимум 1.</summary>
    public double CropScale { get => _cropScale; set => SetField(ref _cropScale, Math.Max(1.0, value)); }
    /// <summary>Смещение окна обрезки, -1..1.</summary>
    public double CropOffsetX { get => _cropOffsetX; set => SetField(ref _cropOffsetX, Math.Clamp(value, -1, 1)); }
    public double CropOffsetY { get => _cropOffsetY; set => SetField(ref _cropOffsetY, Math.Clamp(value, -1, 1)); }
    public double FontScale { get => _fontScale; set => SetField(ref _fontScale, Math.Clamp(value, 0.5, 2.0)); }
    public string TextColorHex { get => _textColorHex; set => SetField(ref _textColorHex, value); }
    public bool OutlineEnabled { get => _outlineEnabled; set => SetField(ref _outlineEnabled, value); }
    public double OutlineWidth { get => _outlineWidth; set => SetField(ref _outlineWidth, Math.Clamp(value, 0, 3)); }
    public string TextAlignment { get => _textAlignment; set => SetField(ref _textAlignment, value); }
    /// <summary>Сериализованный VisualAnalysis (JSON), чтобы история восстанавливала анализ.</summary>
    public string? AnalysisJson { get => _analysisJson; set => SetField(ref _analysisJson, value); }

    public void Touch() => UpdatedAt = DateTimeOffset.UtcNow;
}

/// <summary>Ручная статистика публикации (только то, что ввёл пользователь).</summary>
public sealed class PublishStats
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string ProjectId { get; set; } = string.Empty;
    public long Views { get; set; }
    public long Likes { get; set; }
    public long Comments { get; set; }
    public long Saves { get; set; }
    public long Shares { get; set; }
    public string Note { get; set; } = string.Empty;
    public DateTimeOffset RecordedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class CaptionFeedbackRecord
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string ProjectId { get; set; } = string.Empty;
    public string CaptionText { get; set; } = string.Empty;
    public FeedbackKind Kind { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public static class FeedbackKindExtensions
{
    public static string RussianLabel(this FeedbackKind kind) => kind switch
    {
        FeedbackKind.Funny => "смешно",
        FeedbackKind.NotFunny => "не смешно",
        FeedbackKind.TooTemplate => "слишком шаблонно",
        _ => kind.ToString(),
    };
}

/// <summary>Сводка по сохранённой статистике: стиль / тема / формат.</summary>
public sealed class StatsSummaryRow
{
    public string Style { get; set; } = string.Empty;
    public string Topic { get; set; } = string.Empty;
    public string FormatLabel { get; set; } = string.Empty;
    public long ProjectsCount { get; set; }
    public double AvgViews { get; set; }
    public double AvgLikes { get; set; }
    public double AvgComments { get; set; }
    public double AvgSaves { get; set; }
    public double AvgShares { get; set; }
}
