using System.Collections.ObjectModel;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using MemLab.Core;

namespace MemLab.App.ViewModels;

/// <summary>Раздел «Анализ и подписи»: AI-конфигурация, анализ, варианты, доработка и обратная связь.</summary>
public partial class MainViewModel
{
    private VisualAnalysis? _analysis;
    private string _analysisText = string.Empty;
    private string _weakWarningText = string.Empty;
    private string _draftStatsText = string.Empty;
    private string _lastFeedbackText = string.Empty;
    private CaptionVariant? _selectedCandidate;

    public ObservableCollection<CaptionVariant> Candidates { get; } = new();

    public ICommand AnalyzeCommand { get; private set; } = null!;
    public ICommand ApplyCandidateCommand { get; private set; } = null!;
    public ICommand RefineShorterCommand { get; private set; } = null!;
    public ICommand RefineLessTemplateCommand { get; private set; } = null!;
    public ICommand RefineMoreAbsurdCommand { get; private set; } = null!;
    public ICommand RefineMoreLifeCommand { get; private set; } = null!;
    public ICommand RefineDifferentAngleCommand { get; private set; } = null!;
    public ICommand FeedbackFunnyCommand { get; private set; } = null!;
    public ICommand FeedbackNotFunnyCommand { get; private set; } = null!;
    public ICommand FeedbackTemplateCommand { get; private set; } = null!;
    public ICommand CopyCaptionCommand { get; private set; } = null!;

    private void InitAi()
    {
        AnalyzeCommand = new AsyncRelayCommand(_ => AnalyzeAsync(), ex => SetError(ex.Message));
        ApplyCandidateCommand = new RelayCommand(p => ApplyCandidate(p as CaptionVariant));
        RefineShorterCommand = new AsyncRelayCommand(p => RefineAsync(p as CaptionVariant, RefineAction.Shorter), ex => SetError(ex.Message));
        RefineLessTemplateCommand = new AsyncRelayCommand(p => RefineAsync(p as CaptionVariant, RefineAction.LessTemplate), ex => SetError(ex.Message));
        RefineMoreAbsurdCommand = new AsyncRelayCommand(p => RefineAsync(p as CaptionVariant, RefineAction.MoreAbsurd), ex => SetError(ex.Message));
        RefineMoreLifeCommand = new AsyncRelayCommand(p => RefineAsync(p as CaptionVariant, RefineAction.MoreLife), ex => SetError(ex.Message));
        RefineDifferentAngleCommand = new AsyncRelayCommand(p => RefineAsync(p as CaptionVariant, RefineAction.DifferentAngle), ex => SetError(ex.Message));
        FeedbackFunnyCommand = new RelayCommand(p => RecordFeedback(p as CaptionVariant, FeedbackKind.Funny));
        FeedbackNotFunnyCommand = new RelayCommand(p => RecordFeedback(p as CaptionVariant, FeedbackKind.NotFunny));
        FeedbackTemplateCommand = new RelayCommand(p => RecordFeedback(p as CaptionVariant, FeedbackKind.TooTemplate));
        CopyCaptionCommand = new RelayCommand(p => CopyCaption(p as CaptionVariant));
    }

    public VisualAnalysis? Analysis { get => _analysis; private set => SetField(ref _analysis, value); }
    public string AnalysisText { get => _analysisText; private set => SetField(ref _analysisText, value); }
    public string WeakWarningText { get => _weakWarningText; private set => SetField(ref _weakWarningText, value); }
    public string DraftStatsText { get => _draftStatsText; private set => SetField(ref _draftStatsText, value); }
    public string LastFeedbackText { get => _lastFeedbackText; private set => SetField(ref _lastFeedbackText, value); }

    public CaptionVariant? SelectedCandidate
    {
        get => _selectedCandidate;
        set => SetField(ref _selectedCandidate, value);
    }

    protected void ResetAnalysisState()
    {
        Analysis = null;
        AnalysisText = string.Empty;
        WeakWarningText = string.Empty;
        DraftStatsText = string.Empty;
        LastFeedbackText = string.Empty;
        Candidates.Clear();
        SelectedCandidate = null;
    }

    protected void SetAnalysisFromResult(AiMemeResult result, int rawDraftsCount)
    {
        Analysis = result.Analysis;
        AnalysisText = FormatAnalysis(result.Analysis, result.IsDemo);

        Candidates.Clear();
        foreach (var c in result.Top5) Candidates.Add(c);
        SelectedCandidate = result.Top5.FirstOrDefault();

        WeakWarningText = result.WeakResult ? (result.WeakReason ?? "Все варианты получились слабыми — попробуйте другую картинку или другой угол.") : string.Empty;
        DraftStatsText = result.IsDemo
            ? $"ДЕМО (mock): черновиков {rawDraftsCount}, после отбора судьи показано {result.Top5.Count}. Это не настоящий анализ."
            : $"Черновиков от модели: {rawDraftsCount}; после проверки судьи осталось подходящих: {result.Candidates.Count}; показано лучших различающихся: {result.Top5.Count}. " +
              "Оценки — редакторский ориентир, а не прогноз вирусности.";

        if (CurrentProject is not null && result.Analysis is not null)
        {
            try
            {
                CurrentProject.AnalysisJson = JsonSerializer.Serialize(result.Analysis);
            }
            catch (JsonException)
            {
                CurrentProject.AnalysisJson = null;
            }
        }

        var warnings = result.Warnings.Where(w => !string.IsNullOrWhiteSpace(w)).ToList();
        if (warnings.Count > 0)
            AnalysisText += "\n\nПредупреждения:\n- " + string.Join("\n- ", warnings);
    }

    private static string FormatAnalysis(VisualAnalysis a, bool isDemo)
    {
        var sb = new StringBuilder();
        if (isDemo) sb.AppendLine("ДЕМО-РЕЖИМ: ниже демонстрационные данные mock-провайдера, а не анализ изображения.");
        sb.AppendLine("Что видно на изображении:");
        sb.AppendLine(string.IsNullOrWhiteSpace(a.Summary) ? "(модель не описала)" : a.Summary);
        if (a.Objects.Count > 0) sb.AppendLine("\nОбъекты: " + string.Join(", ", a.Objects));
        if (a.Expressions.Count > 0) sb.AppendLine("Мимика/эмоции (только если видно): " + string.Join(", ", a.Expressions));
        if (a.Actions.Count > 0) sb.AppendLine("Действия: " + string.Join(", ", a.Actions));
        if (!string.IsNullOrWhiteSpace(a.Composition)) sb.AppendLine("Композиция: " + a.Composition);
        if (!string.IsNullOrWhiteSpace(a.EmbeddedText)) sb.AppendLine("Встроенный в картинку текст: " + a.EmbeddedText);
        if (!string.IsNullOrWhiteSpace(a.MemePotential)) sb.AppendLine("\nКомедийный потенциал: " + a.MemePotential);
        if (a.Warnings.Count > 0) sb.AppendLine("\nВнимание: " + string.Join("; ", a.Warnings));
        return sb.ToString().Trim();
    }

    protected void RestoreAnalysisFromProject()
    {
        ResetAnalysisState();
        string? json = CurrentProject?.AnalysisJson;
        if (string.IsNullOrWhiteSpace(json)) return;
        try
        {
            var analysis = JsonSerializer.Deserialize<VisualAnalysis>(json);
            if (analysis is null) return;
            Analysis = analysis;
            AnalysisText = FormatAnalysis(analysis, isDemo: false);
        }
        catch (JsonException)
        {
            // Битый сохранённый анализ не должен мешать открытию проекта.
        }
    }

    private AiMemeService BuildAiService()
    {
        if (SettingsInternal.DemoMode)
            return AiMemeServiceFactory.CreateMock();

        return AiMemeServiceFactory.CreateOpenAiCompatible(
            SettingsInternal.AiEndpoint,
            SettingsInternal.AiModel,
            EffectiveAiKey,
            SettingsInternal.UseJsonResponseFormat,
            _aiHttp);
    }

    private bool ConfirmAiSend()
    {
        if (SettingsInternal.DemoMode) return true;
        if (SettingsInternal.AiConsentAcknowledged) return true;

        string host = Uri.TryCreate(SettingsInternal.AiEndpoint, UriKind.Absolute, out var uri)
            ? uri.Host : SettingsInternal.AiEndpoint;
        var answer = MessageBox.Show(
            $"Изображение и запрос будут отправлены AI-сервису: {host}.\n\n" +
            "Продолжить?\n" +
            "Отключить это предупреждение можно в «Настройки» (флажок про повторный показ).",
            "Отправка изображения в AI", MessageBoxButton.OKCancel, MessageBoxImage.Information);
        return answer == MessageBoxResult.OK;
    }

    private async Task AnalyzeAsync()
    {
        var image = CurrentImageData();
        if (image is null)
        {
            SetError("Сначала загрузите изображение на вкладке «Новый мем» — анализировать пока нечего. " +
                     "Ручной режим при этом доступен сразу в редакторе.");
            return;
        }

        if (!SettingsInternal.DemoMode)
        {
            if (string.IsNullOrWhiteSpace(SettingsInternal.AiModel) || string.IsNullOrWhiteSpace(EffectiveAiKey) ||
                string.IsNullOrWhiteSpace(SettingsInternal.AiEndpoint))
            {
                SetError("AI не настроен: откройте «Настройки» и укажите адрес сервиса, модель, поддерживающую изображения, и API-ключ. " +
                         "Или включите там демонстрационный mock-режим (его результат — демо, не настоящий анализ). " +
                         "Вручную можно продолжать уже сейчас: загрузите картинку и введите текст в редакторе.");
                return;
            }
            if (!ConfirmAiSend()) { SetStatus("Отправка в AI отменена пользователем."); return; }
        }

        var service = BuildAiService();
        IsBusy = true;
        BusyText = SettingsInternal.DemoMode ? "Mock-провайдер готовит демо-варианты…" : "AI анализирует изображение и пишет черновики…";
        try
        {
            var result = await service.AnalyzeAsync(image, Preferences);
            SetAnalysisFromResult(result, rawDraftsCount: result.Candidates.Count);
            if (SelectedCandidate is not null)
                ApplyCandidate(SelectedCandidate, save: true);
            SetStatus(result.IsDemo
                ? "Демо-режим: показаны mock-варианты. Настоящий анализ появится после настройки AI."
                : "Анализ готов. Оценки — редакторский ориентир; выберите вариант или доработайте его кнопками под карточкой.");
        }
        finally
        {
            IsBusy = false;
            BusyText = string.Empty;
        }
    }

    private async Task RefineAsync(CaptionVariant? sourceParam, RefineAction action)
    {
        var source = sourceParam ?? SelectedCandidate;
        if (source is null)
        {
            SetError("Сначала выберите вариант подписи карточкой ниже или примените её — дорабатывать нечего.");
            return;
        }
        var image = CurrentImageData();
        if (image is null)
        {
            SetError("Нет изображения для доработки. Загрузите картинку на вкладке «Новый мем».");
            return;
        }
        if (!SettingsInternal.DemoMode && !ConfirmAiSend()) return;

        var service = BuildAiService();
        IsBusy = true;
        BusyText = $"AI дорабатывает вариант: «{action.RussianLabel()}»…";
        try
        {
            var result = await service.RefineAsync(image, source, action, Preferences);
            SetAnalysisFromResult(result, result.Candidates.Count);
            if (SelectedCandidate is not null)
                ApplyCandidate(SelectedCandidate, save: true);
            SetStatus($"Готово: доработка «{action.RussianLabel()}». Предыдущий вариант остался в истории черновиков только если вы его сохранили кнопкой «Сохранить в историю».");
        }
        finally
        {
            IsBusy = false;
            BusyText = string.Empty;
        }
    }

    private void ApplyCandidate(CaptionVariant? candidate, bool save = true)
    {
        if (candidate is null || CurrentProject is null) return;
        SelectedCandidate = candidate;
        CurrentProject.TopText = candidate.TopText;
        CurrentProject.BottomText = candidate.BottomText;
        CurrentProject.StyleTag = candidate.Style;
        CurrentProject.TopicTag = Preferences.Topic;
        ReRenderPreview();
        if (save) SaveCurrentProjectSilently();
        SetStatus("Вариант применён к редактору. Текст можно свободно править вручную.");
    }

    private void RecordFeedback(CaptionVariant? candidate, FeedbackKind kind)
    {
        var caption = candidate ?? SelectedCandidate;
        if (caption is null)
        {
            SetError("Отмечать нечего: сначала получите или выберите вариант подписи.");
            return;
        }
        if (CurrentProject is null)
        {
            SetError("Нет текущего проекта для сохранения обратной связи.");
            return;
        }

        SaveCurrentProjectSilently();
        Repository.AddFeedback(new CaptionFeedbackRecord
        {
            ProjectId = CurrentProject.Id,
            CaptionText = caption.FullText,
            Kind = kind,
        });
        LastFeedbackText = $"Отмечено «{kind.RussianLabel()}»: {caption.FullText}";
        SetStatus("Обратная связь сохранена локально и пригодится для ваших предпочтений и сравнений по стилю.");
    }

    private void CopyCaption(CaptionVariant? candidate)
    {
        string text = candidate?.FullText ?? CurrentProject?.CaptionFullText ?? string.Empty;
        if (string.IsNullOrWhiteSpace(text))
        {
            SetError("Копировать нечего: текст подписи пуст.");
            return;
        }
        Clipboard.SetText(text);
        SetStatus("Подпись скопирована в буфер обмена.");
    }
}
