using System.Text;
using MemLab.Core;
using MemLab.Data;

namespace MemLab.Tests;

public static class DataTests
{
    public static IReadOnlyList<TestCase> All() => new List<TestCase>
    {
        new("Настройки: сохранение без секретов в JSON", SettingsRoundtrip),
        new("Секреты: на диск — только шифр, круг обратно", SecretsEncryptedAtRest),
        new("SQLite: проекты, избранное, обратная связь, статистика, сводка", RepositoryCrud),
        new("SQLite: удаление проекта чистит связанные записи", RepositoryDelete),
        new("Настройки по умолчанию безопасны (Pinterest выкл, демо выкл)", DefaultSettings),
    };

    private static string TempDir()
    {
        string dir = Path.Combine(Path.GetTempPath(), "memlab-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static Task SettingsRoundtrip()
    {
        string dir = TempDir();
        try
        {
            var store = new SettingsStore(dir);
            var settings = new AppSettings
            {
                AiEndpoint = "https://example.test/v1/chat/completions",
                AiModel = "my-vision-model",
                PinterestEnabled = true,
                PinterestCountry = "GB",
            };
            settings.Preferences.Topic = "игры";
            settings.Preferences.AvoidWords = "слово1, слово2";
            store.SaveSettings(settings);

            string json = File.ReadAllText(store.SettingsPath);
            Assert.False(json.Contains("ApiKey"), "в settings.json нет поля ключа");
            Assert.False(json.Contains("secret"), "в settings.json нет секретов");

            var loaded = store.LoadSettings();
            Assert.Equal("my-vision-model", loaded.AiModel, "модель сохранена");
            Assert.Equal("игры", loaded.Preferences.Topic, "тема сохранена");
            Assert.Equal("GB", loaded.PinterestCountry, "страна Pinterest сохранена");
            Assert.True(loaded.PinterestEnabled, "флаг Pinterest сохранён");

            var missing = new SettingsStore(Path.Combine(dir, "nope")).LoadSettings();
            Assert.Equal("https://api.openai.com/v1/chat/completions", missing.AiEndpoint, "без файла — значения по умолчанию, приложение запускается");
        }
        finally { Directory.Delete(dir, recursive: true); }
        return Task.CompletedTask;
    }

    private static Task SecretsEncryptedAtRest()
    {
        string dir = TempDir();
        try
        {
            var store = new SettingsStore(dir);
            var protector = new XorTestProtector();
            var secrets = new SecretKeys { AiApiKey = "super-secret-key-777", PinterestAccessToken = "pin-token-abc" };
            store.SaveSecrets(secrets, protector);

            string onDisk = Encoding.UTF8.GetString(File.ReadAllBytes(store.SecretsPath));
            Assert.False(onDisk.Contains("super-secret-key-777"), "ключ AI не лежит открытым текстом");
            Assert.False(onDisk.Contains("pin-token-abc"), "токен Pinterest не лежит открытым текстом");

            var loaded = store.LoadSecrets(protector);
            Assert.Equal("super-secret-key-777", loaded.AiApiKey, "ключ возвращается через протектор");
            Assert.Equal("pin-token-abc", loaded.PinterestAccessToken, "токен возвращается через протектор");

            var empty = new SettingsStore(Path.Combine(dir, "nope")).LoadSecrets(protector);
            Assert.False(empty.HasAiKey, "без файла секретов — пусто, не исключение");
        }
        finally { Directory.Delete(dir, recursive: true); }
        return Task.CompletedTask;
    }

    private static MemeProject SampleProject(string style = "жизненно", string topic = "работа")
    {
        return new MemeProject
        {
            Title = "Котик и миска",
            TopText = "Когда миска пуста,",
            BottomText = "кот смотрит в душу",
            StyleTag = style,
            TopicTag = topic,
            Format = MemeFormat.Vertical916,
            TextColorHex = "#FFE600",
            Source = new ImageSourceInfo
            {
                Kind = ImageSourceKind.LocalFile,
                LocalPath = @"C:\images\cat.png",
                OriginalFileName = "cat.png",
                Rights = RightsStatus.UserOwned,
                Width = 1200,
                Height = 800,
                FileSizeBytes = 123456,
            },
        };
    }

    private static Task RepositoryCrud()
    {
        string dir = TempDir();
        try
        {
            var repo = new MemeRepository(Path.Combine(dir, "memlab.db"));
            var project = SampleProject();
            repo.UpsertProject(project);

            var loaded = repo.GetProject(project.Id);
            Assert.True(loaded is not null, "проект найден после сохранения");
            Assert.Equal("кот смотрит в душу", loaded!.BottomText, "русский текст сохранён (UTF-8 bind)");
            Assert.Equal(RightsStatus.UserOwned, loaded.Source.Rights, "права сохранены");
            Assert.Equal(MemeFormat.Vertical916, loaded.Format, "формат сохранён");
            Assert.Near(1.0, loaded.CropScale, 0.0001, "масштаб обрезки сохранён");

            // Обновление через upsert: избранное и новый текст.
            loaded.IsFavorite = true;
            loaded.TopText = "Миска, наполнись,";
            repo.UpsertProject(loaded);
            Assert.Equal(1, repo.GetProjects().Count, "upsert не плодит дублей");
            Assert.Equal(1, repo.GetProjects(favoritesOnly: true).Count, "избранное фильтруется");

            repo.AddFeedback(new CaptionFeedbackRecord
            {
                ProjectId = project.Id,
                CaptionText = loaded.CaptionFullText,
                Kind = FeedbackKind.Funny,
            });
            repo.AddFeedback(new CaptionFeedbackRecord
            {
                ProjectId = project.Id,
                CaptionText = "Какой-то шаблон",
                Kind = FeedbackKind.TooTemplate,
            });
            var feedback = repo.GetFeedback(project.Id);
            Assert.Equal(2, feedback.Count, "обратная связь сохранена");
            Assert.True(feedback.Any(f => f.Kind == FeedbackKind.TooTemplate), "отметка «слишком шаблонно» сохранена");

            repo.SaveStats(new PublishStats
            {
                ProjectId = project.Id,
                Views = 1000, Likes = 120, Comments = 15, Saves = 30, Shares = 7,
            });
            var latest = repo.GetLatestStats(project.Id);
            Assert.True(latest is not null && latest.Likes == 120, "последняя статистика читается");

            var summary = repo.GetSummary();
            Assert.Equal(1, summary.Count, "сводка по стилю/теме/формату построена");
            Assert.Equal("жизненно", summary[0].Style, "стиль в сводке");
            Assert.Equal("работа", summary[0].Topic, "тема в сводке");
            Assert.Contains("9:16", summary[0].FormatLabel, "формат в сводке");
            Assert.Near(120, summary[0].AvgLikes, 0.001, "средние лайки по ручной статистике");
        }
        finally { Directory.Delete(dir, recursive: true); }
        return Task.CompletedTask;
    }

    private static Task RepositoryDelete()
    {
        string dir = TempDir();
        try
        {
            var repo = new MemeRepository(Path.Combine(dir, "memlab.db"));
            var project = SampleProject();
            repo.UpsertProject(project);
            repo.AddFeedback(new CaptionFeedbackRecord { ProjectId = project.Id, CaptionText = "x", Kind = FeedbackKind.NotFunny });
            repo.SaveStats(new PublishStats { ProjectId = project.Id, Views = 5, Likes = 1 });

            repo.DeleteProject(project.Id);
            Assert.True(repo.GetProject(project.Id) is null, "проект удалён");
            Assert.Equal(0, repo.GetFeedback(project.Id).Count, "обратная связь удалена вместе с проектом");
            Assert.True(repo.GetLatestStats(project.Id) is null, "статистика удалена вместе с проектом");
            Assert.Equal(0, repo.GetSummary().Count, "сводка пуста после удаления");
        }
        finally { Directory.Delete(dir, recursive: true); }
        return Task.CompletedTask;
    }

    private static Task DefaultSettings()
    {
        var settings = new AppSettings();
        Assert.False(settings.PinterestEnabled, "Pinterest выключен по умолчанию — не изображаем работающий поиск");
        Assert.False(settings.DemoMode, "демо-режим выключен по умолчанию");
        Assert.False(settings.AiConsentAcknowledged, "согласие на отправку AI не предполагается автоматически");
        Assert.Equal("US", settings.PinterestCountry, "страна по умолчанию — поддерживаемая endpoint'ом");
        var secrets = new SecretKeys();
        Assert.False(secrets.HasAiKey, "без ключа HasAiKey=false — ручной режим доступен");
        Assert.False(secrets.HasPinterestToken, "без токена HasPinterestToken=false");
        return Task.CompletedTask;
    }
}
