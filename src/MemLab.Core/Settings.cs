namespace MemLab.Core;

/// <summary>
/// Настройки приложения без секретов. API-ключ и токен Pinterest сюда не попадают
/// никогда — они хранятся отдельно и только в зашифрованном виде (DPAPI на Windows).
/// </summary>
public sealed class AppSettings : ObservableObject
{
    private string _aiEndpoint = "https://api.openai.com/v1/chat/completions";
    private string _aiModel = string.Empty;
    private bool _useJsonResponseFormat;
    private bool _pinterestEnabled;
    private string _pinterestCountry = "US";
    private bool _aiConsentAcknowledged;
    private bool _demoMode;
    private MemePreferences _preferences = new();

    public string AiEndpoint { get => _aiEndpoint; set => SetField(ref _aiEndpoint, value); }
    public string AiModel { get => _aiModel; set => SetField(ref _aiModel, value); }
    /// <summary>Просить ли у сервиса response_format=json_object.</summary>
    public bool UseJsonResponseFormat { get => _useJsonResponseFormat; set => SetField(ref _useJsonResponseFormat, value); }

    public bool PinterestEnabled { get => _pinterestEnabled; set => SetField(ref _pinterestEnabled, value); }
    public string PinterestCountry { get => _pinterestCountry; set => SetField(ref _pinterestCountry, value); }

    /// <summary>Пользователь подтвердил, что понимает: изображение уйдёт выбранному AI-сервису.</summary>
    public bool AiConsentAcknowledged { get => _aiConsentAcknowledged; set => SetField(ref _aiConsentAcknowledged, value); }

    /// <summary>Демонстрационный mock-режим. Результат помечается как демо и не является настоящим AI-анализом.</summary>
    public bool DemoMode { get => _demoMode; set => SetField(ref _demoMode, value); }

    public MemePreferences Preferences { get => _preferences; set => SetField(ref _preferences, value ?? new MemePreferences()); }
}

/// <summary>Секреты. В открытом виде существуют только в памяти; на диск — лишь DPAPI-шифр.</summary>
public sealed class SecretKeys
{
    public string AiApiKey { get; set; } = string.Empty;
    public string PinterestAccessToken { get; set; } = string.Empty;

    public bool HasAiKey => !string.IsNullOrWhiteSpace(AiApiKey);
    public bool HasPinterestToken => !string.IsNullOrWhiteSpace(PinterestAccessToken);
}
