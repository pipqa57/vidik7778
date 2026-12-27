namespace MemLab.Tests;

/// <summary>
/// Лёгкий тестовый раннер без внешних NuGet-пакетов (xUnit): сборка и запуск
/// не требуют сети, ключей и платных API. Код возврата — число упавших тестов (не 0 = есть падения).
/// </summary>
public sealed record TestCase(string Name, Func<Task> Run);

public static class Program
{
    public static int Main()
    {
        var tests = new List<TestCase>();
        tests.AddRange(CoreTests.All());
        tests.AddRange(DataTests.All());

        Console.WriteLine($"MemLab tests: {tests.Count}");
        int passed = 0;
        var failures = new List<string>();

        foreach (var test in tests)
        {
            try
            {
                test.Run().GetAwaiter().GetResult();
                Console.WriteLine($"  PASS {test.Name}");
                passed++;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"  FAIL {test.Name}: {ex.Message}");
                failures.Add(test.Name);
            }
        }

        Console.WriteLine($"Result: passed {passed}/{tests.Count}, failed {failures.Count}");
        if (failures.Count > 0)
        {
            Console.WriteLine("Failed tests:");
            foreach (var f in failures) Console.WriteLine($"  - {f}");
        }
        return failures.Count == 0 ? 0 : 1;
    }
}

public static class Assert
{
    public static void True(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException("Assert.True: " + message);
    }

    public static void False(bool condition, string message) => True(!condition, message);

    public static void Equal<T>(T expected, T actual, string message)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
            throw new InvalidOperationException($"Assert.Equal: {message}. Expected={expected}, Actual={actual}");
    }

    public static void Near(double expected, double actual, double tolerance, string message)
    {
        if (Math.Abs(expected - actual) > tolerance)
            throw new InvalidOperationException($"Assert.Near: {message}. Expected={expected}, Actual={actual}");
    }

    public static void Contains(string needle, string? haystack, string message)
    {
        if (haystack is null || !haystack.Contains(needle, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Assert.Contains: {message}. Needle='{{needle}}', Text='{{haystack}}'");
    }

    public static async Task<TEx> ThrowsAsync<TEx>(Func<Task> action, string message) where TEx : Exception
    {
        try
        {
            await action().ConfigureAwait(false);
        }
        catch (TEx ex)
        {
            return ex;
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(
                $"Assert.Throws: {message}. Expected {typeof(TEx).Name}, got {ex.GetType().Name}: {ex.Message}");
        }
        throw new InvalidOperationException($"Assert.Throws: {message}. Expected {typeof(TEx).Name}, no exception.");
    }

    public static TEx Throws<TEx>(Action action, string message) where TEx : Exception
    {
        try { action(); }
        catch (TEx ex) { return ex; }
        catch (Exception ex)
        {
            throw new InvalidOperationException(
                $"Assert.Throws: {message}. Expected {typeof(TEx).Name}, got {ex.GetType().Name}: {ex.Message}");
        }
        throw new InvalidOperationException($"Assert.Throws: {message}. Expected {typeof(TEx).Name}, no exception.");
    }
}
