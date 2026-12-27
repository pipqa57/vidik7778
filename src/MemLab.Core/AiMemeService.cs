namespace MemLab.Core;

/// <summary>
/// Оркестрация: один вызов провайдера (роли — этапы в промпте), при битом JSON —
/// ровно одна повторная попытка с указанием ошибки, затем локальный Comedy Judge.
/// </summary>
public sealed class AiMemeService
{
    private readonly IImageTextAiProvider? _provider;

    public AiMemeService(IImageTextAiProvider? provider) => _provider = provider;

    public bool IsConfigured => _provider is not null;

    public const string NotConfiguredMessage =
        "AI не настроен. Откройте «Настройки» и укажите адрес сервиса, модель, поддерживающую изображения, и API-ключ " +
        "(ключ хранится зашифрованно средствами Windows). Либо включите демонстрационный mock-режим — " +
        "но помните, что его результат не является настоящим анализом. " +
        "Без AI приложение также работает вручную: загрузите картинку, введите текст в редакторе и экспортируйте PNG.";

    public async Task<AiMemeResult> AnalyzeAsync(ImageData image, MemePreferences prefs, CancellationToken ct = default)
    {
        var provider = RequireProvider();
        AiMemeResult raw;
        try
        {
            raw = await provider.AnalyzeAsync(image, prefs, null, ct).ConfigureAwait(false);
        }
        catch (AiResponseInvalidException firstError)
        {
            string hint = $"Предыдущий ответ не прошёл проверку: {firstError.Message} Верни только валидный JSON по схеме.";
            try
            {
                raw = await provider.AnalyzeAsync(image, prefs, hint, ct).ConfigureAwait(false);
            }
            catch (AiResponseInvalidException secondError)
            {
                throw new AiProviderException(
                    $"Модель дважды вернула некорректный JSON, поэтому результат показать нельзя. " +
                    $"Подробности: {secondError.Message} Попробуйте ещё раз, другую модель или включите в настройках «требовать JSON-формат», если сервис это поддерживает.",
                    secondError);
            }
        }

        return ApplyJudge(raw, prefs);
    }

    public async Task<AiMemeResult> RefineAsync(
        ImageData image, CaptionVariant source, RefineAction action, MemePreferences prefs, CancellationToken ct = default)
    {
        var provider = RequireProvider();
        AiMemeResult raw;
        try
        {
            raw = await provider.RefineAsync(image, source, action, prefs, null, ct).ConfigureAwait(false);
        }
        catch (AiResponseInvalidException firstError)
        {
            string hint = $"Предыдущий ответ не прошёл проверку: {firstError.Message} Верни только валидный JSON по схеме.";
            try
            {
                raw = await provider.RefineAsync(image, source, action, prefs, hint, ct).ConfigureAwait(false);
            }
            catch (AiResponseInvalidException secondError)
            {
                throw new AiProviderException(
                    $"Модель дважды вернула некорректный JSON при доработке. Подробности: {secondError.Message}", secondError);
            }
        }

        return ApplyJudge(raw);
    }

    private static AiMemeResult ApplyJudge(AiMemeResult raw)
    {
        var prefs = new MemePreferences(); // фильтры слов/тем применяются вызывающим через перегрузку ниже при необходимости
        return ApplyJudge(raw, prefs);
    }

    internal static AiMemeResult ApplyJudge(AiMemeResult raw, MemePreferences prefs)
    {
        var outcome = CaptionJudge.Judge(raw.Candidates, prefs);
        raw.Candidates = outcome.Filtered;
        raw.Top5 = outcome.Top5;
        raw.WeakResult = outcome.WeakResult;
        raw.WeakReason = outcome.WeakReason;
        if (outcome.WeakResult && !string.IsNullOrWhiteSpace(outcome.WeakReason))
            raw.Warnings.Add(outcome.WeakReason);
        return raw;
    }

    private IImageTextAiProvider RequireProvider() =>
        _provider ?? throw new AiNotConfiguredException(NotConfiguredMessage);
}

/// <summary>Удобные фабрики, которыми пользуется приложение и тесты.</summary>
public static class AiMemeServiceFactory
{
    public static AiMemeService CreateOpenAiCompatible(
        string endpoint, string model, string apiKey, bool useJsonResponseFormat, HttpClient? http = null)
    {
        var client = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(180) };
        var provider = new OpenAiCompatibleAiProvider(client, new AiProviderOptions
        {
            Endpoint = endpoint,
            Model = model,
            ApiKey = apiKey,
            UseJsonResponseFormat = useJsonResponseFormat,
        });
        return new AiMemeService(provider);
    }

    public static AiMemeService CreateMock() => new(new MockAiProvider());
    public static AiMemeService CreateUnconfigured() => new(null);
}
