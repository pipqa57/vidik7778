using System.Net;
using System.Text;
using System.Text.Json;
using MemLab.Core;

namespace MemLab.Tests;

public static class CoreTests
{
    public static IReadOnlyList<TestCase> All() => new List<TestCase>
    {
        new("Оценки: кламп по шкале и сортировка", ScoresClampAndSort),
        new("Судья: почти дубли не идут подряд", JudgePrefersDiverse),
        new("Судья: не более одного варианта с «Когда»", JudgeLimitsWhenStarts),
        new("Судья: слабый результат честно помечается", JudgeWeakGate),
        new("Судья: фильтры запрещённых слов и POV", JudgeFilters),
        new("JSON: валидный ответ из markdown-блока разбирается", ParserAcceptsFencedJson),
        new("JSON: битый ответ и мало черновиков отклоняются", ParserRejectsInvalid),
        new("AI-сервис: одна повторная попытка при битом JSON", ServiceRetriesOnce),
        new("AI-сервис: двойной битый JSON даёт понятную ошибку", ServiceFailsAfterRetry),
        new("AI без ключа: понятная ошибка, а не фальшивый анализ", NoKeyState),
        new("Mock помечен как демо", MockMarkedDemo),
        new("Промпт содержит этапы ролей, 12 черновиков и запреты", PromptContainsStages),
        new("OpenAI-совместимый провайдер: happy path через фейковый HTTP", OpenAiHappyPath),
        new("OpenAI-совместимый провайдер: HTTP 401 объяснён", OpenAi401Explained),
        new("Pinterest: парсинг официального ответа", PinterestParses),
        new("Pinterest: 403 beta — честная ошибка доступа", Pinterest403),
        new("Pinterest: без токена — не настроен, страна проверяется", PinterestNotConfigured),
        new("Права: unknown требует подтверждения, restricted блокирует", RightsPolicyCases),
        new("Импорт: PNG/JPEG размеры, чужие форматы и лимит размера", ImageValidatorCases),
        new("Экспорт: размеры форматов и обрезка cover/zoom/offset", ExportAndCrop),
    };

    private static Task ScoresClampAndSort()
    {
        var scores = new CaptionScores { Relevance = 99, Clarity = -5, Punch = 20, Specificity = 15, Freshness = 15, Brevity = 5 };
        Assert.Equal(25, CaptionScores.Clamp(scores.Relevance, 25), "релевантность клампится к 25");
        Assert.Equal(80, scores.Total, "итог с клампом: 25+0+20+15+15+5");

        var low = TestData.Variant("низ", "", 5, 5, 5, 3, 3, 1);
        var high = TestData.Variant("верх", "", 25, 20, 20, 15, 15, 5);
        var outcome = CaptionJudge.Judge(new[] { low, high }, new MemePreferences());
        Assert.Equal("верх", outcome.Top5[0].TopText, "сильнейший вариант первый");
        return Task.CompletedTask;
    }

    private static Task JudgePrefersDiverse()
    {
        var a = TestData.StrongVariant("Мой кот смотрит на миску", "уже третий час", 90);
        var aDup = TestData.StrongVariant("Мой кот смотрит на миску", "уже третий час", 89);
        var b = TestData.StrongVariant("Сосед сверлит в воскресенье", "в семь утра", 80);
        var c = TestData.StrongVariant("Понедельник пришёл неожиданно", "как всегда в понедельник", 78);
        var d = TestData.StrongVariant("Кофе закончился", "идеальный момент всё бросить", 76);

        var outcome = CaptionJudge.Judge(new[] { aDup, b, a, c, d }, new MemePreferences());
        int idxB = outcome.Top5.FindIndex(v => ReferenceEquals(v, b));
        int idxDup = outcome.Top5.FindIndex(v => ReferenceEquals(v, aDup));
        Assert.True(idxB >= 0 && idxDup >= 0, "разные варианты в топе");
        Assert.True(idxB < idxDup, "отличающийся вариант выше почти-дубля");
        Assert.Near(1.0, CaptionJudge.Similarity("кот смотрит на миску", "кот смотрит на миску"), 0.001, "идентичные тексты — сходство 1");
        Assert.True(CaptionJudge.Similarity("кот смотрит на миску", "сосед сверлит стену") < 0.3, "разные тексты — низкое сходство");
        return Task.CompletedTask;
    }

    private static Task JudgeLimitsWhenStarts()
    {
        var candidates = new List<CaptionVariant>
        {
            TestData.StrongVariant("Когда проснулся в понедельник", "а сегодня пятница", 92),
            TestData.StrongVariant("Когда кофе закончился", "в самый нужный момент", 90),
            TestData.StrongVariant("Когда будильник сказал нет", "и я согласился", 88),
            TestData.StrongVariant("План был идеальным", "потом пришёл вторник", 80),
            TestData.StrongVariant("Ожидание: тишина", "Реальность: соседи ремонтируют", 79),
            TestData.StrongVariant("Внутренний голос спорит", "с внешним расписанием", 78),
            TestData.StrongVariant("Машина завелась", "только после третьего пинка", 76),
            TestData.StrongVariant("Отпуск близко", "а дела бесконечны", 74),
        };
        var outcome = CaptionJudge.Judge(candidates, new MemePreferences());
        int whenCount = outcome.Top5.Count(v => CaptionJudge.StartsWithWord(v.FullText, "когда"));
        Assert.Equal(5, outcome.Top5.Count, "в топе пять вариантов");
        Assert.Equal(1, whenCount, "с «Когда» — не больше одного варианта");
        return Task.CompletedTask;
    }

    private static Task JudgeWeakGate()
    {
        var candidates = new List<CaptionVariant>
        {
            TestData.Variant("Что-то случилось", "", 6, 8, 5, 3, 4, 2),
            TestData.Variant("Может быть смешно", "", 8, 7, 6, 4, 3, 2),
            TestData.Variant("Ну такое себе", "", 5, 6, 4, 2, 5, 1),
        };
        var outcome = CaptionJudge.Judge(candidates, new MemePreferences());
        Assert.True(outcome.WeakResult, "слабые варианты помечены как слабый результат");
        Assert.Contains("баллов", outcome.WeakReason, "причина объясняет порог");
        return Task.CompletedTask;
    }

    private static Task JudgeFilters()
    {
        var prefs = new MemePreferences { AvoidWords = "кредиты, займ" };
        var candidates = new List<CaptionVariant>
        {
            TestData.StrongVariant("Опять кредиты", "и снова понедельник", 90),
            TestData.StrongVariant("POV: ты на собрании", "уже третий час", 88),
            TestData.StrongVariant("Собрание началось", "а закончится когда-нибудь", 84),
        };
        var outcome = CaptionJudge.Judge(candidates, prefs);
        Assert.False(outcome.Filtered.Any(v => v.FullText.Contains("кредиты")), "запрещённое слово отсечено");
        Assert.False(outcome.Filtered.Any(v => v.FullText.StartsWith("POV")), "POV отсечён");
        Assert.Equal(1, outcome.Filtered.Count, "остался допустимый вариант");
        return Task.CompletedTask;
    }

    private static string MemeJson(int count, bool strongScores = true)
    {
        var sb = new StringBuilder();
        sb.Append("""{"analysis":{"summary":"На фото кот смотрит на миску","objects":["кот","миска"],"expressions":["удивление"],"actions":["сидит"],"composition":"кот по центру","embeddedText":"","memePotential":"кот ждёт еду","warnings":[]},"candidates":[""");
        for (int i = 0; i < count; i++)
        {
            if (i > 0) sb.Append(',');
            int rel = strongScores ? 22 : 6;
            sb.Append("{\"topText\":\"Вариант ").Append(i).Append(" про кота\",\"bottomText\":\"и миску\",\"format\":\"внутренний монолог\",\"style\":\"жизненно\",\"scores\":{\"relevance\":").Append(rel)
              .Append(",\"clarity\":18,\"punch\":17,\"specificity\":12,\"freshness\":13,\"brevity\":5},\"judgeNote\":\"тест\",\"placementNote\":\"верх и низ\"}");
        }
        sb.Append("""],"warnings":[]}""");
        return sb.ToString();
    }

    private static Task ParserAcceptsFencedJson()
    {
        string raw = "Вот результат:\n```json\n" + MemeJson(12) + "\n```";
        var result = AiResponseParser.Parse(raw);
        Assert.Equal(12, result.Candidates.Count, "12 черновиков распознано");
        Assert.Equal("На фото кот смотрит на миску", result.Analysis.Summary, "анализ разобран");
        Assert.Equal("внутренний монолог", result.Candidates[0].ComedyFormat, "формат разобран");
        Assert.False(result.IsDemo, "настоящий провайдер не помечен демо");
        return Task.CompletedTask;
    }

    private static Task ParserRejectsInvalid()
    {
        Assert.Throws<AiResponseInvalidException>(() => AiResponseParser.Parse("это не json"), "не-JSON отклонён");
        Assert.Throws<AiResponseInvalidException>(() => AiResponseParser.Parse(MemeJson(2)), "слишком мало черновиков отклонено");
        Assert.Throws<AiResponseInvalidException>(() => AiResponseParser.Parse("""{"candidates":[]}"""), "без analysis отклонено");
        return Task.CompletedTask;
    }

    private static AiMemeResult RawResult(int seed)
    {
        var list = new List<CaptionVariant>();
        for (int i = 0; i < 12; i++)
            list.Add(TestData.StrongVariant($"Строка номер {seed}-{i}", $"про ситуацию {i} детально", 90 - i));
        return new AiMemeResult
        {
            Analysis = new VisualAnalysis { Summary = "тест" },
            Candidates = list,
            Top5 = new List<CaptionVariant>(list),
        };
    }

    private static async Task ServiceRetriesOnce()
    {
        var provider = new ScriptedAiProvider()
            .EnqueueAnalyze(() => throw new AiResponseInvalidException("битый JSON"))
            .EnqueueAnalyze(() => RawResult(1));
        var service = new AiMemeService(provider);
        var result = await service.AnalyzeAsync(TestData.SampleImage(), new MemePreferences());
        Assert.Equal(2, provider.AnalyzeCalls, "была одна повторная попытка");
        Assert.Contains("не прошёл проверку", provider.LastRetryHint, "подсказка с ошибкой передана модели");
        Assert.Equal(5, result.Top5.Count, "судья выбрал пять");
    }

    private static async Task ServiceFailsAfterRetry()
    {
        var provider = new ScriptedAiProvider()
            .EnqueueAnalyze(() => throw new AiResponseInvalidException("битый JSON 1"))
            .EnqueueAnalyze(() => throw new AiResponseInvalidException("битый JSON 2"));
        var service = new AiMemeService(provider);
        var ex = await Assert.ThrowsAsync<AiProviderException>(
            () => service.AnalyzeAsync(TestData.SampleImage(), new MemePreferences()),
            "после второй неудачи — понятная ошибка");
        Assert.Contains("дважды", ex.Message, "сообщение говорит о двух попытках");
        Assert.Equal(2, provider.AnalyzeCalls, "ровно две попытки, не бесконечный цикл");
    }

    private static async Task NoKeyState()
    {
        var service = AiMemeServiceFactory.CreateUnconfigured();
        var ex = await Assert.ThrowsAsync<AiNotConfiguredException>(
            () => service.AnalyzeAsync(TestData.SampleImage(), new MemePreferences()),
            "без провайдера — не настроен");
        Assert.Contains("Настройки", ex.Message, "подсказка куда идти");

        var provider = new OpenAiCompatibleAiProvider(new HttpClient(new StubHttpMessageHandler(_ => TestDataNeverCalled())),
            new AiProviderOptions { Endpoint = "https://example.invalid/v1/chat/completions", Model = "vision-model", ApiKey = "" });
        var ex2 = await Assert.ThrowsAsync<AiNotConfiguredException>(
            () => provider.AnalyzeAsync(TestData.SampleImage(), new MemePreferences(), null),
            "пустой ключ — не настроен, сеть не дёргается");
        Assert.Contains("ключ", ex2.Message.ToLowerInvariant(), "говорит про ключ");
    }

    private static HttpResponseMessage TestDataNeverCalled() =>
        throw new InvalidOperationException("HTTP не должен вызываться при пустом ключе");

    private static async Task MockMarkedDemo()
    {
        var service = AiMemeServiceFactory.CreateMock();
        var result = await service.AnalyzeAsync(TestData.SampleImage(), new MemePreferences());
        Assert.True(result.IsDemo, "mock помечен демо");
        Assert.True(result.Top5.Count > 0 && result.Top5.All(v => v.IsDemo), "все варианты mock помечены демо");
        Assert.Contains("ДЕМО", result.Analysis.Summary, "анализ mock честно говорит, что это демо");
        Assert.True(result.Candidates.Count >= 10, "у mock достаточно черновиков для судьи");
    }

    private static Task PromptContainsStages()
    {
        var prefs = new MemePreferences { Topic = "игры", AvoidWords = "токсичность", AvoidTopics = "политика" };
        string prompt = PromptBuilder.BuildSystemPrompt(prefs);
        Assert.Contains("Visual Analyst", prompt, "этап Visual Analyst");
        Assert.Contains("Comedy Judge", prompt, "этап Comedy Judge");
        Assert.Contains("Safety", prompt, "этап Safety");
        Assert.Contains("НЕ МЕНЕЕ 12", prompt, "требование 12 черновиков");
        Assert.Contains("токсичность", prompt, "запрещённые слова в промпте");
        Assert.Contains("политика", prompt, "запрещённые темы в промпте");
        Assert.Contains("игры", prompt, "тема пользователя");
        Assert.Contains("POV", prompt, "запрет шаблонного POV");
        string refine = PromptBuilder.BuildRefineUserPrompt(
            TestData.StrongVariant("верх", "низ"), RefineAction.Shorter, prefs);
        Assert.Contains("короче", refine, "команда доработки «короче»");
        return Task.CompletedTask;
    }

    private static async Task OpenAiHappyPath()
    {
        string memeJson = MemeJson(12);
        string payload = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["choices"] = new object[]
            {
                new Dictionary<string, object>
                {
                    ["message"] = new Dictionary<string, object> { ["content"] = memeJson },
                },
            },
        });
        var handler = new StubHttpMessageHandler(_ => StubHttpMessageHandler.Json(payload));
        var provider = new OpenAiCompatibleAiProvider(new HttpClient(handler), new AiProviderOptions
        {
            Endpoint = "https://ai.example.test/v1/chat/completions",
            Model = "vision-model",
            ApiKey = "test-key",
        });
        var result = await provider.AnalyzeAsync(TestData.SampleImage(), new MemePreferences(), null);
        Assert.Equal(12, result.Candidates.Count, "черновики от провайдера");
        Assert.Contains("Bearer test-key", handler.LastAuthorization, "ключ отправлен в заголовке");
        Assert.Contains("chat/completions", handler.LastRequest?.RequestUri?.ToString(), "запрос на заданный endpoint");
    }

    private static async Task OpenAi401Explained()
    {
        var handler = new StubHttpMessageHandler(_ => StubHttpMessageHandler.Json("""{"error":"bad key"}""", HttpStatusCode.Unauthorized));
        var provider = new OpenAiCompatibleAiProvider(new HttpClient(handler), new AiProviderOptions
        {
            Endpoint = "https://ai.example.test/v1/chat/completions",
            Model = "vision-model",
            ApiKey = "wrong",
        });
        var ex = await Assert.ThrowsAsync<AiProviderException>(
            () => provider.AnalyzeAsync(TestData.SampleImage(), new MemePreferences(), null),
            "401 превращается в понятную ошибку");
        Assert.Contains("401", ex.Message, "код статуса показан");
        Assert.Contains("Ключ отклонён", ex.Message, "подсказка про ключ");
    }

    private const string PinterestPayload = """
        {"items":[
          {"id":"123","title":"Кот и миска","link":"https://www.pinterest.com/pin/123/","alt_text":"кот",
           "media":{"media_type":"image","images":{"150x150":{"width":150,"height":150,"url":"https://i.pinimg.com/150x150/a.jpg"},"600x":{"width":600,"height":600,"url":"https://i.pinimg.com/600x/a.jpg"}}}},
          {"id":"456","title":"Пустой без картинки","link":"https://www.pinterest.com/pin/456/"}
        ],"bookmark":"xyz"}
        """;

    private static async Task PinterestParses()
    {
        var handler = new StubHttpMessageHandler(_ => StubHttpMessageHandler.Json(PinterestPayload));
        var client = new OfficialPinterestSearchProvider(new HttpClient(handler), () => "tok123");
        var pins = await client.SearchAsync("кот", "US", 10);
        Assert.Equal(1, pins.Count, "пин без картинки пропущен, валидный разобран");
        Assert.Equal("https://i.pinimg.com/600x/a.jpg", pins[0].ImageUrl, "выбран размер 600x");
        Assert.Contains("search/partner/pins", handler.LastRequest?.RequestUri?.ToString(), "официальный endpoint");
        Assert.Contains("country_code=US", handler.LastRequest?.RequestUri?.ToString(), "страна в запросе");
        Assert.Contains("Bearer tok123", handler.LastAuthorization, "OAuth Bearer отправлен");
    }

    private static async Task Pinterest403()
    {
        var handler = new StubHttpMessageHandler(_ => StubHttpMessageHandler.Json("""{"code":7,"message":"forbidden"}""", HttpStatusCode.Forbidden));
        var client = new OfficialPinterestSearchProvider(new HttpClient(handler), () => "tok");
        var ex = await Assert.ThrowsAsync<PinterestApiException>(() => client.SearchAsync("кот", "US", 10), "403");
        Assert.Contains("403", ex.Message, "код показан");
        Assert.Contains("beta", ex.Message, "объяснено про beta-доступ");
        Assert.Equal(HttpStatusCode.Forbidden, ex.StatusCode, "статус сохранён");
    }

    private static async Task PinterestNotConfigured()
    {
        var handler = new StubHttpMessageHandler(_ => StubHttpMessageHandler.Json("{}"));
        var noToken = new OfficialPinterestSearchProvider(new HttpClient(handler), () => "");
        await Assert.ThrowsAsync<PinterestNotConfiguredException>(
            () => noToken.SearchAsync("кот", "US", 10), "без токена сеть не нужна — не настроен");
        Assert.True(handler.LastRequest is null, "без токена HTTP не вызывался");

        var withToken = new OfficialPinterestSearchProvider(new HttpClient(handler), () => "tok");
        await Assert.ThrowsAsync<ArgumentException>(
            () => withToken.SearchAsync("кот", "RU", 10), "страна RU не поддерживается официальным beta-поиском");
    }

    private static Task RightsPolicyCases()
    {
        var unknown = RightsPolicy.Evaluate(RightsStatus.Unknown);
        Assert.True(unknown.Allowed && unknown.NeedsConfirmation, "unknown: можно после подтверждения");
        var restricted = RightsPolicy.Evaluate(RightsStatus.Restricted);
        Assert.False(restricted.Allowed, "restricted: экспорт заблокирован");
        var owned = RightsPolicy.Evaluate(RightsStatus.UserOwned);
        Assert.True(owned.Allowed && !owned.NeedsConfirmation, "user_owned: без лишних вопросов");
        var licensed = RightsPolicy.Evaluate(RightsStatus.Licensed);
        Assert.True(licensed.Allowed && !licensed.NeedsConfirmation, "licensed: без лишних вопросов");
        return Task.CompletedTask;
    }

    private static Task ImageValidatorCases()
    {
        var png = ImageFileValidator.ValidateBytes(TestData.FakePng(1200, 800));
        Assert.Equal(1200, png.Width, "PNG ширина из IHDR");
        Assert.Equal(800, png.Height, "PNG высота из IHDR");
        Assert.Equal("image/png", png.MediaType, "PNG медиатип");

        var jpg = ImageFileValidator.ValidateBytes(TestData.FakeJpeg(512, 256));
        Assert.Equal(512, jpg.Width, "JPEG ширина из SOF0");
        Assert.Equal(256, jpg.Height, "JPEG высота из SOF0");
        Assert.Equal("image/jpeg", jpg.MediaType, "JPEG медиатип");

        var gif = Encoding.ASCII.GetBytes("GIF89a1234567890");
        Assert.Throws<ImageImportException>(() => ImageFileValidator.ValidateBytes(gif), "GIF отклонён с понятной ошибкой");

        var pngBytes = TestData.FakePng(10, 10);
        Assert.Throws<ImageImportException>(
            () => ImageFileValidator.ValidateBytes(pngBytes, maxBytes: 10), "превышение лимита размера отклонено");
        Assert.Throws<ImageImportException>(() => ImageFileValidator.ValidateBytes(Array.Empty<byte>()), "пустой файл отклонён");
        return Task.CompletedTask;
    }

    private static Task ExportAndCrop()
    {
        Assert.Equal((1080, 1920), MemeFormat.Vertical916.GetExportSize(), "9:16 = 1080×1920");
        Assert.Equal((1080, 1350), MemeFormat.Portrait45.GetExportSize(), "4:5 = 1080×1350");
        Assert.Equal((1080, 1080), MemeFormat.Square11.GetExportSize(), "1:1 = 1080×1080");

        var cover = CropCalculator.ComputeCover(4000, 3000, 1080, 1920, scale: 1, offsetX: 0, offsetY: 0);
        Assert.Near(1687.5, cover.Width, 0.01, "cover ширина окна");
        Assert.Near(3000, cover.Height, 0.01, "cover высота окна");
        Assert.Near(1156.25, cover.X, 0.01, "cover по центру");

        var zoom = CropCalculator.ComputeCover(4000, 3000, 1080, 1920, scale: 2, offsetX: 0, offsetY: 0);
        Assert.Near(843.75, zoom.Width, 0.01, "zoom уменьшает окно вдвое");
        Assert.Near(750, zoom.Y, 0.01, "zoom центрирует по вертикали");

        var shifted = CropCalculator.ComputeCover(4000, 3000, 1080, 1920, scale: 1, offsetX: 5, offsetY: -5);
        Assert.Near(2312.5, shifted.X, 0.01, "offset клампится к краю");
        Assert.Near(0, shifted.Y, 0.01, "offsetY клампится");
        Assert.True(shifted.X + shifted.Width <= 4000 + 0.001, "окно не выходит за исходник");
        return Task.CompletedTask;
    }
}
