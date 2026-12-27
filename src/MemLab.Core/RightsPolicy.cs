namespace MemLab.Core;

/// <summary>Политика прав: неизвестное не становится «разрешено» само по себе.</summary>
public static class RightsPolicy
{
    public readonly record struct Evaluation(bool Allowed, bool NeedsConfirmation, string MessageRu);

    public static Evaluation Evaluate(RightsStatus rights) => rights switch
    {
        RightsStatus.Restricted => new Evaluation(
            Allowed: false,
            NeedsConfirmation: false,
            "Статус прав этого изображения — «ограничено». Экспорт заблокирован: " +
            "не публикуйте работу с этим изображением, пока не выясните права у правообладателя."),

        RightsStatus.Unknown => new Evaluation(
            Allowed: true,
            NeedsConfirmation: true,
            "Права на это изображение неизвестны. Публикация в Pinterest (или где-либо ещё) " +
            "не делает изображение свободным для повторной публикации. Экспортировать можно только " +
            "после вашего подтверждения, что вы понимаете этот риск."),

        RightsStatus.UserOwned => new Evaluation(
            Allowed: true,
            NeedsConfirmation: false,
            "Вы указали, что это ваше собственное изображение."),

        RightsStatus.Licensed => new Evaluation(
            Allowed: true,
            NeedsConfirmation: false,
            "Вы указали, что у вас есть лицензия или разрешение на это изображение."),

        _ => Evaluate(RightsStatus.Unknown),
    };
}
