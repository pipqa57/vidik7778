using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MemLab.App.ViewModels;

namespace MemLab.App.Views;

public partial class EditorView : UserControl
{
    private bool _dragging;
    private Point _lastPosition;

    public EditorView()
    {
        InitializeComponent();
    }

    private void OnPreviewMouseDown(object sender, MouseButtonEventArgs e)
    {
        _dragging = true;
        _lastPosition = e.GetPosition(PreviewImage);
        PreviewImage.CaptureMouse();
        e.Handled = true;
    }

    private void OnPreviewMouseMove(object sender, MouseEventArgs e)
    {
        if (!_dragging || DataContext is not MainViewModel vm) return;
        Point current = e.GetPosition(PreviewImage);
        double width = Math.Max(1, PreviewImage.ActualWidth);
        double height = Math.Max(1, PreviewImage.ActualHeight);
        double dx = (current.X - _lastPosition.X) / width;
        double dy = (current.Y - _lastPosition.Y) / height;
        _lastPosition = current;

        // Двигаем «окно кадра» противоположно движению мыши, чтобы картинка следовала за курсором.
        vm.AdjustCropByDrag(-dx, -dy);
    }

    private void OnPreviewMouseUp(object sender, MouseButtonEventArgs e)
    {
        _dragging = false;
        PreviewImage.ReleaseMouseCapture();
        e.Handled = true;
    }
}
