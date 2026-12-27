using System.Net;
using System.Text.Json;

namespace MemLab.Core;

public sealed class PinterestNotConfiguredException : Exception
{
    public PinterestNotConfiguredException(string message) : base(message) { }
}

public sealed class PinterestApiException : Exception
{
    public HttpStatusCode? StatusCode { get; }
    public PinterestApiException(string message, HttpStatusCode? status = null) : base(message) => StatusCode = status;
}

/// <summary>Пин из официального ответа Pinterest API. Права на картинку всегда Unknown.</summary>
public sealed record PinterestPin(
    string Id,
    string Title,
    string Link,
    string ImageUrl,
    int Width,
    int Height,
    string AltText);

public interface IPinterestSearchProvider
{
    Task<IReadOnlyList<PinterestPin>> SearchAsync(string term, string countryCode, int limit, CancellationToken ct = default);
}

/// <summary>
/// Официальный клиент Pinterest Developer Platform (API v5).
///
/// Проверено по официальной документации в декабре 2026 года:
/// GET https://api.pinterest.com/v5/search/partner/pins — «top 10 Pins by a given
/// search term», endpoint в бета-версии и «not available to all apps», требует
/// OAuth 2.0 с правами boards:read и pins:read, обязательные параметры term и
/// country_code (поддерживаются только AU, CA, GB, IE, NZ, US), limit 1..50.
///
/// Никакого парсинга страниц, скрытых API и обхода авторизации здесь нет:
/// без валидного токена приложения, одобренного Pinterest для этого beta-endpoint,
/// метод честно возвращает ошибку настройки/доступа.
/// </summary>
public sealed class OfficialPinterestSearchProvider : IPinterestSearchProvider
{
    public const string PartnerSearchUrl = "https://api.pinterest.com/v5/search/partner/pins";
    public static readonly string[] SupportedCountryCodes = { "AU", "CA", "GB", "IE", "NZ", "US" };

    private readonly HttpClient _http;
    private readonly Func<string?> _accessTokenProvider;
    private readonly string _baseUrl;

    public OfficialPinterestSearchProvider(
        HttpClient http, Func<string?> accessTokenProvider, string baseUrl = PartnerSearchUrl)
    {
        _http = http ?? throw new ArgumentNullException(nameof(http));
        _accessTokenProvider = accessTokenProvider ?? throw new ArgumentNullException(nameof(accessTokenProvider));
        _baseUrl = baseUrl;
    }

    public async Task<IReadOnlyList<PinterestPin>> SearchAsync(
        string term, string countryCode, int limit, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(term))
            throw new ArgumentException("Введите поисковый запрос для Pinterest.", nameof(term));

        string country = (countryCode ?? string.Empty).Trim().ToUpperInvariant();
        if (!SupportedCountryCodes.Contains(country))
            throw new ArgumentException(
                $"Официальный поиск Pinterest поддерживает только страны: {string.Join(", ", SupportedCountryCodes)}. " +
                $"Код «{countryCode}» для этого endpoint недоступен.", nameof(countryCode));

        string? token = _accessTokenProvider()?.Trim();
        if (string.IsNullOrWhiteSpace(token))
            throw new PinterestNotConfiguredException(
                "Pinterest не настроен: нет OAuth-токена доступа. Зарегистрируйте приложение в Pinterest Developer Platform, " +
                "получите доступ к beta-endpoint /search/partner/pins с правами pins:read и boards:read и укажите токен в Настройки → Pinterest. " +
                "Локальная загрузка изображений при этом работает полностью.");

        limit = Math.Clamp(limit, 1, 50);
        string url = $"{_baseUrl}?term={Uri.EscapeDataString(term.Trim())}&country_code={country}&limit={limit}";

        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
        request.Headers.Accept.ParseAdd("application/json");

        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            throw new PinterestApiException(
                $"Не удалось связаться с официальным API Pinterest: {ex.Message}. Проверьте сеть и повторите попытку.", null);
        }

        using (response)
        {
            string payload = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                throw MapError(response.StatusCode, payload);
            return ParsePins(payload);
        }
    }

    private static PinterestApiException MapError(HttpStatusCode status, string payload)
    {
        string snippet = payload.Length > 400 ? payload[..400] : payload;
        return status switch
        {
            HttpStatusCode.Unauthorized => new PinterestApiException(
                "Pinterest отклонил токен (401): токен истёк или недействителен. Получите новый OAuth-токен для вашего приложения " +
                "и обновите его в Настройках. Ответ: " + snippet, status),
            HttpStatusCode.Forbidden => new PinterestApiException(
                "Pinterest вернул 403: официальный endpoint партнёрского поиска (/search/partner/pins) сейчас в бета-версии " +
                "и доступен не всем приложениям, либо у токена нет прав pins:read/boards:read. Это ограничение доступа Pinterest, " +
                "а не поломка приложения: запросите доступ к beta-endpoint у Pinterest или используйте локальную загрузку. Ответ: " + snippet, status),
            HttpStatusCode.TooManyRequests => new PinterestApiException(
                "Pinterest ограничил частоту запросов (429). Подождите немного и попробуйте снова. Ответ: " + snippet, status),
            HttpStatusCode.NotFound => new PinterestApiException(
                "Pinterest вернул 404 для endpoint поиска. Убедитесь, что приложению открыт доступ к официальному API v5. Ответ: " + snippet, status),
            _ => new PinterestApiException(
                $"Официальный API Pinterest вернул HTTP {(int)status}: {snippet}", status),
        };
    }

    public static IReadOnlyList<PinterestPin> ParsePins(string payload)
    {
        JsonDocument doc;
        try { doc = JsonDocument.Parse(payload); }
        catch (JsonException ex)
        {
            throw new PinterestApiException($"Официальный API Pinterest вернул некорректный JSON: {ex.Message}");
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (!root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
                return Array.Empty<PinterestPin>();

            var pins = new List<PinterestPin>();
            foreach (var pin in items.EnumerateArray())
            {
                string id = GetString(pin, "id");
                string title = GetString(pin, "title");
                string link = GetString(pin, "link");
                string alt = GetString(pin, "alt_text");
                string imageUrl = string.Empty;
                int w = 0, h = 0;

                if (pin.TryGetProperty("media", out var media) &&
                    media.TryGetProperty("images", out var images) &&
                    images.ValueKind == JsonValueKind.Object)
                {
                    foreach (var key in new[] { "600x", "1200x", "400x300", "150x150" })
                    {
                        if (images.TryGetProperty(key, out var img))
                        {
                            imageUrl = GetString(img, "url");
                            w = GetInt(img, "width");
                            h = GetInt(img, "height");
                            if (!string.IsNullOrWhiteSpace(imageUrl)) break;
                        }
                    }
                    if (string.IsNullOrWhiteSpace(imageUrl))
                    {
                        foreach (var prop in images.EnumerateObject())
                        {
                            imageUrl = GetString(prop.Value, "url");
                            w = GetInt(prop.Value, "width");
                            h = GetInt(prop.Value, "height");
                            if (!string.IsNullOrWhiteSpace(imageUrl)) break;
                        }
                    }
                }

                if (string.IsNullOrWhiteSpace(imageUrl)) continue;
                pins.Add(new PinterestPin(id, title, link, imageUrl, w, h, alt));
            }
            return pins;
        }
    }

    private static string GetString(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? (el.GetString() ?? string.Empty)
            : string.Empty;

    private static int GetInt(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) ? v : 0;
}
