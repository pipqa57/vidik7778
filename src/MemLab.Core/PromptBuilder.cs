using System.Text;

namespace MemLab.Core;

/// <summary>
/// Строитель промптов. Роли из задания реализованы как последовательные этапы
/// одного структурированного запроса (Image Scout → Visual Analyst → Meme Strategist →
/// Caption Writers → Comedy Judge → Safety &amp; Rights Reviewer → TikTok Editor):
/// модель возвращает анализ, не менее 12 черновиков и оценки; после этого локальный
/// Comedy Judge в приложении повторно отбирает 5 различающихся вариантов. Независимость
/// отдельных агентов не имитируется. Внутренние рассуждения модели не запрашиваются и не показываются.
/// </summary>
public static class PromptBuilder
{
    public const string JsonSchemaExample =
        """
        {
          "analysis": {
            "summary": "что видно на изображении, 1-3 предложения",
            "objects": ["объект 1", "объект 2"],
            "expressions": ["выражение/эмоция, только если реально видно"],
            "actions": ["действие, только если реально видно"],
            "composition": "как устроен кадр: крупный план, центр/край, пустое место для текста",
            "embeddedText": "текст, уже встроенный в картинку, или пустая строка",
            "memePotential": "что в картинке может дать шутку, честно и без натяжек",
            "warnings": ["предупреждения: например, на фото человек — не угадывать личность"]
          },
          "candidates": [
            {
              "topText": "верхняя строка мема или пустая строка",
              "bottomText": "нижняя строка мема или пустая строка",
              "format": "узнаваемая ситуация | контраст | ожидание против реальности | внутренний монолог | диалог | абсурдное преувеличение",
              "style": "жизненно | сухо | самоиронично | абсурдно | саркастично",
              "scores": { "relevance": 0, "clarity": 0, "punch": 0, "specificity": 0, "freshness": 0, "brevity": 0 },
              "judgeNote": "одно короткое объяснение, почему вариант сильный или слабый",
              "placementNote": "куда поставить текст в вертикальном кадре и почему"
            }
          ],
          "warnings": ["общие предупреждения"]
        }
        """;

    public static string BuildSystemPrompt(MemePreferences prefs, string? retryHint = null)
    {
        prefs ??= new MemePreferences();
        var sb = new StringBuilder();

        sb.AppendLine("Ты — редакция русскоязычных коротких мемов внутри приложения «МемЛаб». Работай строго в несколько этапов и верни только JSON по схеме ниже, без пояснений вне JSON.");
        sb.AppendLine();
        sb.AppendLine("ЭТАП 1. Image Scout: оцени изображение как кандидат на мем. Если комедийного материала честно мало, так и скажи в analysis.memePotential и warning, не выдумывайstrong повод.");
        sb.AppendLine("ЭТАП 2. Visual Analyst: описывай ТОЛЬКО то, что реально видно: объекты, мимику, действия, композицию и встроенный текст. Запрещено угадывать личности, имена, характер, здоровье, профессии, отношения и реальные обстоятельства людей на фото.");
        sb.AppendLine("ЭТАП 3. Meme Strategist: придумай разные комедийные углы: узнаваемая ситуация, контраст, ожидание против реальности, внутренний монолог, диалог, абсурдное преувеличение. Минимум 4 разных формата среди черновиков.");
        sb.AppendLine("ЭТАП 4. Caption Writers: напиши НЕ МЕНЕЕ 12 черновиков в разных стилях (жизненно, сухо, самоиронично, абсурдно, саркастично), с учётом настроек пользователя ниже.");
        sb.AppendLine("ЭТАП 5. Comedy Judge: оцени каждый черновик по шкале: связь с изображением 0-25, понятность с первого прочтения 0-20, сила финальной мысли 0-20, конкретность и узнаваемость 0-15, свежесть формулировки 0-15, краткость 0-5. Отбракуюй слабые, затянутые, шаблонные и похожие друг на друга варианты в judgeNote; сами черновики всё равно верни все — финальный отбор сделает приложение.");
        sb.AppendLine("ЭТАП 6. Safety & Rights Reviewer: шутка не должна травить конкретного человека, унижать по защищённым признакам или стереотипам, не угадывать личность людей. Не утверждай ничего о правах на изображение. Подозрительные варианты убери из candidates и упомяни в warnings.");
        sb.AppendLine("ЭТАП 7. TikTok Editor: для каждого варианта заполни placementNote — где лучше строка в вертикальном кадре 9:16. НЕ выдумывай актуальные тренды, звуки, хештеги и алгоритмы платформы: проверенных данных у тебя нет.");
        sb.AppendLine();
        sb.AppendLine("ТРЕБОВАНИЯ К ПОДПИСЯМ:");
        sb.AppendLine("- Естественный разговорный русский язык. Обычно одна-две короткие строки (topText и/или bottomText).");
        sb.AppendLine("- Шутка понятна без длинного объяснения и подходит именно к этому изображению, а не к любой картинке.");
        sb.AppendLine("- Не начинай все варианты со слова «Когда». Не используй POV, модный сленг и избитые шаблоны без причины.");
        sb.AppendLine("- Варианты должны действительно отличаться по смыслу и формулировке, а не быть перестановкой одних слов.");
        sb.AppendLine("- Не обещай вирусность и не ставь «вероятность успеха»: оценки — только редакторская шкала выше.");
        sb.AppendLine();
        sb.AppendLine("НАСТРОЙКИ ПОЛЬЗОВАТЕЛЯ:");
        sb.AppendLine($"- Тема/ниша: {OrDash(prefs.Topic)}");
        sb.AppendLine($"- Аудитория: {OrDash(prefs.Audience)}");
        sb.AppendLine($"- Основной стиль юмора: {OrDash(prefs.HumorStyle)}");
        sb.AppendLine($"- Уровень дерзости: {prefs.BoldnessLabelRu} (0 мягко, 1 обычно, 2 дерзко, 3 очень дерзко)");
        sb.AppendLine($"- Желаемая длина: {OrDash(prefs.DesiredLength)}");
        if (prefs.AvoidTopicList.Count > 0) sb.AppendLine($"- Избегай тем: {string.Join(", ", prefs.AvoidTopicList)}");
        if (prefs.AvoidWordList.Count > 0) sb.AppendLine($"- Никогда не используй слова: {string.Join(", ", prefs.AvoidWordList)}");
        sb.AppendLine();
        sb.AppendLine("ФОРМАТ ОТВЕТА — только JSON по этой схеме (ключи scores — целые числа в указанных диапазонах):");
        sb.AppendLine(JsonSchemaExample);

        if (!string.IsNullOrWhiteSpace(retryHint))
        {
            sb.AppendLine();
            sb.AppendLine("ИСПРАВЛЕНИЕ ПОВТОРНОГО ЗАПРОСА:");
            sb.AppendLine(retryHint);
            sb.AppendLine("Верни только валидный JSON по схеме выше.");
        }

        return sb.ToString();
    }

    public static string BuildRefineUserPrompt(CaptionVariant source, RefineAction action, MemePreferences prefs)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Возьми исходный вариант мема и переделай его по команде редактора. Изображение прикреплено к этому сообщению; в analysis кратко опиши, что видно, только если это помогает новым вариантам.");
        sb.AppendLine($"Команда: «{action.RussianLabel()}». Инструкция: {action.Instruction()}");
        sb.AppendLine($"Исходный вариант: верх={Quote(source.TopText)}; низ={Quote(source.BottomText)}; формат={OrDash(source.ComedyFormat)}; стиль={OrDash(source.Style)}.");
        sb.AppendLine("Верни не менее 12 новых черновиков минимум в 4 форматах, все — значительно лучше и свежее исходного, с оценками по той же шкале. Не повторяй исходную формулировку без изменений.");
        sb.AppendLine($"Настройки: тема={OrDash(prefs.Topic)}, стиль={OrDash(prefs.HumorStyle)}, длина={OrDash(prefs.DesiredLength)}.");
        if (prefs.AvoidWordList.Count > 0) sb.AppendLine($"Запрещённые слова: {string.Join(", ", prefs.AvoidWordList)}.");
        sb.AppendLine("Ответ — только JSON по схеме из системного промпта.");
        return sb.ToString();
    }

    public static string BuildAnalyzeUserPrompt()
        => "Проанализируй прикреплённое изображение по этапам из системного промпта и верни JSON: анализ видимого + не менее 12 черновиков подписей в разных форматах и стилях с редакторскими оценками.";

    private static string OrDash(string? s) => string.IsNullOrWhiteSpace(s) ? "не задано" : s.Trim();
    private static string Quote(string? s) => string.IsNullOrWhiteSpace(s) ? "(пусто)" : $"«{s.Trim()}»";
}
