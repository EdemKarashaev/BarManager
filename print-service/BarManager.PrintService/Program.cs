using System.Drawing.Printing;
using System.Text;

namespace BarManager.PrintService;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.InputEncoding = Encoding.UTF8;

        Console.WriteLine("================================");
        Console.WriteLine(" KETCH UP");
        Console.WriteLine(" Bar Manager Print Service");
        Console.WriteLine(" Version 0.2.0");
        Console.WriteLine("================================");

        try
        {
            var printers = PrinterSettings.InstalledPrinters
                .Cast<string>()
                .ToArray();

            if (printers.Length == 0)
            {
                Console.WriteLine("Принтеры не найдены.");
                return;
            }

            Console.WriteLine();
            Console.WriteLine("Доступные принтеры:");

            for (int i = 0; i < printers.Length; i++)
            {
                Console.WriteLine($"{i + 1}. {printers[i]}");
            }

            Console.WriteLine("0. Выход");
            Console.Write("Выберите принтер: ");

            if (!int.TryParse(Console.ReadLine(), out int choice)
                || choice < 1
                || choice > printers.Length)
            {
                return;
            }

            string printer = printers[choice - 1];

            Console.WriteLine();
            Console.WriteLine($"Выбран: {printer}");
            Console.Write("Напечатать тестовую этикетку? (y/n): ");

            if (Console.ReadLine()?.Trim().ToLowerInvariant() != "y")
                return;

            PrinterService.PrintTest(printer);

            Console.WriteLine();
            Console.WriteLine(
                "Задание передано в очередь печати Windows."
            );
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Ошибка: {ex.Message}");
            Environment.ExitCode = 1;
        }
        finally
        {
            Console.WriteLine();
            Console.WriteLine("Нажмите Enter для выхода.");
            Console.ReadLine();
        }
    }
}
