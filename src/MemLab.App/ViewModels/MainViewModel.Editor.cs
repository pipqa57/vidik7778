using System.ComponentModel;
using System.IO;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using MemLab.App.Services;
using MemLab.Core;
using Microsoft.Win32;

namespace MemLab.App.ViewModels;

/// <summary>Раздел «Редактор»: предпросмотр, обрезка, текст, экспорт PNG.</summary>
public partial class MainViewModel
{
    private bool _showSafeZones = true;

    public ICommand SetFormatCommand { get; private set; } = null!;
    public ICommand SetTextColorCommand { get; private set; } = null!;
    public ICommand SetAlignmentCommand { get; private set; } = null!;
    public ICommand ExportPngCommand { get; private set; } = null!;
    public ICommand SaveProjectCommand { get; private set; } = null!;
    public ICommand ResetCropCommand { get; private set; } = null!;
    public ICommand CopyProjectCaptionCommand { get; private set; } = null!;

    private void InitEditor()
    {
        SetFormatCommand = new RelayCommand(p =>
        {
            if (p is string name && Enum.TryParse<MemeFormat>(name, ignoreCase: false, out var format) && CurrentProject is not null)
            {
                CurrentProject.Format = format;
                RaiseFormatChecks();
                OnPropertyChanged(nameof(SelectedFormatLabel));
                ReRenderPreview();
            }
        });
        SetTextColorCommand = new RelayCommand(p =>
        {
            if (p is string hex && CurrentProject is not null)
            {
                CurrentProject.TextColorHex = hex;
                ReRenderPreview();
            }
        });
        SetAlignmentCommand = new RelayCommand(p =>
        {
            if (p is string align && CurrentProject is not null)
            {
                CurrentProject.TextAlignment = align;
                ReRenderPreview();
            }
        });
        ExportPngCommand = new RelayCommand(_ => ExportPng());
        SaveProjectCommand = new RelayCommand(_ =>
        {
            if (CurrentProject is null || !_hasImage)
            {
                SetError("Сначала загрузите изображение — сохранять пока нечего.");
                return;
            }
            SaveCurrentProjectSilently();
            SetStatus("Проект сохранён в локальную историю («Мои мемы»).");
        });
        ResetCropCommand = new RelayCommand(_ =>
        {
            if (CurrentProject is null) return;
            CurrentProject.CropScale = 1.0;
            CurrentProject.CropOffsetX = 0;
            CurrentProject.CropOffsetY = 0;
            ReRenderPreview();
            SetStatus("Обрезка сброшена к варианту «покрыть кадр».");
        });
        CopyProjectCaptionCommand = new RelayCommand(_ => CopyCaption(null));
    }

    public BitmapSource? PreviewBitmap { get => _previewBitmap; private set => SetField(ref _previewBitmap, value); }

    public bool ShowSafeZones
    {
        get => _showSafeZones;
        set { if (SetField(ref _showSafeZones, value)) ReRenderPreview(); }
    }

    public string SelectedFormatLabel =>
        _currentProject is null ? "9:16 вертикальный (1080×1920)" : _currentProject.Format.FullLabelRu();

    public bool IsFormat916 { get => _currentProject?.Format == MemeFormat.Vertical916; set { if (value) SetFormatCommand.Execute(nameof(MemeFormat.Vertical916)); } }
    public bool IsFormat45 { get => _currentProject?.Format == MemeFormat.Portrait45; set { if (value) SetFormatCommand.Execute(nameof(MemeFormat.Portrait45)); } }
    public bool IsFormat11 { get => _currentProject?.Format == MemeFormat.Square11; set { if (value) SetFormatCommand.Execute(nameof(MemeFormat.Square11)); } }

    protected void RaiseFormatChecks()
    {
        OnPropertyChanged(nameof(IsFormat916));
        OnPropertyChanged(nameof(IsFormat45));
        OnPropertyChanged(nameof(IsFormat11));
    }

    protected void OnCurrentProjectChanged(object? sender, PropertyChangedEventArgs e)
    {
        switch (e.PropertyName)
        {
            case nameof(MemeProject.TopText):
            case nameof(MemeProject.BottomText):
            case nameof(MemeProject.CropScale):
            case nameof(MemeProject.CropOffsetX):
            case nameof(MemeProject.CropOffsetY):
            case nameof(MemeProject.FontScale):
            case nameof(MemeProject.TextColorHex):
            case nameof(MemeProject.OutlineEnabled):
            case nameof(MemeProject.OutlineWidth):
            case nameof(MemeProject.TextAlignment):
            case nameof(MemeProject.Format):
                if (e.PropertyName == nameof(MemeProject.Format))
                {
                    RaiseFormatChecks();
                    OnPropertyChanged(nameof(SelectedFormatLabel));
                }
                ReRenderPreview();
                break;
        }
    }

    /// <summary>Перетаскивание изображения в предпросмотре: смещения в долях кадра (-1..1).</summary>
    public void AdjustCropByDrag(double deltaXFraction, double deltaYFraction)
    {
        if (CurrentProject is null) return;
        CurrentProject.CropOffsetX = Math.Clamp(CurrentProject.CropOffsetX + deltaXFraction * 2, -1, 1);
        CurrentProject.CropOffsetY = Math.Clamp(CurrentProject.CropOffsetY + deltaYFraction * 2, -1, 1);
        // Свойство уже вызвало ReRenderPreview через OnCurrentProjectChanged.
    }

    protected void ReRenderPreview()
    {
        if (_currentProject is null || _currentBitmap is null || !_hasImage)
        {
            PreviewBitmap = null;
            return;
        }

        try
        {
            var (exportW, exportH) = _currentProject.Format.GetExportSize();
            const double previewWidth = 450;
            double scale = previewWidth / exportW;
            int w = Math.Max(1, (int)Math.Round(exportW * scale));
            int h = Math.Max(1, (int)Math.Round(exportH * scale));
            PreviewBitmap = MemeRenderer.Render(_currentProject, _currentBitmap, w, h, ShowSafeZones);
        }
        catch (Exception ex)
        {
            // Предпросмотр не должен ронять приложение из-за одного кадра.
            PreviewBitmap = null;
            StatusMessage = "Не удалось перерисовать предпросмотр: " + ex.Message;
        }
    }

    private void ExportPng()
    {
        if (CurrentProject is null || _currentBitmap is null || !_hasImage)
        {
            SetError("Экспорт недоступен: сначала загрузите изображение на вкладке «Новый мем».");
            return;
        }

        var rights = RightsPolicy.Evaluate(CurrentProject.Source.Rights);
        if (!rights.Allowed)
        {
            SetError(rights.MessageRu);
            return;
        }
        if (rights.NeedsConfirmation)
        {
            var answer = MessageBox.Show(
                rights.MessageRu + "\n\nЭкспортировать PNG всё равно?",
                "Статус прав изображения", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (answer != MessageBoxResult.Yes)
            {
                SetStatus("Экспорт отменён из-за неизвестного статуса прав. " +
                          "Если это ваше изображение, укажите статус прав на вкладке «Новый мем».");
                return;
            }
        }

        var (w, h) = CurrentProject.Format.GetExportSize();
        BitmapSource rendered;
        try
        {
            rendered = MemeRenderer.Render(CurrentProject, _currentBitmap, w, h, showGuides: false);
        }
        catch (Exception ex)
        {
            SetError("Не удалось отрендерить мем: " + ex.Message);
            return;
        }

        string pictures = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        var dialog = new SaveFileDialog
        {
            Title = "Экспорт мема в PNG",
            Filter = "PNG (*.png)|*.png",
            FileName = $"memlab-{CurrentProject.Format.LabelRu().Replace(':', '-')}-{DateTime.Now:yyyyMMdd-HHmmss}.png",
            InitialDirectory = Directory.Exists(pictures) ? pictures : DataDir,
        };
        if (dialog.ShowDialog() != true) return;

        try
        {
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(rendered));
            using (var stream = new FileStream(dialog.FileName, FileMode.Create))
            {
                encoder.Save(stream);
            }
        }
        catch (Exception ex)
        {
            SetError($"Не удалось записать PNG в «{dialog.FileName}»: {ex.Message}");
            return;
        }

        // Экспорт — естественная точка сохранения в историю.
        SaveCurrentProjectSilently();
        SetStatus($"Экспортировано: {dialog.FileName} ({w}×{h}). Проект также сохранён в «Мои мемы».");
    }
}
