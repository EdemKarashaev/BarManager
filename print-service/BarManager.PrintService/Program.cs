using System.Drawing.Printing;
using System.Text;

namespace BarManager.PrintService;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--supervisor")
        {
            PrintSupervisor.Run();
            return;
        }

        if (args.Length == 1 && args[0] == "--background")
        {
            BackgroundWorker.Run();
            return;
        }

        Console.OutputEncoding = Encoding.UTF8;
        Console.InputEncoding = Encoding.UTF8;

        try
        {
            if (args.Length > 0)
            {
                RunCommand(args);
                return;
            }

            RunMenu();
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Ошибка: {ex.Message}");
            Environment.ExitCode = 1;

            if (args.Length == 0)
            {
                Console.WriteLine("Нажмите Enter для выхода.");
                Console.ReadLine();
            }
        }
    }

    private static void RunCommand(string[] args)
    {
        if (args[0] == "--self-test" && args.Length == 2)
        {
            UpdateSelfTest.Run(args[1]);
            return;
        }

        if (args[0] == "--preview" && args.Length == 3)
        {
            var data = LabelFile.Read(args[1]);
            LabelPreviewExporter.Save(data, args[2]);

            Console.WriteLine("PNG создан: " + args[2]);
            return;
        }

        if (args[0] == "--print" && args.Length == 4)
        {
            var data = LabelFile.Read(args[1]);

            PrinterService.PrintLabel(
                args[2], data, ReadCopies(args[3]));

            Console.WriteLine("Задание передано Windows.");
            return;
        }

        if (args[0] == "--print-saved" && args.Length == 3)
        {
            var config = DeviceConfig.Load();
            EnsurePrinter(config.PrinterName);

            var data = LabelFile.Read(args[1]);

            PrinterService.PrintLabel(
                config.PrinterName,
                data,
                ReadCopies(args[2]));

            Console.WriteLine("Задание передано Windows.");
            return;
        }

        if (args[0] == "--worker" && args.Length == 1)
        {
            PrintWorker.Run(DeviceConfig.Load());
            return;
        }

        throw new ArgumentException("Неизвестная команда.");
    }

    private static int ReadCopies(string value)
    {
        if (!int.TryParse(value, out int copies)
            || copies < 1 || copies > 100)
        {
            throw new ArgumentException(
                "Количество: от 1 до 100.");
        }

        return copies;
    }

    private static bool PrinterExists(string name)
    {
        return !string.IsNullOrWhiteSpace(name)
            && PrinterSettings.InstalledPrinters
                .Cast<string>()
                .Contains(
                    name,
                    StringComparer.OrdinalIgnoreCase);
    }

    private static void EnsurePrinter(string name)
    {
        if (!PrinterExists(name))
        {
            throw new InvalidOperationException(
                "Принтер не настроен или недоступен.");
        }
    }

    private static void RunMenu()
    {
        var config = DeviceConfig.Load();

        while (true)
        {
            Console.Clear();
            Console.WriteLine("================================");
            Console.WriteLine(" KETCH UP");
            Console.WriteLine(" Bar Manager Print Service");
            Console.WriteLine(" Version " + ServerConfig.Version);
            Console.WriteLine("================================");
            Console.WriteLine();

            Console.WriteLine(
                "Принтер: " +
                (string.IsNullOrWhiteSpace(config.PrinterName)
                    ? "Не настроен"
                    : config.PrinterName));

            Console.WriteLine(
                "Статус: " +
                (PrinterExists(config.PrinterName)
                    ? "Установлен в Windows"
                    : "Не настроен или отсутствует"));

            ConnectionMenu.ShowStatus();

            Console.WriteLine(
                "Автоматическая печать: " +
                (WorkerControl.IsRunning()
                    ? "Запущена"
                    : "Остановлена"));
            Console.WriteLine("Формат: 58 x 60 мм");
            Console.WriteLine();
            Console.WriteLine("1. Выбрать принтер");
            Console.WriteLine("2. Тестовая печать");
            Console.WriteLine("3. Печать этикетки из JSON");
            Console.WriteLine("4. Сбросить настройки принтера");
            Console.WriteLine("5. Подключить ресторан");
            Console.WriteLine("6. Проверить связь с сервером");
            Console.WriteLine("7. Запустить автоматическую печать");
            Console.WriteLine("8. Настроить автозапуск");
            Console.WriteLine("9. Запустить фоновую печать");
            Console.WriteLine("10. Остановить фоновую печать");
            Console.WriteLine("11. Отключить автозапуск");
            Console.WriteLine("12. Сбросить регистрацию");
            Console.WriteLine("13. Диагностика и журнал");
            Console.WriteLine("0. Выход");
            Console.WriteLine();
            Console.Write("Выберите действие: ");

            string? action = Console.ReadLine()?.Trim();

            if (action is null || action == "0")
                return;

            try
            {
                switch (action)
                {
                    case "1":
                        WorkerControl.EnsureStopped();
                        config = SelectPrinter(config);
                        break;

                    case "2":
                        EnsurePrinter(config.PrinterName);

                        Console.Write(
                            "Напечатать тестовую этикетку? (y/n): ");

                        if (Console.ReadLine()?.Trim()
                            .ToLowerInvariant() == "y")
                        {
                            Console.Write(
                                "Ширина этикетки, мм [58]: ");

                            string widthInput =
                                Console.ReadLine()?.Trim() ?? "";

                            Console.Write(
                                "Высота этикетки, мм [60]: ");

                            string heightInput =
                                Console.ReadLine()?.Trim() ?? "";

                            int widthMm = string.IsNullOrEmpty(widthInput)
                                ? 58 : int.Parse(widthInput);

                            int heightMm = string.IsNullOrEmpty(heightInput)
                                ? 60 : int.Parse(heightInput);

                            if (widthMm < 25 || widthMm > 110 ||
                                heightMm < 25 || heightMm > 200)
                            {
                                throw new ArgumentException(
                                    "Недопустимый размер этикетки.");
                            }

                            PrinterService.PrintTest(
                                config.PrinterName,
                                widthMm,
                                heightMm);

                            Console.WriteLine(
                                "Задание передано Windows.");
                        }

                        break;

                    case "3":
                        EnsurePrinter(config.PrinterName);

                        Console.Write("Путь к JSON: ");

                        string path = Console.ReadLine()
                            ?.Trim().Trim('"') ?? "";

                        var data = LabelFile.Read(path);

                        Console.Write("Количество: ");

                        int copies = ReadCopies(
                            Console.ReadLine() ?? "");

                        Console.WriteLine(
                            $"Продукт: {data.Name}");

                        Console.Write(
                            "Подтвердить печать? (y/n): ");

                        if (Console.ReadLine()?.Trim()
                            .ToLowerInvariant() == "y")
                        {
                            PrinterService.PrintLabel(
                                config.PrinterName,
                                data,
                                copies);

                            Console.WriteLine(
                                "Задание передано Windows.");
                        }

                        break;

                    case "4":
                        WorkerControl.EnsureStopped();
                        Console.Write(
                            "Сбросить выбранный принтер? (y/n): ");

                        if (Console.ReadLine()?.Trim()
                            .ToLowerInvariant() == "y")
                        {
                            var updated = config with
                            {
                                PrinterName = ""
                            };

                            updated.Save();
                            config = updated;

                            Console.WriteLine(
                                "Настройки сброшены.");
                        }

                        break;

                    case "5":
                        WorkerControl.EnsureStopped();
                        ConnectionMenu.Pair(config);
                        break;

                    case "6":
                        ConnectionMenu.Check(config);
                        break;

                    case "7":
                        WorkerControl.EnsureStopped();
                        PrintWorker.Run(config);
                        break;

                    case "8":
                        WorkerControl.EnsureStopped();
                        StartupManager.Install();
                        break;

                    case "9":
                        StartupManager.Start();
                        break;

                    case "10":
                        Console.WriteLine(
                            "Текущее задание будет завершено.");
                        Console.Write("Остановить? (y/n): ");

                        if (Console.ReadLine()?.Trim()
                            .ToLowerInvariant() == "y")
                            StartupManager.Stop();

                        break;

                    case "11":
                        Console.Write(
                            "Отключить автозапуск и остановить печать? (y/n): ");

                        if (Console.ReadLine()?.Trim()
                            .ToLowerInvariant() == "y")
                            StartupManager.Remove();

                        break;

                    case "12":
                        RegistrationRecovery.Reset();
                        break;

                    case "13":
                        DiagnosticsMenu.Show();
                        break;

                    default:
                        Console.WriteLine(
                            "Неизвестное действие.");
                        break;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Ошибка: {ex.Message}");
            }

            Console.WriteLine();
            Console.WriteLine("Нажмите Enter для продолжения.");
            Console.ReadLine();
        }
    }

    private static DeviceConfig SelectPrinter(
        DeviceConfig config)
    {
        var printers = PrinterSettings.InstalledPrinters
            .Cast<string>()
            .ToArray();

        if (printers.Length == 0)
        {
            Console.WriteLine("Принтеры не найдены.");
            return config;
        }

        Console.WriteLine();

        for (int i = 0; i < printers.Length; i++)
        {
            Console.WriteLine($"{i + 1}. {printers[i]}");
        }

        Console.WriteLine("0. Отмена");
        Console.Write("Выберите принтер: ");

        if (!int.TryParse(Console.ReadLine(), out int choice)
            || choice < 1
            || choice > printers.Length)
        {
            return config;
        }

        var updated = config with
        {
            PrinterName = printers[choice - 1]
        };

        updated.Save();

        Console.WriteLine(
            $"Принтер сохранён: {updated.PrinterName}");

        return updated;
    }
}
