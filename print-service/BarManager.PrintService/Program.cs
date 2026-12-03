using System.Drawing.Printing;
using System.Text;

namespace BarManager.PrintService;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Console.OutputEncoding = Encoding.UTF8;

        Console.WriteLine("================================");
        Console.WriteLine(" KETCH UP");
        Console.WriteLine(" Bar Manager Print Service");
        Console.WriteLine(" Version 0.1.0");
        Console.WriteLine("================================");
        Console.WriteLine();

        try
        {
            var printers = PrinterSettings.InstalledPrinters
                .Cast<string>()
                .ToArray();

            if (printers.Length == 0)
            {
                Console.WriteLine("Принтеры не найдены.");
            }
            else
            {
                Console.WriteLine("Доступные принтеры:");
                Console.WriteLine();

                for (int i = 0; i < printers.Length; i++)
                {
                    Console.WriteLine($"{i + 1}. {printers[i]}");
                }

                var settings = new PrinterSettings();

                Console.WriteLine();
                Console.WriteLine(
                    $"Принтер по умолчанию: {settings.PrinterName}"
                );
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine($"Ошибка: {ex.Message}");
            Environment.ExitCode = 1;
        }

        Console.WriteLine();
        Console.WriteLine("Нажмите Enter для выхода.");
        Console.ReadLine();
    }
}
