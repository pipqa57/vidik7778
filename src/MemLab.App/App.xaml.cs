using System.IO;
using System.Windows;
using MemLab.App.ViewModels;
using MemLab.Core;
using MemLab.Data;

namespace MemLab.App;

/// <summary>
/// Точка входа. Все секреты загружаются только через DPAPI-протектор;
/// если расшифровка невозможна, приложение всё равно запускается (ручной режим),
/// а ключи можно ввести заново в Настройках.
/// </summary>
public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        string dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MemLab");
        Directory.CreateDirectory(dataDir);
        Directory.CreateDirectory(Path.Combine(dataDir, "images"));

        var protector = new WindowsDpapiSecretProtector();
        var store = new SettingsStore(dataDir);
        var settings = store.LoadSettings();

        SecretKeys secrets = new();
        string? startupError = null;
        try
        {
            secrets = store.LoadSecrets(protector);
        }
        catch (Exception ex)
        {
            startupError = ex.Message;
        }

        var repository = new MemeRepository(Path.Combine(dataDir, "memlab.db"));
        var viewModel = new MainViewModel(settings, secrets, store, repository, protector, dataDir, startupError);

        var window = new MainWindow { DataContext = viewModel };
        window.Show();
    }
}
