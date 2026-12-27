using System.Text;
using System.Text.Json;
using MemLab.Core;

namespace MemLab.Data;

/// <summary>
/// Файловое хранилище настроек (%LOCALAPPDATA%\MemLab по умолчанию, путь задаёт приложение).
/// settings.json не содержит секретов; secrets.dat — только DPAPI-шифр.
/// </summary>
public sealed class SettingsStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
    };

    public string DirectoryPath { get; }
    public string SettingsPath => Path.Combine(DirectoryPath, "settings.json");
    public string SecretsPath => Path.Combine(DirectoryPath, "secrets.dat");

    public SettingsStore(string directoryPath)
    {
        DirectoryPath = directoryPath ?? throw new ArgumentNullException(nameof(directoryPath));
    }

    public AppSettings LoadSettings()
    {
        try
        {
            if (!File.Exists(SettingsPath)) return new AppSettings();
            string json = File.ReadAllText(SettingsPath);
            return JsonSerializer.Deserialize<AppSettings>(json, JsonOptions) ?? new AppSettings();
        }
        catch (JsonException)
        {
            // Приложение обязано запускаться даже при битой конфигурации.
            return new AppSettings();
        }
    }

    public void SaveSettings(AppSettings settings)
    {
        Directory.CreateDirectory(DirectoryPath);
        string json = JsonSerializer.Serialize(settings, JsonOptions);
        File.WriteAllText(SettingsPath, json);
    }

    public SecretKeys LoadSecrets(ISecretProtector protector)
    {
        if (!File.Exists(SecretsPath)) return new SecretKeys();
        byte[] cipher = File.ReadAllBytes(SecretsPath);
        if (cipher.Length == 0) return new SecretKeys();
        byte[] plain;
        try
        {
            plain = protector.Unprotect(cipher);
        }
        catch (Exception ex) when (ex is InvalidOperationException or PlatformNotSupportedException)
        {
            throw new InvalidOperationException(
                "Не удалось расшифровать сохранённые секреты Windows DPAPI. Это бывает при входе другим пользователем Windows " +
                "или после переноса файла на другой компьютер. Введите ключи заново в Настройках.", ex);
        }
        string json = Encoding.UTF8.GetString(plain);
        return JsonSerializer.Deserialize<SecretKeys>(json, JsonOptions) ?? new SecretKeys();
    }

    public void SaveSecrets(SecretKeys secrets, ISecretProtector protector)
    {
        Directory.CreateDirectory(DirectoryPath);
        string json = JsonSerializer.Serialize(secrets, JsonOptions);
        byte[] cipher = protector.Protect(Encoding.UTF8.GetBytes(json));
        File.WriteAllBytes(SecretsPath, cipher);
    }
}
