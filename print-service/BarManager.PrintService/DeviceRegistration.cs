using System.Text.RegularExpressions;

namespace BarManager.PrintService;

internal static class DeviceRegistration
{
    public static async Task<DeviceCredentials> PairAsync(
        SupabaseClient client,
        string code,
        string printerName,
        string version)
    {
        code = code.Trim().ToLowerInvariant();

        if (!Regex.IsMatch(code, "^[0-9a-f]{32}$"))
        {
            throw new ArgumentException(
                "Неверный формат кода подключения.");
        }

        if (DeviceCredentials.Load() is not null)
        {
            throw new InvalidOperationException(
                "Компьютер уже зарегистрирован.");
        }

        var result = await client.RpcAsync(
            "bm_print_pair_device",
            new
            {
                p_code = code,
                p_device_name = Environment.MachineName,
                p_printer_name = printerName,
                p_app_version = version
            });

        var credentials = new DeviceCredentials
        {
            DeviceId = result.GetProperty(
                "device_id").GetString() ?? "",

            DeviceToken = result.GetProperty(
                "device_token").GetString() ?? "",

            LocationId = result.GetProperty(
                "location_id").GetString() ?? "",

            LocationName = result.GetProperty(
                "location_name").GetString() ?? ""
        };

        if (!Guid.TryParse(credentials.DeviceId, out _)
            || !Guid.TryParse(credentials.LocationId, out _)
            || !Regex.IsMatch(
                credentials.DeviceToken,
                "^[0-9a-f]{64}$")
            || string.IsNullOrWhiteSpace(
                credentials.LocationName))
        {
            throw new InvalidDataException(
                "Некорректный ответ сервера.");
        }

        credentials.Save();

        return credentials;
    }

    public static async Task CheckConnectionAsync(
        SupabaseClient client,
        DeviceCredentials credentials,
        string printerName,
        string version)
    {
        var result = await client.RpcAsync(
            "bm_print_heartbeat",
            new
            {
                p_device_token = credentials.DeviceToken,
                p_printer_name = printerName,
                p_app_version = version
            });

        if (!result.GetProperty("ok").GetBoolean()
            || result.GetProperty("device_id").GetString()
                != credentials.DeviceId
            || result.GetProperty("location_id").GetString()
                != credentials.LocationId)
        {
            throw new InvalidOperationException(
                "Не удалось подтвердить подключение.");
        }
    }
}
