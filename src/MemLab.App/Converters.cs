using System.Globalization;
using System.Windows;
using System.Windows.Data;
using MemLab.App.ViewModels;

namespace MemLab.App;

/// <summary>Страница совпадает с ConverterParameter → Visible, иначе Collapsed.</summary>
public sealed class EnumToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        if (value is AppPage page && parameter is string name &&
            Enum.TryParse<AppPage>(name, ignoreCase: false, out var expected) && page == expected)
            return Visibility.Visible;
        return Visibility.Collapsed;
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        Binding.DoNothing;
}

/// <summary>Страница совпадает с ConverterParameter → true (для ToggleButton в навигации).</summary>
public sealed class EnumToBooleanConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        return value is AppPage page && parameter is string name &&
               Enum.TryParse<AppPage>(name, ignoreCase: false, out var expected) && page == expected;
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        Binding.DoNothing;
}

/// <summary>Пустая строка → Collapsed, непустая → Visible (для строки ошибки).</summary>
public sealed class StringToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        bool hasText = value is string s && !string.IsNullOrWhiteSpace(s);
        string mode = parameter as string ?? string.Empty;
        if (mode == "Inverse") return hasText ? Visibility.Collapsed : Visibility.Visible;
        return hasText ? Visibility.Visible : Visibility.Collapsed;
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        Binding.DoNothing;
}
