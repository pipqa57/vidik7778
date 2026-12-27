using System.Windows.Controls;
using MemLab.App.ViewModels;

namespace MemLab.App.Views;

public partial class SettingsView : UserControl
{
    public SettingsView()
    {
        InitializeComponent();
    }

    private void OnAiKeyPasswordChanged(object sender, System.Windows.RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm)
            vm.AiApiKeyInput = AiKeyPasswordBox.Password;
    }

    private void OnPinterestTokenPasswordChanged(object sender, System.Windows.RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm)
            vm.PinterestTokenInput = PinterestTokenPasswordBox.Password;
    }
}
