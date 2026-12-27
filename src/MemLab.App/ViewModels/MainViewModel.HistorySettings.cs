using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using System.Windows.Input;
using MemLab.Core;

namespace MemLab.App.ViewModels;

/// <summary>Разделы «Мои мемы» и «Настройки».</summary>
public partial class MainViewModel
{
    // --- История ---
    private MemeProject? _selectedHistoryProject;
    private long _statsViews;
    private long _statsLikes;
    private long _statsComments;
    private long _statsSaves;
    private long _statsShares;
    private string _statsNote = string.Empty;
    private string _historyStatusText = string.Empty;

    public ObservableCollection<MemeProject> HistoryProjects { get; } = new();
    public ObservableCollection<StatsSummaryRow> SummaryRows { get; } = new();

    public ICommand RefreshHistoryCommand { get; private set; } = null!;
    public ICommand OpenHistoryCommand { get; private set; } = null!;
    public ICommand DeleteHistoryCommand { get; private set; } = null!;
    public ICommand ToggleFavoriteCommand { get; private set; } = null!;
    public ICommand SaveStatsCommand { get; private set; } = null!;

    public MemeProject? SelectedHistoryProject
    {
        get => _selectedHistoryProject;
        set
        {
            if (SetField(ref _selectedHistoryProject, value))
            {
                LoadStatsIntoForm(value);
                OnPropertyChanged(nameof(HasSelectedHistoryProject));
            }
        }
    }

    public bool HasSelectedHistoryProject => _selectedHistoryProject is not null;

    public long StatsViews { get => _statsViews; set => SetField(ref _statsViews, Math.Max(0, value)); }
    public long StatsLikes { get => _statsLikes; set => SetField(ref _statsLikes, Math.Max(0, value)); }
    public long StatsComments { get => _statsComments; set => SetField(ref _statsComments, Math.Max(0, value)); }
    public long StatsSaves { get => _statsSaves; set => SetField(ref _statsSaves, Math.Max(0, value)); }
    public long StatsShares { get => _statsShares; set => SetField(ref _statsShares, Math.Max(0, value)); }
    public string StatsNote { get => _statsNote; set => SetField(ref _statsNote, value); }
    public string HistoryStatusText { get => _historyStatusText; private set => SetField(ref _historyStatusText, value); }

    // --- Настройки / секреты (ввод; сохранённые значения только через DPAPI) ---
    private string _aiApiKeyInput = string.Empty;
    private string _pinterestTokenInput = string.Empty;
    private string _settingsStatusText = string.Empty;
    private bool _clearAiKey;
    private bool _clearPinterestToken;
    private bool _hasSavedAiKey;
    private bool _hasSavedPinterestToken;

    public ICommand SaveSettingsCommand { get; private set; } = null!;
    public ICommand ValidateSettingsCommand { get; private set; } = null!;
    public ICommand ClearAiKeyCommand { get; private set; } = null!;
    public ICommand ClearPinterestTokenCommand { get; private set; } = null!;

    /// <summary>Ввод нового ключа из PasswordBox. Пустая строка означает «не менять сохранённый ключ».</summary>
    public string AiApiKeyInput
    {
        get => _aiApiKeyInput;
        set { if (SetField(ref _aiApiKeyInput, value)) ClearAiKey = false; }
    }

    public string PinterestTokenInput
    {
        get => _pinterestTokenInput;
        set { if (SetField(ref _pinterestTokenInput, value)) ClearPinterestToken = false; }
    }

    public bool ClearAiKey { get => _clearAiKey; set => SetField(ref _clearAiKey, value); }
    public bool ClearPinterestToken { get => _clearPinterestToken; set => SetField(ref _clearPinterestToken, value); }
    public bool HasSavedAiKey { get => _hasSavedAiKey; private set => SetField(ref _hasSavedAiKey, value); }
    public bool HasSavedPinterestToken { get => _hasSavedPinterestToken; private set => SetField(ref _hasSavedPinterestToken, value); }
    public bool HasNoSavedAiKey => !_hasSavedAiKey;
    public string SettingsStatusText { get => _settingsStatusText; private set => SetField(ref _settingsStatusText, value); }

    public IReadOnlyList<string> HumorStyles { get; } = new[] { "Жизненно", "Сухо", "Самоиронично", "Абсурдно", "Саркастично" };
    public IReadOnlyList<string> LengthOptions { get; } = new[] { "Очень короткая", "Короткая", "Средняя" };
    public IReadOnlyList<string> TopicSuggestions { get; } =
        new[] { "Работа", "Учёба", "Отношения", "Игры", "Еда", "Блогинг", "Семья", "Путешествия", "Спорт", "Технологии" };

    private void InitHistorySettings()
    {
        RefreshHistoryCommand = new RelayCommand(_ => RefreshHistory());
        OpenHistoryCommand = new RelayCommand(p => OpenHistoryProject(p as MemeProject));
        DeleteHistoryCommand = new RelayCommand(p => DeleteHistoryProject(p as MemeProject));
        ToggleFavoriteCommand = new RelayCommand(p => ToggleFavorite(p as MemeProject));
        SaveStatsCommand = new RelayCommand(_ => SaveStatsFromForm());
        SaveSettingsCommand = new RelayCommand(_ => SaveSettingsFromUi());
        ValidateSettingsCommand = new RelayCommand(_ => ValidateSettings());
        ClearAiKeyCommand = new RelayCommand(_ => { AiApiKeyInput = string.Empty; ClearAiKey = true; });
        ClearPinterestTokenCommand = new RelayCommand(_ => { PinterestTokenInput = string.Empty; ClearPinterestToken = true; });
        RefreshSecretStatuses();
        RefreshHistory();
    }

    protected void RefreshSecretStatuses()
    {
        HasSavedAiKey = Secrets.HasAiKey;
        HasSavedPinterestToken = Secrets.HasPinterestToken;
        OnPropertyChanged(nameof(IsDemoMode));
    }

    protected void RefreshHistory()
    {
        try
        {
            var projects = Repository.GetProjects();
            HistoryProjects.Clear();
            foreach (var p in projects) HistoryProjects.Add(p);

            SummaryRows.Clear();
            foreach (var row in Repository.GetSummary()) SummaryRows.Add(row);

            HistoryStatusText = projects.Count == 0
                ? "История пуста. Загрузите изображение, примените вариант или экспортируйте мем — проект появится здесь."
                : $"Проектов в локальной истории: {projects.Count}. Сводка ниже строится только по вручную введённой вами статистике.";
        }
        catch (Exception ex)
        {
            HistoryStatusText = "Не удалось прочитать локальную историю: " + ex.Message;
        }
    }

    private void LoadStatsIntoForm(MemeProject? project)
    {
        StatsViews = StatsLikes = StatsComments = StatsSaves = StatsShares = 0;
        StatsNote = string.Empty;
        if (project is null) return;
        var latest = Repository.GetLatestStats(project.Id);
        if (latest is null) return;
        StatsViews = latest.Views;
        StatsLikes = latest.Likes;
        StatsComments = latest.Comments;
        StatsSaves = latest.Saves;
        StatsShares = latest.Shares;
        StatsNote = latest.Note;
    }

    private void OpenHistoryProject(MemeProject? project)
    {
        if (project is null) return;

        // Сначала восстанавливаем картинку; если файла нет — честно сообщаем, но проект не теряем.
        byte[]? bytes = null;
        string? localPath = project.Source.LocalPath;
        if (!string.IsNullOrWhiteSpace(localPath) && File.Exists(localPath))
        {
            bytes = File.ReadAllBytes(localPath);
        }

        CurrentProject = project;
        if (bytes is not null)
        {
            _currentImageBytes = bytes;
            _currentBitmap = LoadBitmap(bytes);
            _currentMediaType = localPath is not null && localPath.EndsWith(".png", StringComparison.OrdinalIgnoreCase)
                ? "image/png" : "image/jpeg";
            _hasImage = true;
            ImageInfoText =
                $"{project.Source.OriginalFileName ?? project.Title} — {project.Source.Width}×{project.Source.Height}.\n" +
                $"Источник: {project.Source.KindLabelRu}. Права: {project.Source.RightsLabelRu}.";
        }
        else
        {
            _currentImageBytes = null;
            _currentBitmap = null;
            _hasImage = false;
            ImageInfoText = "Файл изображения для этого проекта не найден на диске. " +
                            "Загрузите картинку заново на вкладке «Новый мем» (проект при этом сменится новым).";
        }

        OnPropertyChanged(nameof(HasImage));
        OnPropertyChanged(nameof(CurrentBitmap));
        OnPropertyChanged(nameof(RightsComboIndex));
        OnPropertyChanged(nameof(ShowRightsWarning));
        OnPropertyChanged(nameof(ImageInfoText));
        RestoreAnalysisFromProject();
        ReRenderPreview();
        GoTo(AppPage.Editor);

        SetStatus(bytes is not null
            ? "Проект открыт из истории в редакторе."
            : "Проект открыт, но файл изображения отсутствует: экспорт и анализ недоступны до повторной загрузки.");
    }

    private void DeleteHistoryProject(MemeProject? project)
    {
        if (project is null) return;
        var answer = MessageBox.Show(
            $"Удалить проект «{project.Title}» из локальной истории вместе с обратной связью и статистикой?\n" +
            "Файл изображения в папке приложения также будет удалён.",
            "Удаление проекта", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (answer != MessageBoxResult.Yes) return;

        Repository.DeleteProject(project.Id);

        // Чистим рабочую копию файла только внутри папки приложения.
        try
        {
            string? localPath = project.Source.LocalPath;
            if (!string.IsNullOrWhiteSpace(localPath))
            {
                string? dir = Path.GetDirectoryName(Path.GetFullPath(localPath));
                string imagesFull = Path.GetFullPath(ImagesDir);
                if (dir is not null && dir.StartsWith(imagesFull, StringComparison.OrdinalIgnoreCase) && Directory.Exists(dir))
                    Directory.Delete(dir, recursive: true);
            }
        }
        catch (IOException)
        {
            // Оставили файл-сироту — это не критично, история уже чиста.
        }

        if (ReferenceEquals(_currentProject, project) || _currentProject?.Id == project.Id)
        {
            CurrentProject = null;
            _currentImageBytes = null;
            _currentBitmap = null;
            _hasImage = false;
            OnPropertyChanged(nameof(HasImage));
            PreviewBitmap = null;
            ResetAnalysisState();
        }

        RefreshHistory();
        SetStatus("Проект удалён из локальной истории.");
    }

    private void ToggleFavorite(MemeProject? project)
    {
        if (project is null) return;
        project.IsFavorite = !project.IsFavorite;
        Repository.UpsertProject(project);
        RefreshHistory();
        SetStatus(project.IsFavorite ? "Добавлено в избранное." : "Убрано из избранного.");
    }

    private void SaveStatsFromForm()
    {
        var project = SelectedHistoryProject;
        if (project is null)
        {
            SetError("Сначала выберите проект в истории — статистика пишется к конкретному мему.");
            return;
        }

        Repository.SaveStats(new PublishStats
        {
            ProjectId = project.Id,
            Views = StatsViews,
            Likes = StatsLikes,
            Comments = StatsComments,
            Saves = StatsSaves,
            Shares = StatsShares,
            Note = StatsNote ?? string.Empty,
            RecordedAt = DateTimeOffset.UtcNow,
        });
        RefreshHistory();
        SetStatus("Статистика сохранена. Это только ваши ручные записи — приложение не подключается к TikTok и не выдумывает цифры.");
    }

    private void SaveSettingsFromUi()
    {
        try
        {
            // Секреты: пустой ввод = не менять; явная очистка = стереть.
            if (ClearAiKey) Secrets.AiApiKey = string.Empty;
            else if (!string.IsNullOrWhiteSpace(AiApiKeyInput)) Secrets.AiApiKey = AiApiKeyInput.Trim();

            if (ClearPinterestToken) Secrets.PinterestAccessToken = string.Empty;
            else if (!string.IsNullOrWhiteSpace(PinterestTokenInput)) Secrets.PinterestAccessToken = PinterestTokenInput.Trim();

            Store.SaveSettings(SettingsInternal);
            Store.SaveSecrets(Secrets, Protector);

            AiApiKeyInput = string.Empty;
            PinterestTokenInput = string.Empty;
            ClearAiKey = false;
            ClearPinterestToken = false;
            RefreshSecretStatuses();
            RefreshPinterestState();
            OnPropertyChanged(nameof(IsDemoMode));
            SettingsStatusText = "Настройки сохранены. Секреты записаны только в зашифрованном виде (Windows DPAPI) и не попали в settings.json, код или логи.";
            SetStatus("Настройки сохранены.");
        }
        catch (Exception ex)
        {
            SettingsStatusText = "Не удалось сохранить настройки: " + ex.Message;
            SetError(SettingsStatusText);
        }
    }

    private void ValidateSettings()
    {
        var lines = new List<string> { "Локальная проверка полей (сеть не проверялась):" };

        if (Uri.TryCreate(SettingsInternal.AiEndpoint, UriKind.Absolute, out var endpoint))
        {
            lines.Add($"• Endpoint AI: адрес корректный ({endpoint.Scheme}://{endpoint.Host}).");
            if (endpoint.Scheme == "http" && endpoint.Host is not ("localhost" or "127.0.0.1"))
                lines.Add("• Внимание: endpoint по HTTP вне localhost отправит ключ и изображение без шифрования. Используйте HTTPS.");
        }
        else
        {
            lines.Add("• Endpoint AI: адрес некорректный — укажите полный URL chat/completions.");
        }

        lines.Add(string.IsNullOrWhiteSpace(SettingsInternal.AiModel)
            ? "• Модель: не задана. Нужна модель, которая поддерживает изображения и тот формат, что ждёт ваш endpoint."
            : $"• Модель: «{SettingsInternal.AiModel.Trim()}».");

        lines.Add(EffectiveAiKey.Length > 0 || HasSavedAiKey
            ? "• Ключ AI: задан (показывается только если сохранён)."
            : "• Ключ AI: не задан — анализ недоступен, ручной режим работает.");

        if (SettingsInternal.DemoMode)
            lines.Add("• Включён демонстрационный mock: результаты будут помечены «ДЕМО» и не являются настоящим анализом.");

        lines.Add(SettingsInternal.PinterestEnabled
            ? (EffectivePinterestToken.Length > 0 || HasSavedPinterestToken
                ? "• Pinterest: включён, токен задан. Поиск зависит от beta-доступа приложения у Pinterest (403 означает «нет доступа», а не поломку)."
                : "• Pinterest: включён, но токен пуст — поиск покажет экран «не настроен».")
            : "• Pinterest: выключен. Это нормально: локальная загрузка работает всегда.");

        SettingsStatusText = string.Join("\n", lines);
        SetStatus("Проверка полей выполнена локально, без сетевых запросов.");
    }
}
