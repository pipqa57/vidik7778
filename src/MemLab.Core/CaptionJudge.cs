namespace MemLab.Core;

/// <summary>Итог локального отбора (Comedy Judge + Safety-фильтры на стороне приложения).</summary>
public sealed class AiJudgeOutcome
{
    public List<CaptionVariant> Filtered { get; set; } = new();
    public List<CaptionVariant> Top5 { get; set; } = new();
    public bool WeakResult { get; set; }
    public string? WeakReason { get; set; }
}

/// <summary>
/// Comedy Judge и Safety &amp; Rights Reviewer как детерминированные локальные правила.
/// Модель может предложить черновики, но финальный отбор, дедупликация и отсечение
/// слабых/шаблонных вариантов выполняются здесь прозрачно и проверяемо тестами.
/// </summary>
public static class CaptionJudge
{
    /// <summary>Порог «лучший вариант слишком слабый» (из 100 редакторских баллов).</summary>
    public const int WeakTotalThreshold = 55;
    /// <summary>Порог сходства по Жаккару, выше которого варианты считаются почти одинаковыми.</summary>
    public const double NearDuplicateSimilarity = 0.62;
    public const int MaxCaptionLength = 160;

    private static readonly HashSet<string> StopWords = new(StringComparer.Ordinal)
    {
        "когда", "если", "ты", "он", "она", "они", "это", "как", "а", "и", "в", "на", "не", "что",
        "все", "всё", "но", "у", "с", "по", "за", "из", "от", "до", "же", "бы", "ли", "там", "тут",
    };

    /// <summary>Применяет фильтры, сортирует по суммарной оценке и жадно выбирает 5 различающихся вариантов.</summary>
    public static AiJudgeOutcome Judge(IReadOnlyList<CaptionVariant> candidates, MemePreferences prefs)
    {
        prefs ??= new MemePreferences();
        var filtered = new List<CaptionVariant>();

        foreach (var c in candidates)
        {
            c.Scores.ClampAll();
            var text = c.FullText.Trim();
            if (text.Length == 0) continue;
            if (text.Length > MaxCaptionLength) continue;

            // POV как шаблонный заход убираем локально.
            if (StartsWithWord(text, "pov")) continue;

            // Запрещённые пользователем слова и темы.
            var lower = text.ToLowerInvariant();
            if (prefs.AvoidWordList.Any(w => lower.Contains(w.ToLowerInvariant()))) continue;
            if (prefs.AvoidTopicList.Any(t => lower.Contains(t.ToLowerInvariant()))) continue;

            // Длинным текстам честно снижаем «краткость».
            if (text.Length > 110)
                c.Scores.Brevity = Math.Min(c.Scores.Brevity, 2);

            filtered.Add(c);
        }

        var sorted = filtered.OrderByDescending(c => c.Scores.Total).ToList();

        var top = new List<CaptionVariant>();
        bool alreadyUsedWhen = false;

        // Первый проход: различающиеся варианты, не более одного с «Когда …».
        foreach (var c in sorted)
        {
            if (top.Count >= 5) break;
            bool startsWhen = StartsWithWord(c.FullText, "когда");
            if (startsWhen && alreadyUsedWhen) continue;
            if (top.Any(p => Similarity(p.FullText, c.FullText) >= NearDuplicateSimilarity)) continue;
            top.Add(c);
            if (startsWhen) alreadyUsedWhen = true;
        }

        // Второй проход: если разнообразных не хватило, добираем лучшими оставшимися.
        if (top.Count < 5)
        {
            foreach (var c in sorted)
            {
                if (top.Count >= 5) break;
                if (top.Contains(c)) continue;
                bool startsWhen = StartsWithWord(c.FullText, "когда");
                if (startsWhen && alreadyUsedWhen) continue;
                top.Add(c);
                if (startsWhen) alreadyUsedWhen = true;
            }
        }

        var outcome = new AiJudgeOutcome { Filtered = filtered, Top5 = top };

        if (filtered.Count == 0)
        {
            outcome.WeakResult = true;
            outcome.WeakReason = "После проверки не осталось ни одного подходящего варианта: " +
                                 "тексты пустые, слишком длинные, содержат запрещённые вами слова/темы или шаблонный заход POV. " +
                                 "Попробуйте другую картинку, смягчите фильтры или уточните тему и стиль.";
        }
        else
        {
            var best = sorted[0];
            if (best.Scores.Total < WeakTotalThreshold)
            {
                outcome.WeakResult = true;
                outcome.WeakReason = $"Даже лучший вариант набрал только {best.Scores.Total} из 100 редакторских баллов. " +
                                     "Скорее всего, на этой картинке мало комедийного материала. Показываем варианты как черновики, " +
                                     "но рекомендуем другую картинку или другой угол (например, абсурд вместо жизненной ситуации).";
            }
            else if (best.Scores.Relevance < 12)
            {
                outcome.WeakResult = true;
                outcome.WeakReason = $"Лучший вариант слабо связан с изображением (связь {best.Scores.Relevance}/25). " +
                                     "Такие подписи можно натянуть на любую картинку. Попробуйте другое изображение или попросите «другой угол».";
            }
        }

        return outcome;
    }

    public static bool StartsWithWord(string text, string word)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        var trimmed = text.Trim().TrimStart('«', '"', '\'', '—', '-', ' ').ToLowerInvariant();
        if (!trimmed.StartsWith(word, StringComparison.Ordinal)) return false;
        int after = word.Length;
        return trimmed.Length == after || !char.IsLetterOrDigit(trimmed[after]);
    }

    public static HashSet<string> Tokenize(string text)
    {
        var tokens = new HashSet<string>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(text)) return tokens;
        var lower = text.ToLowerInvariant();
        var chars = lower.Select(ch => char.IsLetterOrDigit(ch) ? ch : ' ').ToArray();
        foreach (var part in new string(chars).Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            if (part.Length < 2) continue;
            if (StopWords.Contains(part)) continue;
            tokens.Add(part);
        }
        return tokens;
    }

    /// <summary>Коэффициент Жаккара по значимым словам (0..1).</summary>
    public static double Similarity(string a, string b)
    {
        var ta = Tokenize(a);
        var tb = Tokenize(b);
        if (ta.Count == 0 && tb.Count == 0) return 1.0;
        if (ta.Count == 0 || tb.Count == 0) return 0.0;
        int inter = ta.Intersect(tb).Count();
        int union = ta.Union(tb).Count();
        return union == 0 ? 0.0 : (double)inter / union;
    }
}
