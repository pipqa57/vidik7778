using System.Runtime.InteropServices;

namespace MemLab.Data;

/// <summary>Защита секретов в покое. Реализация для Windows — DPAPI (CryptProtectData).</summary>
public interface ISecretProtector
{
    byte[] Protect(byte[] plain);
    byte[] Unprotect(byte[] cipher);
}

/// <summary>
/// Windows DPAPI через crypt32.dll: ключ привязан к текущему пользователю Windows,
/// в исходниках, Git и логах секретов нет. На других платформах этот протектор честно
/// бросает PlatformNotSupportedException — приложение «МемЛаб» является Windows-приложением.
/// Никакого «fallback» в открытый текст не выполняется.
/// </summary>
public sealed class WindowsDpapiSecretProtector : ISecretProtector
{
    private const uint CryptProtectUiForbidden = 0x1;

    [StructLayout(LayoutKind.Sequential)]
    private struct DataBlob
    {
        public uint CbData;
        public IntPtr PbData;
    }

    [DllImport("crypt32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptProtectData(
        ref DataBlob pDataIn, string? szDataDescr, IntPtr pOptionalEntropy,
        IntPtr pvReserved, IntPtr pPromptStruct, uint dwFlags, out DataBlob pDataOut);

    [DllImport("crypt32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptUnprotectData(
        ref DataBlob pDataIn, IntPtr ppszDataDescr, IntPtr pOptionalEntropy,
        IntPtr pvReserved, IntPtr pPromptStruct, uint dwFlags, out DataBlob pDataOut);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool LocalFree(IntPtr hMem);

    public byte[] Protect(byte[] plain)
    {
        EnsureWindows();
        ArgumentNullException.ThrowIfNull(plain);
        return Crypt(plain, protect: true);
    }

    public byte[] Unprotect(byte[] cipher)
    {
        EnsureWindows();
        ArgumentNullException.ThrowIfNull(cipher);
        return Crypt(cipher, protect: false);
    }

    private static byte[] Crypt(byte[] data, bool protect)
    {
        var inBlob = new DataBlob { CbData = (uint)data.Length, PbData = Marshal.AllocHGlobal(Math.Max(1, data.Length)) };
        try
        {
            Marshal.Copy(data, 0, inBlob.PbData, data.Length);
            DataBlob outBlob = default;
            bool ok = protect
                ? CryptProtectData(ref inBlob, "MemLab", IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, out outBlob)
                : CryptUnprotectData(ref inBlob, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, out outBlob);
            if (!ok)
                throw new InvalidOperationException(
                    $"Windows DPAPI {(protect ? "не зашифровал" : "не расшифровал")} данные (ошибка Win32 {Marshal.GetLastWin32Error()}). " +
                    "Секреты не были сохранены в открытом виде.");

            try
            {
                var result = new byte[outBlob.CbData];
                Marshal.Copy(outBlob.PbData, result, 0, result.Length);
                return result;
            }
            finally
            {
                LocalFree(outBlob.PbData);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(inBlob.PbData);
        }
    }

    private static void EnsureWindows()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException(
                "Windows DPAPI доступен только в Windows. «МемЛаб» — Windows-приложение: секреты никогда не сохраняются открытым текстом.");
    }
}
