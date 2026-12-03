using System.Drawing.Printing;

namespace BarManager.PrintService;

internal static class ConnectionMenu
{
    private static SupabaseClient CreateClient()
    {
        return new SupabaseClient(
            ServerConfig.Url,
            ServerConfig.Key);
    }

    private static void EnsurePrinter(string printerName)
    {
        var settings = new PrinterSettings
        {
            PrinterName = printerName
        };

        if (string.IsNullOrWhiteSpace(printerName)
            || !settings.IsValid)
        {
            throw new InvalidOperationException(
                "Сначала настройте принтер.");
        }
    }

    public static void Pair(DeviceConfig config)
    {
        EnsurePrinter(config.PrinterName);

        if (DeviceCredentials.Load() is not null)
        {
            throw new InvalidOperationException(
                "Компьютер уже зарегистрирован.");
        }

        Console.WriteLine();
        Console.WriteLine("Подключение ресторана");
        Console.WriteLine();
        Console.WriteLine(
            "Получите одноразовый код у администратора.");
        Console.Write("Код подключения: ");

        string code = Console.ReadLine()?.Trim() ?? "";

        if (string.IsNullOrWhiteSpace(code))
            return;

        var credentials = DeviceRegistration.PairAsync(
            CreateClient(),
            code,
            config.PrinterName,
            ServerConfig.Version
        ).GetAwaiter().GetResult();

        Console.WriteLine();
        Console.WriteLine("Компьютер зарегистрирован.");
        Console.WriteLine(
            $"Ресторан: {credentials.LocationName}");
    }

    public static void Check(DeviceConfig config)
    {
        EnsurePrinter(config.PrinterName);

        var credentials = DeviceCredentials.Load()
            ?? throw new InvalidOperationException(
                "Компьютер ещё не зарегистрирован.");

        DeviceRegistration.CheckConnectionAsync(
            CreateClient(),
            credentials,
            config.PrinterName,
            ServerConfig.Version
        ).GetAwaiter().GetResult();

        Console.WriteLine();
        Console.WriteLine("Связь с сервером установлена.");
        Console.WriteLine(
            $"Ресторан: {credentials.LocationName}");
    }

    public static void ShowStatus()
    {
        try
        {
            var credentials = DeviceCredentials.Load();

            Console.WriteLine(
                "Ресторан: " +
                (credentials?.LocationName
                    ?? "Не подключён"));

            Console.WriteLine(
                "Регистрация: " +
                (credentials is null
                    ? "Не выполнена"
                    : "Сохранена на компьютере"));
        }
        catch
        {
            Console.WriteLine(
                "Ошибка чтения регистрации.");
        }
    }
}
