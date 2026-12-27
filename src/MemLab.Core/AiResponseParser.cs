using System.Text.Json;

namespace MemLab.Core;

public sealed class AiResponseInvalidException : Exception
{
    public AiResponseInvalidException(string message) : base(message) { }
}

/// <summary>
/// Разбор и валидация структурированного JSON от модели. Любое отклонение —
/// понятное исключение, по которому сервис сделает ровно одну повторную попытку.
/// </summary>
public static class AiResponseParser
{
    /// <summary>Сколько черновиков требуем минимум, чтобы ответ считался валидным для показа.</summary>
    public const int MinCandidates = 5;
    /// <summary>Сколько черновиков просим у модели по заданию.</summary>
    public const int RequestedCandidates = 12;

    public static AiMemeResult Parse(string? rawContent, bool isDemo = false)
    {
        var json = ExtractJson(rawContent);
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(json);
        }
        catch (JsonException ex)
        {
            throw new AiResponseInvalidException($"Ответ модели не является корректным JSON: {ex.Message}");
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                throw new AiResponseInvalidException("Корень JSON должен быть объектом.");

            if (!root.TryGetProperty("analysis", out var analysisEl) || analysisEl.ValueKind != JsonValueKind.Object)
                throw new AiResponseInvalidException("В JSON отсутствует объект analysis.");

            var analysis = new VisualAnalysis
            {
                Summary = GetString(analysisEl, "summary"),
                Objects = GetStringList(analysisEl, "objects"),
                Expressions = GetStringList(analysisEl, "expressions"),
                Actions = GetStringList(analysisEl, "actions"),
                Composition = GetString(analysisEl, "composition"),
                EmbeddedText = GetString(analysisEl, "embeddedText"),
                MemePotential = GetString(analysisEl, "memePotential"),
                Warnings = GetStringList(analysisEl, "warnings"),
            };
            if (string.IsNullOrWhiteSpace(analysis.Summary))
                throw new AiResponseInvalidException("В analysis пустое поле summary.");

            if (!root.TryGetProperty("candidates", out var candEl) || candEl.ValueKind != JsonValueKind.Array)
                throw new AiResponseInvalidException("В JSON отсутствует массив candidates.");

            var candidates = new List<CaptionVariant>();
            foreach (var item in candEl.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                var c = new CaptionVariant
                {
                    TopText = GetString(item, "topText"),
                    BottomText = GetString(item, "bottomText"),
                    ComedyFormat = DefaultIfEmpty(GetString(item, "format"), "узнаваемая ситуация"),
                    Style = DefaultIfEmpty(GetString(item, "style"), "жизненно"),
                    JudgeNote = GetString(item, "judgeNote"),
                    PlacementNote = GetString(item, "placementNote"),
                    IsDemo = isDemo,
                };
                if (item.TryGetProperty("scores", out var s) && s.ValueKind == JsonValueKind.Object)
                {
                    c.Scores.Relevance = GetInt(s, "relevance");
                    c.Scores.Clarity = GetInt(s, "clarity");
                    c.Scores.Punch = GetInt(s, "punch");
                    c.Scores.Specificity = GetInt(s, "specificity");
                    c.Scores.Freshness = GetInt(s, "freshness");
                    c.Scores.Brevity = GetInt(s, "brevity");
                }
                c.Scores.ClampAll();
                candidates.Add(c);
            }

            if (candidates.Count < MinCandidates)
                throw new AiResponseInvalidException(
                    $"Модель вернула слишком мало черновиков: {candidates.Count} (нужно минимум {MinCandidates}, запрашивалось {RequestedCandidates}).");

            var warnings = root.TryGetProperty("warnings", out var wEl) && wEl.ValueKind == JsonValueKind.Array
                ? GetStringList(root, "warnings")
                : new List<string>();
            if (candidates.Count < RequestedCandidates)
                warnings.Add($"Модель вернула {candidates.Count} черновиков вместо запрошенных {RequestedCandidates}. " +
                             "Отбор судьи выполнен по доступным вариантам.");

            return new AiMemeResult
            {
                Analysis = analysis,
                Candidates = candidates,
                Top5 = new List<CaptionVariant>(candidates), // сервис заменит после локального судьи
                Warnings = warnings,
                IsDemo = isDemo,
            };
        }
    }

    /// <summary>Вынимает JSON из возможного markdown-блока ```json … ``` или окружающего текста.</summary>
    public static string ExtractJson(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            throw new AiResponseInvalidException("Модель вернула пустой ответ.");

        var text = raw.Trim();
        if (text.StartsWith("```", StringComparison.Ordinal))
        {
            var firstNewline = text.IndexOf('\n');
            if (firstNewline >= 0) text = text[(firstNewline + 1)..];
            if (text.EndsWith("```", StringComparison.Ordinal)) text = text[..^3];
            text = text.Trim();
        }

        int start = text.IndexOf('{');
        int end = text.LastIndexOf('}');
        if (start < 0 || end < 0 || end <= start)
            throw new AiResponseInvalidException("Ответ модели не содержит JSON-объект.");
        return text[start..(end + 1)];
    }

    private static string GetString(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? (el.GetString() ?? string.Empty).Trim()
            : string.Empty;

    private static int GetInt(JsonElement obj, string name)
    {
        if (!obj.TryGetProperty(name, out var el)) return 0;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v)) return v;
        if (el.ValueKind == JsonValueKind.String && int.TryParse(el.GetString(), out var s)) return s;
        return 0;
    }

    private static List<string> GetStringList(JsonElement obj, string name)
    {
        var list = new List<string>();
        if (!obj.TryGetProperty(name, out var el) || el.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in el.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String)
            {
                var v = item.GetString()?.Trim();
                if (!string.IsNullOrEmpty(v)) list.Add(v);
            }
        }
        return list;
    }

    private static string DefaultIfEmpty(string value, string fallback) =>
        string.IsNullOrWhiteSpace(value) ? fallback : value;
}
