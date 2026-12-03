using System.Security.Principal;

namespace BarManager.PrintService;

internal static class WorkerControl
{
    private static string EventName =>
        @"Local\BarManagerPrintStop-" +
        WindowsIdentity.GetCurrent().User!.Value;

    public static EventWaitHandle CreateStopEvent()
    {
        return new EventWaitHandle(
            false,
            EventResetMode.ManualReset,
            EventName);
    }

    public static bool IsRunning()
    {
        Directory.CreateDirectory(
            DeviceConfig.ConfigDirectory);

        try
        {
            using var stream = new FileStream(
                Path.Combine(
                    DeviceConfig.ConfigDirectory,
                    "worker.lock"),
                FileMode.OpenOrCreate,
                FileAccess.ReadWrite,
                FileShare.None);

            return false;
        }
        catch (IOException)
        {
            return true;
        }
    }

    public static void EnsureStopped()
    {
        if (IsRunning())
        {
            throw new InvalidOperationException(
                "Сначала остановите автоматическую печать.");
        }
    }

    public static void RequestStop()
    {
        if (EventWaitHandle.TryOpenExisting(
            EventName, out var signal))
        {
            using (signal)
            {
                signal.Set();
            }

            Console.WriteLine(
                "Запрошена безопасная остановка.");

            Console.WriteLine(
                "Текущее задание будет завершено.");
        }
        else
        {
            Console.WriteLine(
                "Сигнал остановки недоступен. " +
                "Проверьте состояние программы.");
        }
    }
}
