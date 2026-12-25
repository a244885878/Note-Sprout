using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

class Launcher
{
    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        const string title = "音芽 · 本机处理";
        try
        {
            string input;
            if (args.Length == 1) input = Path.GetFullPath(args[0]);
            else
            {
                using (var picker = new OpenFileDialog())
                {
                    picker.Title = "选择音芽网页导出的任务";
                    picker.Filter = "音芽任务 (*.nsjob)|*.nsjob";
                    if (picker.ShowDialog() != DialogResult.OK) return 0;
                    input = picker.FileName;
                }
            }
            if (!String.Equals(Path.GetExtension(input), ".nsjob", StringComparison.OrdinalIgnoreCase))
                throw new IOException("请选择音芽网页导出的 .nsjob 文件。");
            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bin", "notesprout.exe"),
                Arguments = "\"" + input + "\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            using (var job = Process.Start(start))
            {
                var errors = job.StandardError.ReadToEndAsync();
                string output = job.StandardOutput.ReadToEnd().TrimEnd('\r', '\n');
                job.WaitForExit();
                if (job.ExitCode != 0 || !File.Exists(output))
                    throw new IOException(errors.Result.Trim());
                MessageBox.Show("处理完成，请回到音芽网页，点击「导入结果」并选择下方文件。\n\n" + output,
                    title, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show("未能生成结果，请检查任务文件和保存目录。\n" + error.Message,
                title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
