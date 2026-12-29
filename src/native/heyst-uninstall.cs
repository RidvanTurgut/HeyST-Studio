using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("HeyST Studio Kaldırıcı")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.1.4.0")]
[assembly: AssemblyFileVersion("0.1.4.0")]

namespace HeySTUninstall
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            string appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
            if (!CanWriteDirectory(appDir))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location);
                    psi.UseShellExecute = true;
                    psi.Verb = "runas";
                    Process.Start(psi);
                    return;
                }
                catch
                {
                    MessageBox.Show(
                        "Bu klasörü kaldırmak için yönetici izni gerekiyor. Lütfen UAC onayını verin.",
                        "HeyST Studio Kaldır",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                    return;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UninstallForm());
        }

        private static bool CanWriteDirectory(string dir)
        {
            string probe = Path.Combine(dir, ".heyst_perm_test_" + Guid.NewGuid().ToString("N"));
            try
            {
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

    class UninstallForm : Form
    {
        private readonly string _appDir;
        private readonly Color BgColor = Color.FromArgb(15, 18, 24);
        private readonly Color PanelColor = Color.FromArgb(24, 29, 39);
        private readonly Color BorderColor = Color.FromArgb(42, 49, 66);
        private readonly Color TextColor = Color.FromArgb(232, 237, 247);
        private readonly Color MutedColor = Color.FromArgb(148, 163, 184);
        private readonly Color DangerColor = Color.FromArgb(218, 55, 60);

        private RadioButton _rbKeepData;
        private RadioButton _rbDeleteAll;
        private Label _lblStatus;
        private Button _btnUninstall;
        private Button _btnCancel;

        public UninstallForm()
        {
            _appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);

            Text = "HeyST Studio — Kaldır";
            ClientSize = new Size(480, 275);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = BgColor;
            ForeColor = TextColor;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            BuildUi();
        }

        private void BuildUi()
        {
            Panel header = new Panel();
            header.BackColor = PanelColor;
            header.Location = new Point(0, 0);
            header.Size = new Size(ClientSize.Width, 66);
            Controls.Add(header);

            Label title = new Label();
            title.Text = "HeyST Studio Kaldırıcı";
            title.Font = new Font("Segoe UI", 14f, FontStyle.Bold);
            title.ForeColor = TextColor;
            title.Location = new Point(22, 12);
            title.AutoSize = true;
            header.Controls.Add(title);

            Label pathLbl = new Label();
            pathLbl.Text = "Klasör: " + _appDir;
            pathLbl.Font = new Font("Segoe UI", 8.5f);
            pathLbl.ForeColor = MutedColor;
            pathLbl.Location = new Point(23, 40);
            pathLbl.Size = new Size(436, 18);
            header.Controls.Add(pathLbl);

            _rbKeepData = new RadioButton();
            _rbKeepData.Text = "Verileri Koru (Önerilen)";
            _rbKeepData.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _rbKeepData.Checked = true;
            _rbKeepData.ForeColor = TextColor;
            _rbKeepData.Location = new Point(24, 84);
            _rbKeepData.AutoSize = true;
            Controls.Add(_rbKeepData);

            Label keepDesc = new Label();
            keepDesc.Text = "Yalnızca uygulama dosyaları ve masaüstü kısayolu silinir.\ndata/, models/ ve backups/ klasörleri korunur.";
            keepDesc.ForeColor = MutedColor;
            keepDesc.Font = new Font("Segoe UI", 8.6f);
            keepDesc.Location = new Point(44, 108);
            keepDesc.Size = new Size(412, 34);
            Controls.Add(keepDesc);

            _rbDeleteAll = new RadioButton();
            _rbDeleteAll.Text = "Her Şeyi Sil";
            _rbDeleteAll.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _rbDeleteAll.ForeColor = TextColor;
            _rbDeleteAll.Location = new Point(24, 152);
            _rbDeleteAll.AutoSize = true;
            Controls.Add(_rbDeleteAll);

            Label delDesc = new Label();
            delDesc.Text = "Tüm modeller, sohbetler, yedekler ve uygulama klasörü kalıcı olarak silinir.";
            delDesc.ForeColor = MutedColor;
            delDesc.Font = new Font("Segoe UI", 8.6f);
            delDesc.Location = new Point(44, 176);
            delDesc.Size = new Size(412, 20);
            Controls.Add(delDesc);

            _lblStatus = new Label();
            _lblStatus.Text = "";
            _lblStatus.ForeColor = MutedColor;
            _lblStatus.Location = new Point(24, 204);
            _lblStatus.Size = new Size(432, 20);
            Controls.Add(_lblStatus);

            _btnCancel = new Button();
            _btnCancel.Text = "İptal";
            _btnCancel.BackColor = PanelColor;
            _btnCancel.ForeColor = TextColor;
            _btnCancel.FlatStyle = FlatStyle.Flat;
            _btnCancel.FlatAppearance.BorderColor = BorderColor;
            _btnCancel.Location = new Point(246, 228);
            _btnCancel.Size = new Size(100, 32);
            _btnCancel.Click += delegate { Close(); };
            Controls.Add(_btnCancel);

            _btnUninstall = new Button();
            _btnUninstall.Text = "Kaldır";
            _btnUninstall.BackColor = DangerColor;
            _btnUninstall.ForeColor = Color.White;
            _btnUninstall.FlatStyle = FlatStyle.Flat;
            _btnUninstall.FlatAppearance.BorderSize = 0;
            _btnUninstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _btnUninstall.Location = new Point(356, 228);
            _btnUninstall.Size = new Size(100, 32);
            _btnUninstall.Click += OnUninstallClick;
            Controls.Add(_btnUninstall);
        }

        private void OnUninstallClick(object sender, EventArgs e)
        {
            bool deleteAll = _rbDeleteAll.Checked;
            string confirmMsg = deleteAll
                ? "Tüm sohbetler, karakterler, modeller ve yedekler KALICI OLARAK silinecek.\nDevam etmek istiyor musunuz?"
                : "HeyST Studio uygulama dosyaları kaldırılacak (data, models ve backups korunacak).\nDevam etmek istiyor musunuz?";

            if (MessageBox.Show(this, confirmMsg, "HeyST Studio Kaldır", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                return;

            _btnUninstall.Enabled = false;
            _btnCancel.Enabled = false;
            _rbKeepData.Enabled = false;
            _rbDeleteAll.Enabled = false;
            _lblStatus.Text = "Çalışan süreçler kontrol ediliyor...";

            ThreadPool.QueueUserWorkItem(delegate
            {
                KillProcessesInsideDir(_appDir);
                RemoveDesktopShortcutIfMatches(_appDir);

                string selfExe = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                SafeDeleteContents(_appDir, selfExe, deleteAll);

                string cmd = deleteAll
                    ? "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + selfExe + "\" & rmdir /s /q \"" + _appDir + "\""
                    : "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + selfExe + "\"";

                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmd);
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    psi.WorkingDirectory = Path.GetPathRoot(_appDir) ?? "C:\\";
                    Process.Start(psi);
                }
                catch { }

                if (!IsDisposed)
                {
                    Invoke((Action)delegate
                    {
                        MessageBox.Show(this, "HeyST Studio başarıyla kaldırıldı.", "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        Close();
                    });
                }
            });
        }

        private static void SafeDeleteContents(string appDir, string selfExe, bool deleteAll)
        {
            string[] keepDirs = { "data", "models", "backups" };
            try
            {
                foreach (string file in Directory.GetFiles(appDir))
                {
                    if (string.Equals(Path.GetFullPath(file), selfExe, StringComparison.OrdinalIgnoreCase))
                        continue;
                    try
                    {
                        File.SetAttributes(file, FileAttributes.Normal);
                        File.Delete(file);
                    }
                    catch { }
                }

                foreach (string dir in Directory.GetDirectories(appDir))
                {
                    string name = Path.GetFileName(dir);
                    if (!deleteAll)
                    {
                        bool keep = false;
                        foreach (string k in keepDirs)
                        {
                            if (string.Equals(name, k, StringComparison.OrdinalIgnoreCase))
                            {
                                keep = true;
                                break;
                            }
                        }
                        if (keep) continue;
                    }
                    try { Directory.Delete(dir, true); } catch { }
                }
            }
            catch { }
        }

        private static void KillProcessesInsideDir(string dir)
        {
            string normDir = dir.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string[] names = { "HeyST Studio", "llama-server", "st-job-guard" };
            foreach (string name in names)
            {
                try
                {
                    foreach (Process p in Process.GetProcessesByName(name))
                    {
                        try
                        {
                            string fn = p.MainModule != null ? p.MainModule.FileName : "";
                            if (!string.IsNullOrEmpty(fn) && fn.StartsWith(normDir, StringComparison.OrdinalIgnoreCase))
                            {
                                p.Kill();
                                p.WaitForExit(3000);
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            }
        }

        private static void RemoveDesktopShortcutIfMatches(string appDir)
        {
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnkPath = Path.Combine(desktop, "HeyST Studio.lnk");
                if (!File.Exists(lnkPath)) return;

                string expectedExe = Path.Combine(appDir, "HeyST Studio.exe");
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = shortcut.GetType();
                object target = scType.InvokeMember("TargetPath", BindingFlags.GetProperty, null, shortcut, null);
                Marshal.FinalReleaseComObject(shortcut);
                Marshal.FinalReleaseComObject(shell);

                if (target != null && string.Equals(target.ToString(), expectedExe, StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(lnkPath);
                }
            }
            catch { }
        }
    }
}
