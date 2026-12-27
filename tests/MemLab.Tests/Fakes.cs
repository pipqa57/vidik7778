using System.Net;
using System.Text;
using MemLab.Core;
using MemLab.Data;

namespace MemLab.Tests;

/// <summary>Фейковый HTTP-обработчик: тесты сети не требуют и запросы можно проверить.</summary>
public sealed class StubHttpMessageHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _responder;

    public HttpRequestMessage? LastRequest { get; private set; }
    public string? LastAuthorization { get; private set; }

    public StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) => _responder = responder;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        LastRequest = request;
        LastAuthorization = request.Headers.Authorization?.ToString();
        return Task.FromResult(_responder(request));
    }

    public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}

/// <summary>Скриптованный AI-провайдер для проверки повторной попытки при битом JSON.</summary>
public sealed class ScriptedAiProvider : IImageTextAiProvider
{
    private readonly Queue<Func<AiMemeResult>> _analyzeScript = new();

    public int AnalyzeCalls { get; private set; }
    public string? LastRetryHint { get; private set; }

    public ScriptedAiProvider EnqueueAnalyze(Func<AiMemeResult> step)
    {
        _analyzeScript.Enqueue(step);
        return this;
    }

    public Task<AiMemeResult> AnalyzeAsync(ImageData image, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
    {
        AnalyzeCalls++;
        LastRetryHint = retryHint;
        if (_analyzeScript.Count == 0) throw new InvalidOperationException("ScriptedAiProvider: скрипт закончился.");
        return Task.FromResult(_analyzeScript.Dequeue()());
    }

    public Task<AiMemeResult> RefineAsync(ImageData image, CaptionVariant source, RefineAction action, MemePreferences prefs, string? retryHint, CancellationToken ct = default)
        => AnalyzeAsync(image, prefs, retryHint, ct);
}

/// <summary>Тестовый «протектор» (XOR) — только для тестов; в приложении используется Windows DPAPI.</summary>
public sealed class XorTestProtector : ISecretProtector
{
    public byte[] Protect(byte[] plain) => Mask(plain);
    public byte[] Unprotect(byte[] cipher) => Mask(cipher);

    private static byte[] Mask(byte[] data)
    {
        var result = new byte[data.Length];
        for (int i = 0; i < data.Length; i++) result[i] = (byte)(data[i] ^ 0x5A);
        return result;
    }
}

public static class TestData
{
    public static ImageData SampleImage() => new(new byte[] { 1, 2, 3 }, "image/png", 800, 600);

    public static CaptionVariant Variant(string top, string bottom, int relevance, int clarity, int punch,
        int specificity, int freshness, int brevity, string format = "узнаваемая ситуация", string style = "жизненно")
    {
        return new CaptionVariant
        {
            TopText = top,
            BottomText = bottom,
            ComedyFormat = format,
            Style = style,
            Scores = new CaptionScores
            {
                Relevance = relevance,
                Clarity = clarity,
                Punch = punch,
                Specificity = specificity,
                Freshness = freshness,
                Brevity = brevity,
            },
        };
    }

    public static CaptionVariant StrongVariant(string top, string bottom, int approxTotal = 84) => Variant(
        top, bottom,
        Math.Min(25, approxTotal / 4), Math.Min(20, approxTotal / 5), Math.Min(20, approxTotal / 5),
        Math.Min(15, approxTotal / 7), Math.Min(15, approxTotal / 8), 5);

    public static byte[] FakePng(int width, int height)
    {
        var bytes = new byte[33];
        bytes[0] = 0x89; bytes[1] = 0x50; bytes[2] = 0x4E; bytes[3] = 0x47;
        bytes[4] = 0x0D; bytes[5] = 0x0A; bytes[6] = 0x1A; bytes[7] = 0x0A;
        bytes[11] = 13;
        bytes[12] = (byte)'I'; bytes[13] = (byte)'H'; bytes[14] = (byte)'D'; bytes[15] = (byte)'R';
        WriteBe32(bytes, 16, width);
        WriteBe32(bytes, 20, height);
        return bytes;
    }

    public static byte[] FakeJpeg(int width, int height)
    {
        var bytes = new byte[64];
        bytes[0] = 0xFF; bytes[1] = 0xD8; // SOI
        bytes[2] = 0xFF; bytes[3] = 0xE0; bytes[4] = 0x00; bytes[5] = 0x10; // APP0, len 16
        bytes[20] = 0xFF; bytes[21] = 0xC0; bytes[22] = 0x00; bytes[23] = 0x11; bytes[24] = 0x08; // SOF0
        WriteBe16(bytes, 25, height);
        WriteBe16(bytes, 27, width);
        return bytes;
    }

    private static void WriteBe32(byte[] b, int offset, int value)
    {
        b[offset] = (byte)((value >> 24) & 0xFF);
        b[offset + 1] = (byte)((value >> 16) & 0xFF);
        b[offset + 2] = (byte)((value >> 8) & 0xFF);
        b[offset + 3] = (byte)(value & 0xFF);
    }

    private static void WriteBe16(byte[] b, int offset, int value)
    {
        b[offset] = (byte)((value >> 8) & 0xFF);
        b[offset + 1] = (byte)(value & 0xFF);
    }
}
