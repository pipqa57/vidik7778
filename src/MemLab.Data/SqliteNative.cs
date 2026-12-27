using System.Runtime.InteropServices;
using System.Text;

namespace MemLab.Data;

/// <summary>
/// Минимальный P/Invoke к системной SQLite: winsqlite3.dll (Windows 10/11),
/// libsqlite3.so.0 (Linux, для тестов в CI), libsqlite3.dylib (macOS).
/// Это убирает зависимость от NuGet и внешних бинарей: SQLite уже есть в ОС.
/// </summary>
internal static class SqliteNative3
{
    internal const int Ok = 0;
    internal const int Row = 100;
    internal const int Done = 101;

    private static readonly IntPtr Transient = new(-1); // SQLITE_TRANSIENT

    static SqliteNative3()
    {
        try
        {
            NativeLibrary.SetDllImportResolver(typeof(SqliteNative3).Assembly, (name, _, _) =>
            {
                if (!string.Equals(name, "winsqlite3", StringComparison.Ordinal)) return IntPtr.Zero;
                if (OperatingSystem.IsWindows()) return NativeLibrary.Load("winsqlite3.dll");
                if (OperatingSystem.IsLinux()) return NativeLibrary.Load("libsqlite3.so.0");
                if (OperatingSystem.IsMacOS()) return NativeLibrary.Load("libsqlite3.dylib");
                return IntPtr.Zero;
            });
        }
        catch (InvalidOperationException)
        {
            // Резолвер уже установлен.
        }
    }

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_open(string filename, out IntPtr db);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_close(IntPtr db);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl, CharSet = CharSet.Ansi)]
    internal static extern int sqlite3_prepare_v2(IntPtr db, string sql, int nByte, out IntPtr stmt, IntPtr tail);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl, EntryPoint = "sqlite3_bind_text")]
    internal static extern int sqlite3_bind_text_bytes(IntPtr stmt, int index, byte[] text, int n, IntPtr destructor);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_bind_null(IntPtr stmt, int index);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_bind_int64(IntPtr stmt, int index, long value);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_bind_double(IntPtr stmt, int index, double value);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_step(IntPtr stmt);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_finalize(IntPtr stmt);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_column_count(IntPtr stmt);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern IntPtr sqlite3_column_text(IntPtr stmt, int index);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern long sqlite3_column_int64(IntPtr stmt, int index);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern double sqlite3_column_double(IntPtr stmt, int index);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern int sqlite3_column_type(IntPtr stmt, int index);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern IntPtr sqlite3_errmsg(IntPtr db);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl, CharSet = CharSet.Ansi)]
    internal static extern int sqlite3_exec(IntPtr db, string sql, IntPtr callback, IntPtr arg, out IntPtr errMsg);

    [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
    internal static extern void sqlite3_free(IntPtr ptr);

    internal static string GetString(IntPtr stmt, int index)
    {
        if (sqlite3_column_type(stmt, index) == 5) return string.Empty; // SQLITE_NULL
        IntPtr ptr = sqlite3_column_text(stmt, index);
        return ptr == IntPtr.Zero ? string.Empty : Marshal.PtrToStringUTF8(ptr) ?? string.Empty;
    }

    internal static string? GetNullableString(IntPtr stmt, int index)
    {
        if (sqlite3_column_type(stmt, index) == 5) return null;
        IntPtr ptr = sqlite3_column_text(stmt, index);
        return ptr == IntPtr.Zero ? null : Marshal.PtrToStringUTF8(ptr);
    }

    internal static long GetInt64(IntPtr stmt, int index) => sqlite3_column_int64(stmt, index);
    internal static double GetDouble(IntPtr stmt, int index) => sqlite3_column_double(stmt, index);

    internal static void BindText(IntPtr stmt, int index, string? value)
    {
        if (value is null)
        {
            // NULL вместо пустой строки для необязательных полей.
            [DllImport("winsqlite3", CallingConvention = CallingConvention.Cdecl)]
            static extern int BindNull(IntPtr s, int i);
            int rc = BindNull(stmt, index);
            EnsureOk(rc, "sqlite3_bind_null");
            return;
        }
        byte[] bytes = Encoding.UTF8.GetBytes(value);
        // Передаём как временный буфер: SQLite скопирует через SQLITE_TRANSIENT до конца шага.
        // Чтобы не зависеть от владения указателем, используем строковую перегрузку с длиной в байтах.
        int rc2 = sqlite3_bind_text(stmt, index, value, bytes.Length, Transient);
        EnsureOk(rc2, "sqlite3_bind_text");
    }

    internal static void EnsureOk(int rc, string operation)
    {
        if (rc != Ok)
            throw new InvalidOperationException($"Ошибка SQLite в {operation}: код {rc}.");
    }
}

internal sealed class SqliteConnection : IDisposable
{
    private IntPtr _db = IntPtr.Zero;

    public SqliteConnection(string path)
    {
        string? dir = Path.GetDirectoryName(Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        int rc = SqliteNative3.sqlite3_open(path, out _db);
        if (rc != SqliteNative3.Ok || _db == IntPtr.Zero)
            throw new InvalidOperationException($"Не удалось открыть базу SQLite «{path}» (код {rc}).");
    }

    public string LastError()
    {
        IntPtr ptr = SqliteNative3.sqlite3_errmsg(_db);
        return ptr == IntPtr.Zero ? "неизвестная ошибка" : Marshal.PtrToStringUTF8(ptr) ?? "неизвестная ошибка";
    }

    public void Check(int rc, string operation)
    {
        if (rc != SqliteNative3.Ok)
            throw new InvalidOperationException($"Ошибка SQLite в {operation}: {LastError()} (код {rc}).");
    }

    public void Exec(string sql)
    {
        int rc = SqliteNative3.sqlite3_exec(_db, sql, IntPtr.Zero, IntPtr.Zero, out IntPtr errMsg);
        if (errMsg != IntPtr.Zero) SqliteNative3.sqlite3_free(errMsg);
        Check(rc, "exec");
    }

    public SqliteStatement Prepare(string sql)
    {
        int rc = SqliteNative3.sqlite3_prepare_v2(_db, sql, -1, out IntPtr stmt, IntPtr.Zero);
        Check(rc, "prepare");
        if (stmt == IntPtr.Zero) throw new InvalidOperationException("SQLite не подготовила запрос: " + LastError());
        return new SqliteStatement(this, stmt);
    }

    public void Dispose()
    {
        if (_db != IntPtr.Zero)
        {
            SqliteNative3.sqlite3_close(_db);
            _db = IntPtr.Zero;
        }
    }
}

internal sealed class SqliteStatement : IDisposable
{
    private readonly SqliteConnection _connection;
    private IntPtr _stmt;

    internal SqliteStatement(SqliteConnection connection, IntPtr stmt)
    {
        _connection = connection;
        _stmt = stmt;
    }

    public IntPtr Handle => _stmt;

    public void BindText(int index, string? value) => SqliteNative3.BindText(_stmt, index, value);
    public void BindInt64(int index, long value) => SqliteNative3.sqlite3_bind_int64(_stmt, index, value);
    public void BindDouble(int index, double value) => SqliteNative3.sqlite3_bind_double(_stmt, index, value);

    /// <summary>True, если есть следующая строка результата.</summary>
    public bool Step()
    {
        int rc = SqliteNative3.sqlite3_step(_stmt);
        if (rc == SqliteNative3.Row) return true;
        if (rc == SqliteNative3.Done) return false;
        throw new InvalidOperationException($"Ошибка SQLite при выполнении запроса: {_connection.LastError()} (код {rc}).");
    }

    public string GetText(int index) => SqliteNative3.GetString(_stmt, index);
    public string? GetNullableText(int index) => SqliteNative3.GetNullableString(_stmt, index);
    public long GetInt64(int index) => SqliteNative3.GetInt64(_stmt, index);
    public double GetDouble(int index) => SqliteNative3.GetDouble(_stmt, index);

    public void Dispose()
    {
        if (_stmt != IntPtr.Zero)
        {
            SqliteNative3.sqlite3_finalize(_stmt);
            _stmt = IntPtr.Zero;
        }
    }
}
