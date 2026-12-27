using System.Windows;
using MemLab.App.ViewModels;

namespace MemLab.App.Views;

public partial class NewMemeView : System.Windows.Controls.UserControl
{
    public NewMemeView()
    {
        InitializeComponent();
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
        e.Handled = true;
    }

    private void OnDrop(object sender, DragEventArgs e)
    {
        if (DataContext is MainViewModel vm && e.Data.GetData(DataFormats.FileDrop) is string[] files && files.Length > 0)
            vm.LoadImageFile(files[0]);
        e.Handled = true;
    }
}
