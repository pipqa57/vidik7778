using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using MemLab.Core;
using MemLab.Data;
using Microsoft.Win32;

namespace MemLab.App.ViewModels;

public enum AppPage
{
    NewMeme,
    Analysis,
    Editor,
    History,
    Settings,
}

/// <summary>
/// Главный ViewModel (MVVM). Разделы — отдельные представления, привязанные к этому VM;
/// общая часть здесь, AI — в MainViewModel.Ai.cs, редактор/экспорт — в .Editor.cs,
/// история и настройки — в .HistorySettings.cs.
/// </summary>
public partial class MainViewModel : ObservableObject
{
    protected readonly AppSettings SettingsInternal;
    protected readonly SettingsStore Store;
    protected readonly MemeRepository Repository;
    protected readonly ISecretProtector Protector;
    protected readonly string DataDir;
    protected readonly string ImagesDir;

    private readonly HttpClient _aiHttp = new() { Timeout = TimeSpan.FromSeconds(180) };
    private readonly HttpClient _pinterestHttp = new() { Timeout = TimeSpan.FromSeconds(60) };

    private AppPage _currentPage = AppPage.NewMeme;
    private bool _isBusy;
    private string _busyText = string.Empty;
    private string _statusMessage = string.Empty;
    private string _errorMessage = string.Empty;

    private MemeProject? _currentProject;
    private BitmapSource? _currentBitmap;
    private BitmapSource? _previewBitmap;
    private byte[]? _currentImageBytes;
    private string _currentMediaType = "image/png";
    private bool _hasImage;
    private string _imageInfoText = "Изображение не загружено.";
    private int _pendingRightsIndex;

    private string _manualLinkText = string.Empty;
    private string _pinterestSearchTerm = string.Empty;
    private string _pinterestCountry = "US";
    private string _pinterestStatusText = string.Empty;
    private bool _showPinterestNotConfigured = true;

    public MainViewModel(
        AppSettings settings,
        SecretKeys secrets,
        SettingsStore store,
        MemeRepository repository,
        ISecretProtector protector,
        string dataDir,
        string? startupError)
    {
        SettingsInternal = settings ?? throw new ArgumentNullException(nameof(settings));
        Secrets = secrets ?? new SecretKeys();
        Store = store ?? throw new ArgumentNullException(nameof(store));
        Repository = repository ?? throw new ArgumentNullException(nameof(repository));
        Protector = protector ?? throw new ArgumentNullException(nameof(protector));
        DataDir = dataDir;
        ImagesDir = Path.Combine(dataDir, "images");
        Directory.CreateDirectory(ImagesDir);

        _pinterestCountry = settings.PinterestCountry;
        RefreshPinterestState();

        if (!string.IsNullOrWhiteSpace(startupError))
            SetError(startupError);

        NavigateCommand = new RelayCommand(p =>
        {
            if (p is string name && Enum.TryParse<AppPage>(name, ignoreCase: false, out var page))
                GoTo(page);
        });

        OpenImageCommand = new AsyncRelayCommand(_ => OpenImageAsync(), ex => SetError(ex.Message));
        PinterestSearchCommand = new AsyncRelayCommand(_ => PinterestSearchAsync(), ex => SetError(ex.Message));
        UsePinterestPinCommand = new AsyncRelayCommand(p => UsePinterestPinAsync(p as PinterestPin), ex => SetError(ex.Message));
        SaveManualLinkCommand = new RelayCommand(_ => SaveManualLink());

        // Инициализация остальных разделов — в соответствующих partial-файлах.
        InitAi();
        InitEditor();
        InitHistorySettings();
    }

    /// <summary>Секреты в памяти процесса. На диск попадают только через DPAPI.</summary>
    protected SecretKeys Secrets { get; set; }

    public AppSettings Settings => SettingsInternal;
    public MemePreferences Preferences => SettingsInternal.Preferences;

    public ObservableCollection<PinterestPin> PinterestResults { get; } = new();

    public bool IsDemoMode
    {
        get => SettingsInternal.DemoMode;
        set
        {
            if (SettingsInternal.DemoMode != value)
            {
                SettingsInternal.DemoMode = value;
                OnPropertyChanged(nameof(IsDemoMode));
            }
        }
    }

    public AppPage CurrentPage { get => _currentPage; private set { if (SetField(ref _currentPage, value)) OnPropertyChanged(nameof(CurrentPageTitle)); } }

    public string CurrentPageTitle => CurrentPage switch
    {
        AppPage.Analysis => "Анализ и подписи",
        AppPage.Editor => "Редактор",
        AppPage.History => "Мои мемы",
        AppPage.Settings => "Настройки",
        _ => "Новый мем",
    };

    public string StatusMessage { get => _statusMessage; set => SetField(ref _statusMessage, value); }
    public string ErrorMessage
    {
        get => _errorMessage;
        private set { if (SetField(ref _errorMessage, value)) OnPropertyChanged(nameof(HasError)); }
    }
    public bool HasError => !string.IsNullOrWhiteSpace(_errorMessage);

    public bool IsBusy { get => _isBusy; protected set => SetField(ref _isBusy, value); }
    public string BusyText { get => _busyText; protected set => SetField(ref _busyText, value); }

    public void SetError(string message)
    {
        ErrorMessage = message ?? string.Empty;
        if (!string.IsNullOrWhiteSpace(message)) StatusMessage = string.Empty;
    }

    protected void SetStatus(string message)
    {
        ErrorMessage = string.Empty;
        StatusMessage = message;
    }

    public ICommand NavigateCommand { get; }
    public ICommand OpenImageCommand { get; }
    public ICommand PinterestSearchCommand { get; }
    public ICommand UsePinterestPinCommand { get; }
    public ICommand SaveManualLinkCommand { get; }

    private void GoTo(AppPage page)
    {
        CurrentPage = page;
        if (page == AppPage.History) RefreshHistory();
        if (page == AppPage.Settings) RefreshSecretStatuses();
        if (page == AppPage.NewMeme) RefreshPinterestState();
        if (page == AppPage.Editor) ReRenderPreview();
    }

    // ---------- Текущий проект и изображение ----------

    public MemeProject? CurrentProject
    {
        get => _currentProject;
        private set
        {
            if (_currentProject is not null)
                _currentProject.PropertyChanged -= OnCurrentProjectChanged;
            _currentProject = value;
            if (_currentProject is not null)
                _currentProject.PropertyChanged += OnCurrentProjectChanged;
            OnPropertyChanged(nameof(CurrentProject));
            OnPropertyChanged(nameof(HasProject));
            OnPropertyChanged(nameof(RightsComboIndex));
            OnPropertyChanged(nameof(ShowRightsWarning));
            OnPropertyChanged(nameof(SelectedFormatLabel));
            RaiseFormatChecks();
        }
    }

    public bool HasProject => _currentProject is not null;
    public bool HasImage => _hasImage;
    public BitmapSource? CurrentBitmap => _currentBitmap;
    public string ImageInfoText { get => _imageInfoText; private set => SetField(ref _imageInfoText, value); }

    /// <summary>Статус прав для комбобокса: 0=Неизвестно, 1=Моё, 2=Лицензия, 3=Ограничено.</summary>
    public int RightsComboIndex
    {
        get => _currentProject is not null ? (int)_currentProject.Source.Rights : _pendingRightsIndex;
        set
        {
            var rights = (RightsStatus)Math.Clamp(value, 0, 3);
            _pendingRightsIndex = (int)rights;
            if (_currentProject is not null)
                _currentProject.Source.Rights = rights;
            OnPropertyChanged(nameof(RightsComboIndex));
            OnPropertyChanged(nameof(ShowRightsWarning));
            if (_currentProject is not null)
            {
                SetStatus("Статус прав сохранён в проекте как «" + _currentProject.Source.RightsLabelRu + "». " +
                          "Для неизвестного статуса перед экспортом понадобится подтверждение.");
            }
        }
    }

    public bool ShowRightsWarning =>
        _currentProject is not null && _currentProject.Source.Rights == RightsStatus.Unknown;

    // Список подписей для комбобокса прав задаётся в XAML фиксированными строками в том же порядке.

    public string ManualLinkText
    {
        get => _manualLinkText;
        set => SetField(ref _manualLinkText, value);
    }

    public string PinterestSearchTerm
    {
        get => _pinterestSearchTerm;
        set => SetField(ref _pinterestSearchTerm, value);
    }

    public string PinterestCountry
    {
        get => _pinterestCountry;
        set { if (SetField(ref _pinterestCountry, value)) SettingsInternal.PinterestCountry = value; }
    }

    public IReadOnlyList<string> PinterestCountries => OfficialPinterestSearchProvider.SupportedCountryCodes;

    public string PinterestStatusText { get => _pinterestStatusText; private set => SetField(ref _pinterestStatusText, value); }

    public bool ShowPinterestNotConfigured
    {
        get => _showPinterestNotConfigured;
        private set => SetField(ref _showPinterestNotConfigured, value);
    }

    protected string EffectivePinterestToken =>
        !string.IsNullOrWhiteSpace(PinterestTokenInput) ? PinterestTokenInput.Trim() : Secrets.PinterestAccessToken;

    protected string EffectiveAiKey =>
        !string.IsNullOrWhiteSpace(AiApiKeyInput) ? AiApiKeyInput.Trim() : Secrets.AiApiKey;

    private void RefreshPinterestState()
    {
        bool configured = SettingsInternal.PinterestEnabled && !string.IsNullOrWhiteSpace(EffectivePinterestToken);
        ShowPinterestNotConfigured = !configured;
        PinterestStatusText = configured
            ? "Pinterest настроен: поиск выполняется официальным endpoint /search/partner/pins (beta, доступ зависит от вашего приложения Pinterest)."
            : "Pinterest не настроен / официальный доступ недоступен. Поиск не имитируется: загрузите изображение с компьютера справа ниже — этот сценарий работает всегда.";
    }

    private async Task OpenImageAsync()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Выберите изображение PNG или JPEG",
            Filter = "Изображения PNG/JPEG (*.png;*.jpg;*.jpeg)|*.png;*.jpg;*.jpeg|Все файлы (*.*)|*.*",
        };
        if (dialog.ShowDialog() != true) return;

        byte[] bytes = await File.ReadAllBytesAsync(dialog.FileName);
        LoadImageFromBytes(bytes, Path.GetFileName(dialog.FileName), ImageSourceKind.LocalFile, null, null);
    }

    /// <summary>Загрузка локального файла (вызывается также из drag-and-drop представлением).</summary>
    public void LoadImageFile(string path)
    {
        try
        {
            byte[] bytes = File.ReadAllBytes(path);
            LoadImageFromBytes(bytes, Path.GetFileName(path), ImageSourceKind.LocalFile, null, null);
        }
        catch (Exception ex)
        {
            SetError(ex.Message);
        }
    }

    protected void LoadImageFromBytes(byte[] bytes, string originalName, ImageSourceKind kind, string? sourceUrl, string? pinId)
    {
        var meta = ImageFileValidator.ValidateBytes(bytes); // понятные русские ошибки при битом/большом файле

        var project = new MemeProject
        {
            Title = Path.GetFileNameWithoutExtension(originalName),
            Source = new ImageSourceInfo
            {
                Kind = kind,
                OriginalFileName = originalName,
                SourceUrl = sourceUrl ?? (string.IsNullOrWhiteSpace(_manualLinkText) ? null : _manualLinkText.Trim()),
                PinId = pinId,
                Rights = RightsStatus.Unknown, // критично: автоматически «разрешено» не становится никогда
                Width = meta.Width,
                Height = meta.Height,
                FileSizeBytes = bytes.LongLength,
            },
        };

        string dir = Path.Combine(ImagesDir, project.Id);
        Directory.CreateDirectory(dir);
        string localPath = Path.Combine(dir, "source" + meta.Extension);
        File.WriteAllBytes(localPath, bytes);
        project.Source.LocalPath = localPath;

        _currentImageBytes = bytes;
        _currentMediaType = meta.MediaType;
        _currentBitmap = LoadBitmap(bytes);

        CurrentProject = project;
        _hasImage = true;
        OnPropertyChanged(nameof(HasImage));
        OnPropertyChanged(nameof(CurrentBitmap));
        OnPropertyChanged(nameof(RightsComboIndex));
        OnPropertyChanged(nameof(ShowRightsWarning));

        if (!string.IsNullOrWhiteSpace(sourceUrl)) _manualLinkText = sourceUrl;
        OnPropertyChanged(nameof(ManualLinkText));

        string kindText = kind switch
        {
            ImageSourceKind.PinterestOfficialApi => "из официального поиска Pinterest",
            ImageSourceKind.ManualLink => "локальный файл со ссылкой-источником",
            _ => "файл с компьютера",
        };
        ImageInfoText =
            $"{originalName} — {meta.Width}×{meta.Height}, {bytes.LongLength / 1024} КБ ({kindText}).\n" +
            $"Источник: {project.Source.KindLabelRu}. Права: {project.Source.RightsLabelRu}.";

        ResetAnalysisState();
        ReRenderPreview();

        SetStatus("Изображение загружено. Права отмечены как «неизвестны» — укажите статус прав человека (выше), " +
                  "если знаете его точно. Дальше: «Анализ и подписи» или ручной текст в редакторе.");
    }

    private static BitmapSource LoadBitmap(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        var bitmap = new BitmapImage();
        bitmap.BeginInit();
        bitmap.CacheOption = BitmapCacheOption.OnLoad;
        bitmap.StreamSource = stream;
        bitmap.EndInit();
        bitmap.Freeze();
        return bitmap;
    }

    protected BitmapSource? LoadBitmapFromPath(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return null;
        return LoadBitmap(File.ReadAllBytes(path));
    }

    protected ImageData? CurrentImageData()
    {
        if (_currentImageBytes is null || _currentImageBytes.Length == 0 || _currentProject is null) return null;
        return new ImageData(_currentImageBytes, _currentMediaType, _currentProject.Source.Width, _currentProject.Source.Height);
    }

    private async Task PinterestSearchAsync()
    {
        var provider = new OfficialPinterestSearchProvider(_pinterestHttp, () => EffectivePinterestToken);
        IsBusy = true;
        BusyText = "Идёт официальный запрос к Pinterest…";
        try
        {
            var pins = await provider.SearchAsync(PinterestSearchTerm, PinterestCountry, limit: 10);
            PinterestResults.Clear();
            foreach (var pin in pins) PinterestResults.Add(pin);
            ErrorMessage = string.Empty;
            PinterestStatusText = pins.Count == 0
                ? "Pinterest вернул пустой список по этому запросу. Попробуйте другой запрос или загрузите файл с компьютера."
                : $"Найдено пинов: {pins.Count}. Права на каждое изображение — «неизвестны», источник (ссылка на пин) сохраняется.";
            StatusMessage = PinterestStatusText;
        }
        finally
        {
            IsBusy = false;
            BusyText = string.Empty;
        }
    }

    private async Task UsePinterestPinAsync(PinterestPin? pin)
    {
        if (pin is null) return;
        // Не скачиваем произвольные URL: только https и хост официальных картинок Pinterest.
        if (!Uri.TryCreate(pin.ImageUrl, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps ||
            !uri.Host.EndsWith("pinimg.com", StringComparison.OrdinalIgnoreCase))
        {
            SetError("Ссылка на картинку из ответа Pinterest не прошла проверку безопасности " +
                     "(ожидался HTTPS-адрес на i.pinimg.com). Изображение не загружено.");
            return;
        }

        IsBusy = true;
        BusyText = "Загружается изображение из официального ответа Pinterest…";
        try
        {
            byte[] bytes = await _pinterestHttp.GetByteArrayAsync(uri);
            string name = string.IsNullOrWhiteSpace(pin.Title) ? $"pinterest-{pin.Id}.jpg" : pin.Title.Trim();
            if (!name.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) &&
                !name.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
                name += ".jpg";
            LoadImageFromBytes(bytes, name, ImageSourceKind.PinterestOfficialApi, pin.Link, pin.Id);
        }
        finally
        {
            IsBusy = false;
            BusyText = string.Empty;
        }
    }

    private void SaveManualLink()
    {
        string link = ManualLinkText?.Trim() ?? string.Empty;
        if (CurrentProject is not null)
        {
            CurrentProject.Source.SourceUrl = string.IsNullOrWhiteSpace(link) ? null : link;
            if (string.IsNullOrWhiteSpace(link))
            {
                // Очистка ссылки не меняет файл и права.
            }
            SetStatus(link.Length == 0
                ? "Ссылка-источник очищена."
                : "Ссылка сохранена как источник проекта. Сама картинка по ссылке не скачивалась — " +
                  "загрузите изображение с компьютера, чтобы делать мем.");
        }
        else
        {
            SetStatus("Ссылка запомнена и прикрепится к следующему загруженному изображению как источник. " +
                      "Картинка по ссылке не скачивается.");
        }
    }

    protected void SaveCurrentProjectSilently()
    {
        if (CurrentProject is null || !_hasImage) return;
        try { Repository.UpsertProject(CurrentProject); }
        catch (Exception ex) { SetError("Не удалось сохранить проект в локальную историю: " + ex.Message); }
    }

    protected void ConfirmOverwriteIfUnsaved()
    {
        // Загрузка нового изображения всегда начинает новый проект — предыдущий сохраняется,
        // только если пользователь успел нажать «Сохранить»/экспорт; здесь ничего не трогаем.
    }
}
