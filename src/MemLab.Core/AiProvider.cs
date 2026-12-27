using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace MemLab.Core;

public sealed class AiNotConfiguredException : Exception
{
    public AiNotConfiguredException(string message) : base(message) { }
}

public sealed class AiProviderException : Exception
{
    public AiProviderException(string message) : base(message) { }
    public AiProviderException(string message, Exception inner) : base(message, inner) { }
}

/// <summary>Изображение для отправки модели: байты + медиатип и размеры (для промпта и валидации).</summary>
public sealed record ImageData(byte[] Bytes, string MediaType, int Width, int Height)
{
    public string ToDataUri() => $"data:{MediaType};base64,{Convert.ToBase64String(Bytes)}";
}

/// <summary>
/// Адаптер модели, которая поддерживает анализ изображений и генерацию текста.
/// Endpoint и модель задаются пользователем в настройках: приложение не предполагает,
/// что произвольный endpoint поддерживает vision.
/// </summary>
public interface IImageTextAiProvider
{
    Task<AiMemeResult> AnalyzeAsync(ImageData image, MemePreferences prefs, string? retryHint, CancellationToken ct = default);
    Task<AiMemeResult> RefineAsync(ImageData image, CaptionVariant source, RefineAction action, MemePreferences prefs, string? retryHint, CancellationToken ct = default);
}

public sealed class AiProviderOptions
{
    /// <summary>Полный URL chat-completions endpoint, например https://api.openai.com/v1/chat/completions.</summary>
    public string Endpoint { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    /// <summary>Ключ приходит из зашифрованного хранилища и никуда не логируется.</summary>
    public string ApiKey { get; set; } = string.Empty;
    public bool UseJsonResponseFormat { get; set; }
}

/// <summary>
/// OpenAI-совместимый клиент (POST chat/completions с image_url data URI).
/// Работает с любым провайдером того же формата, который поддерживает изображения в запросе.
/// </summary>
public sealed class OpenAiCompatibleAiProvider : IImageTextAiProvider
{
    private readonly HttpClient _http;
    private readonly AiProviderOptions _options;

    public OpenAiCompatibleAiProvider(HttpClient http, AiProviderOptions options)
    {
        _http = http ?? throw new ArgumentNullException(nameof(http));
        _options = options ?? throw new ArgumentNullException(nameof(options));
    }

    public Task<AiMemeResult> AnalyzeAsync(ImageData image, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
    {
        EnsureConfigured();
        var messages = new object[]
        {
            new Dictionary<string, object> { ["role"] = "system", ["content"] = PromptBuilder.BuildSystemPrompt(prefs, retryHint) },
            new Dictionary<string, object>
            {
                ["role"] = "user",
                ["content"] = new object[]
                {
                    new Dictionary<string, object> { ["type"] = "text", ["text"] = PromptBuilder.BuildAnalyzeUserPrompt() },
                    new Dictionary<string, object>
                    {
                        ["type"] = "image_url",
                        ["image_url"] = new Dictionary<string, object> { ["url"] = image.ToDataUri() },
                    },
                },
            },
        };
        return SendChatAsync(messages, ct);
    }

    public Task<AiMemeResult> RefineAsync(ImageData image, CaptionVariant source, RefineAction action, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
    {
        EnsureConfigured();
        var messages = new object[]
        {
            new Dictionary<string, object> { ["role"] = "system", ["content"] = PromptBuilder.BuildSystemPrompt(prefs, retryHint) },
            new Dictionary<string, object>
            {
                ["role"] = "user",
                ["content"] = new object[]
                {
                    new Dictionary<string, object> { ["type"] = "text", ["text"] = PromptBuilder.BuildRefineUserPrompt(source, action, prefs) },
                    new Dictionary<string, object>
                    {
                        ["type"] = "image_url",
                        ["image_url"] = new Dictionary<string, object> { ["url"] = image.ToDataUri() },
                    },
                },
            },
        };
        return SendChatAsync(messages, ct);
    }

    private void EnsureConfigured()
    {
        if (!Uri.TryCreate(_options.Endpoint, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            throw new AiNotConfiguredException(
                "AI не настроен: укажите корректный HTTPS-адрес сервиса (endpoint chat/completions) в Настройках.");
        if (string.IsNullOrWhiteSpace(_options.Model))
            throw new AiNotConfiguredException(
                "AI не настроен: укажите модель, которая поддерживает анализ изображений, в Настройках.");
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
            throw new AiNotConfiguredException(
                "AI не настроен: API-ключ пуст. Введите ключ в Настройках (он хранится зашифрованно средствами Windows). " +
                "Без ключа можно продолжать вручную: загрузить картинку, добавить текст и экспортировать PNG.");
    }

    private async Task<AiMemeResult> SendChatAsync(object[] messages, CancellationToken ct)
    {
        EnsureConfigured();

        var body = new Dictionary<string, object>
        {
            ["model"] = _options.Model.Trim(),
            ["messages"] = messages,
            ["temperature"] = 0.7,
        };
        if (_options.UseJsonResponseFormat)
            body["response_format"] = new Dictionary<string, object> { ["type"] = "json_object" };

        string json = JsonSerializer.Serialize(body);
        using var request = new HttpRequestMessage(HttpMethod.Post, _options.Endpoint.Trim());
        request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        if (!string.IsNullOrWhiteSpace(_options.ApiKey))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey.Trim());

        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            throw new AiProviderException(
                $"Не удалось связаться с AI-сервисом по адресу {_options.Endpoint}: {ex.Message}. " +
                "Проверьте адрес, модель и доступность сервиса в Настройках.", ex);
        }

        using (response)
        {
            string payload = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                string snippet = payload.Length > 300 ? payload[..300] : payload;
                string hint = response.StatusCode switch
                {
                    HttpStatusCode.Unauthorized => " Ключ отклонён или отсутствует — проверьте ключ в Настройках.",
                    HttpStatusCode.NotFound => " Такой endpoint или модель не найдены — проверьте адрес и название модели.",
                    HttpStatusCode.BadRequest => " Сервис отклонил запрос — возможно, выбранная модель не поддерживает изображения или JSON-формат.",
                    _ => string.Empty,
                };
                throw new AiProviderException(
                    $"AI-сервис вернул HTTP {(int)response.StatusCode} ({response.ReasonPhrase}).{hint} Ответ сервиса: {snippet}");
            }

            string? content = ExtractMessageContent(payload);
            if (string.IsNullOrWhiteSpace(content))
                throw new AiResponseInvalidException("AI-сервис вернул ответ без текста (choices[0].message.content пуст).");

            return AiResponseParser.Parse(content, isDemo: false);
        }
    }

    private static string? ExtractMessageContent(string payload)
    {
        try
        {
            using var doc = JsonDocument.Parse(payload);
            var root = doc.RootElement;
            if (root.TryGetProperty("choices", out var choices) && choices.ValueKind == JsonValueKind.Array && choices.GetArrayLength() > 0)
            {
                var first = choices[0];
                if (first.TryGetProperty("message", out var msg) && msg.TryGetProperty("content", out var content))
                {
                    if (content.ValueKind == JsonValueKind.String) return content.GetString();
                    if (content.ValueKind == JsonValueKind.Array)
                    {
                        var sb = new StringBuilder();
                        foreach (var part in content.EnumerateArray())
                        {
                            if (part.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String)
                                sb.Append(t.GetString());
                        }
                        return sb.ToString();
                    }
                }
            }
            // Некоторые сервисы возвращают сам JSON напрямую.
            if (root.TryGetProperty("candidates", out _)) return payload;
        }
        catch (JsonException)
        {
            // Ниже вернём null — вызывающий покажет понятную ошибку.
        }
        return null;
    }
}

/// <summary>
/// Демонстрационный mock. Видит только общие размеры картинки и честно возвращает
/// демо-данные с пометкой IsDemo: это НЕ настоящий анализ изображения.
/// Нужен для тестов и для ознакомления с интерфейсом без ключа.
/// </summary>
public sealed class MockAiProvider : IImageTextAiProvider
{
    public Task<AiMemeResult> AnalyzeAsync(ImageData image, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
    {
        var candidates = DemoCandidates();
        return Task.FromResult(new AiMemeResult
        {
            IsDemo = true,
            Analysis = new VisualAnalysis
            {
                Summary = "ДЕМО (mock): этот текст сгенерирован локальным mock-провайдером и не является анализом вашего изображения. " +
                          "Для настоящего анализа настройте AI в Настройки.",
                Objects = new List<string> { "(демо) mock изображение не анализирует" },
                Composition = "Демо-данные: композиция не определялась.",
                EmbeddedText = string.Empty,
                MemePotential = "Демо: потенциальные углы показаны на синтетических примерах ниже.",
                Warnings = new List<string> { "Демо-режим mock-провайдера: не настоящий AI-анализ." },
            },
            Candidates = candidates,
            Top5 = new List<CaptionVariant>(candidates),
            Warnings = new List<string> { "ДЕМО: mock-провайдер не анализирует изображение и не генерирует настоящие подписи." },
        });
    }

    public Task<AiMemeResult> RefineAsync(ImageData image, CaptionVariant source, RefineAction action, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
    {
        string baseText = source.FullText;
        var refined = action switch
        {
            RefineAction.Shorter => Shorten(baseText),
            RefineAction.MoreAbsurd => baseText + " (демо: ещё абсурднее)",
            RefineAction.MoreLife => "В обычной жизни: " + LowerFirst(baseText),
            RefineAction.LessTemplate => "Не по шаблону: " + LowerFirst(baseText),
            _ => "Другой угол (демо): " + LowerFirst(baseText),
        };
        var variant = new CaptionVariant
        {
            TopText = refined,
            BottomText = string.Empty,
            ComedyFormat = "узнаваемая ситуация",
            Style = "жизненно",
            JudgeNote = "Демо-вариант mock-доработки.",
            PlacementNote = "Демо-подсказка: текст сверху и снизу кадра.",
            IsDemo = true,
            Scores = new CaptionScores { Relevance = 20, Clarity = 18, Punch = 16, Specificity = 12, Freshness = 12, Brevity = 5 },
        };
        return Task.FromResult(new AiMemeResult
        {
            IsDemo = true,
            Analysis = new VisualAnalysis { Summary = "ДЕМО (mock): доработка выполнена локально, без AI." },
            Candidates = DemoCandidates().Prepend(variant).ToList(),
            Top5 = DemoCandidates().Prepend(variant).ToList(),
            Warnings = new List<string> { "ДЕМО: mock-провайдер не анализирует изображение." },
        });
    }

    private static string LowerFirst(string s) =>
        string.IsNullOrEmpty(s) ? s : char.ToLowerInvariant(s[0]) + s[1..];

    private static string Shorten(string s)
    {
        if (s.Length <= 40) return s;
        var cut = s[..40];
        int lastSpace = cut.LastIndexOf(' ');
        return (lastSpace > 10 ? cut[..lastSpace] : cut).TrimEnd('.', ',', '!', '?') + "…";
    }

    private static List<CaptionVariant> DemoCandidates()
    {
        (string Top, string Bottom, string Format, string Style, int Total)[] data =
        {
            ("Когда хотел продуктивный день,", "а получилось «ещё пять минут»", "узнаваемая ситуация", "жизненно", 84),
            ("Ожидание: собран и готов", "Реальность: смотрю в потолок", "ожидание против реальности", "самоиронично", 81),
            ("План был идеальным", "Потом пришёл вторник", "контраст", "сухо", 78),
            ("Внутренний диалог:", "«Начну завтра» — «Какое завтра?»", "внутренний монолог", "самоиронично", 76),
            ("— Всё под контролем?", "— Конечно. (нет)", "диалог", "саркастично", 74),
            ("Просто скажи «понял»", "и тема закроется сама", "узнаваемая ситуация", "сухо", 71),
            ("Мой мозг в 3 часа ночи:", "перечисляет все мои решения с 2015 года", "абсурдное преувеличение", "абсурдно", 73),
            ("Сначала было легко", "потом началось «ещё чуть-чуть»", "контраст", "жизненно", 69),
            ("Я не прокрастинирую", "я просто жду идеального момента уже неделю", "внутренний монолог", "самоиронично", 70),
            ("Гениальный план:", "ничего не делать и надеяться", "абсурдное преувеличение", "абсурдно", 66),
            ("Когда задача одна,", "а отвлекающих вкладок — двенадцать", "узнаваемая ситуация", "жизненно", 67),
            ("Всё идёт по плану.", "Плана не было, но звучит уверенно", "контраст", "саркастично", 64),
        };

        var list = new List<CaptionVariant>();
        foreach (var d in data)
        {
            var scores = new CaptionScores
            {
                Relevance = Math.Min(25, d.Total / 4 + 4),
                Clarity = Math.Min(20, d.Total / 5),
                Punch = Math.Min(20, d.Total / 5),
                Specificity = Math.Min(15, d.Total / 7),
                Freshness = Math.Min(15, d.Total / 8),
                Brevity = 5,
            };
            // Нормализуем к целевой сумме для наглядного демо.
            while (scores.Total < d.Total && scores.Clarity < 20) scores.Clarity++;
            while (scores.Total < d.Total && scores.Punch < 20) scores.Punch++;
            while (scores.Total < d.Total && scores.Relevance < 25) scores.Relevance++;
            while (scores.Total > d.Total && scores.Clarity > 0) scores.Clarity--;

            list.Add(new CaptionVariant
            {
                TopText = d.Top,
                BottomText = d.Bottom,
                ComedyFormat = d.Format,
                Style = d.Style,
                Scores = scores,
                JudgeNote = "Демо-оценка mock-провайдера (не настоящий анализ).",
                PlacementNote = "Демо: верхняя строка сверху, нижняя — над нижней безопасной зоной.",
                IsDemo = true,
            });
        }
        return list;
    }
}
