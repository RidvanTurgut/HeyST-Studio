using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("HeyST Studio Kurulum Sihirbazı")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.1.3.0")]
[assembly: AssemblyFileVersion("0.1.3.0")]

namespace HeySTSetup
{
    static class Program
    {
        public static readonly byte[] Magic = Encoding.ASCII.GetBytes("HEYSTSFX");
        public const int FooterSize = 24;

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string updateDir = null;
            int waitPid = 0;
            bool relaunch = false;
            string autoInstallDir = null;
            bool autoDesktop = true;
            bool autoLaunch = true;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--update-dir" && i + 1 < args.Length)
                {
                    updateDir = args[++i];
                }
                else if (args[i] == "--wait-pid" && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[++i], out parsed)) waitPid = parsed;
                }
                else if (args[i] == "--relaunch")
                {
                    relaunch = true;
                }
                else if (args[i] == "--install-dir" && i + 1 < args.Length)
                {
                    autoInstallDir = args[++i];
                }
                else if (args[i] == "--desktop" && i + 1 < args.Length)
                {
                    autoDesktop = args[++i] != "0";
                }
                else if (args[i] == "--launch" && i + 1 < args.Length)
                {
                    autoLaunch = args[++i] != "0";
                }
            }

            if (!string.IsNullOrEmpty(updateDir))
            {
                Application.Run(new SetupForm(updateDir, waitPid, relaunch, null, false, false));
            }
            else
            {
                Application.Run(new SetupForm(null, 0, false, autoInstallDir, autoDesktop, autoLaunch));
            }
        }
    }

    sealed class SubStream : Stream
    {
        private readonly Stream _base;
        private readonly long _start;
        private readonly long _length;
        private long _pos;

        public SubStream(Stream baseStream, long start, long length)
        {
            _base = baseStream;
            _start = start;
            _length = length;
            _pos = 0;
            _base.Seek(_start, SeekOrigin.Begin);
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return _length; } }

        public override long Position
        {
            get { return _pos; }
            set { Seek(value, SeekOrigin.Begin); }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remaining = _length - _pos;
            if (remaining <= 0) return 0;
            if (count > remaining) count = (int)remaining;
            _base.Seek(_start + _pos, SeekOrigin.Begin);
            int read = _base.Read(buffer, offset, count);
            _pos += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long target = _pos;
            if (origin == SeekOrigin.Begin) target = offset;
            else if (origin == SeekOrigin.Current) target = _pos + offset;
            else if (origin == SeekOrigin.End) target = _length + offset;
            if (target < 0) target = 0;
            if (target > _length) target = _length;
            _pos = target;
            _base.Seek(_start + _pos, SeekOrigin.Begin);
            return _pos;
        }

        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }

    class SetupForm : Form
    {
        private readonly bool _isUpdateMode;
        private readonly string _updateDir;
        private readonly int _waitPid;
        private readonly bool _relaunch;
        private readonly string _autoInstallDir;
        private readonly bool _autoDesktop;
        private readonly bool _autoLaunch;

        private readonly Color BgColor = Color.FromArgb(15, 18, 24);
        private readonly Color PanelColor = Color.FromArgb(24, 29, 39);
        private readonly Color BorderColor = Color.FromArgb(42, 49, 66);
        private readonly Color TextColor = Color.FromArgb(232, 237, 247);
        private readonly Color MutedColor = Color.FromArgb(148, 163, 184);
        private readonly Color AccentColor = Color.FromArgb(88, 101, 242);
        private readonly Color GreenColor = Color.FromArgb(35, 165, 90);
        private readonly Color AmberColor = Color.FromArgb(245, 158, 11);

        private TextBox _txtPath;
        private Button _btnBrowse;
        private CheckBox _chkDesktop;
        private CheckBox _chkLaunch;
        private Label _lblGpuStatus;
        private Label _lblStatus;
        private ProgressBar _progress;
        private Button _btnInstall;
        private Button _btnClose;

        private bool _working;
        private bool _completed;

        [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        public SetupForm(string updateDir, int waitPid, bool relaunch, string autoInstallDir, bool autoDesktop, bool autoLaunch)
        {
            _isUpdateMode = !string.IsNullOrEmpty(updateDir);
            _updateDir = updateDir;
            _waitPid = waitPid;
            _relaunch = relaunch;
            _autoInstallDir = autoInstallDir;
            _autoDesktop = autoDesktop;
            _autoLaunch = autoLaunch;

            Text = _isUpdateMode ? "HeyST Studio — Güncelleniyor" : "HeyST Studio — Kurulum Sihirbazı";
            ClientSize = _isUpdateMode ? new Size(460, 175) : new Size(540, 395);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = BgColor;
            ForeColor = TextColor;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            BuildUi();
            if (!_isUpdateMode)
            {
                DetectGpuAsync();
                if (!string.IsNullOrEmpty(_autoInstallDir))
                {
                    _txtPath.Text = _autoInstallDir;
                    _chkDesktop.Checked = _autoDesktop;
                    _chkLaunch.Checked = _autoLaunch;
                    Shown += delegate { BeginInstall(_autoInstallDir, _autoDesktop); };
                }
            }
            else
            {
                Shown += delegate { StartUpdateWorker(); };
            }
        }

        private void BuildUi()
        {
            if (_isUpdateMode)
            {
                Label title = new Label();
                title.Text = "HeyST Studio Güncelleniyor...";
                title.Font = new Font("Segoe UI", 13f, FontStyle.Bold);
                title.ForeColor = TextColor;
                title.Location = new Point(22, 20);
                title.AutoSize = true;
                Controls.Add(title);

                Label sub = new Label();
                sub.Text = "Verileriniz (data, models, backups) güvenle korunur.";
                sub.ForeColor = MutedColor;
                sub.Location = new Point(24, 50);
                sub.AutoSize = true;
                Controls.Add(sub);

                _progress = new ProgressBar();
                _progress.Location = new Point(24, 86);
                _progress.Size = new Size(412, 22);
                _progress.Minimum = 0;
                _progress.Maximum = 100;
                Controls.Add(_progress);

                _lblStatus = new Label();
                _lblStatus.Text = "Uygulamanın kapanması bekleniyor...";
                _lblStatus.ForeColor = MutedColor;
                _lblStatus.Location = new Point(24, 120);
                _lblStatus.Size = new Size(412, 24);
                Controls.Add(_lblStatus);
                return;
            }

            // Header
            Panel header = new Panel();
            header.BackColor = PanelColor;
            header.Location = new Point(0, 0);
            header.Size = new Size(ClientSize.Width, 72);
            Controls.Add(header);

            Label hTitle = new Label();
            hTitle.Text = "HeyST Studio";
            hTitle.Font = new Font("Segoe UI", 16f, FontStyle.Bold);
            hTitle.ForeColor = TextColor;
            hTitle.Location = new Point(24, 14);
            hTitle.AutoSize = true;
            header.Controls.Add(hTitle);

            Label hSub = new Label();
            hSub.Text = "Çevrimdışı Kurulum • Sıfır Kayıt Defteri • Gömülü RTX CUDA Motoru";
            hSub.Font = new Font("Segoe UI", 8.8f);
            hSub.ForeColor = MutedColor;
            hSub.Location = new Point(25, 45);
            hSub.AutoSize = true;
            header.Controls.Add(hSub);

            // GPU Check Card
            Panel gpuCard = new Panel();
            gpuCard.BackColor = PanelColor;
            gpuCard.Location = new Point(24, 88);
            gpuCard.Size = new Size(492, 54);
            Controls.Add(gpuCard);

            Label gpuTitle = new Label();
            gpuTitle.Text = "Ekran Kartı Kontrolü";
            gpuTitle.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            gpuTitle.ForeColor = TextColor;
            gpuTitle.Location = new Point(12, 8);
            gpuTitle.AutoSize = true;
            gpuCard.Controls.Add(gpuTitle);

            _lblGpuStatus = new Label();
            _lblGpuStatus.Text = "GPU algılanıyor...";
            _lblGpuStatus.ForeColor = MutedColor;
            _lblGpuStatus.Location = new Point(12, 29);
            _lblGpuStatus.Size = new Size(468, 20);
            gpuCard.Controls.Add(_lblGpuStatus);

            // Install path
            Label lblDir = new Label();
            lblDir.Text = "Kurulum Klasörü (Sıfır Kayıt Defteri, tüm veriler bu klasörde tutulur):";
            lblDir.ForeColor = TextColor;
            lblDir.Location = new Point(24, 158);
            lblDir.AutoSize = true;
            Controls.Add(lblDir);

            _txtPath = new TextBox();
            _txtPath.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "HeyST-Studio");
            _txtPath.BackColor = PanelColor;
            _txtPath.ForeColor = TextColor;
            _txtPath.BorderStyle = BorderStyle.FixedSingle;
            _txtPath.Location = new Point(24, 182);
            _txtPath.Size = new Size(396, 26);
            Controls.Add(_txtPath);

            _btnBrowse = new Button();
            _btnBrowse.Text = "Seç...";
            _btnBrowse.BackColor = PanelColor;
            _btnBrowse.ForeColor = TextColor;
            _btnBrowse.FlatStyle = FlatStyle.Flat;
            _btnBrowse.FlatAppearance.BorderColor = BorderColor;
            _btnBrowse.Location = new Point(428, 181);
            _btnBrowse.Size = new Size(88, 27);
            _btnBrowse.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "HeyST Studio kurulum klasörünü seçin";
                    fbd.SelectedPath = _txtPath.Text;
                    if (fbd.ShowDialog(this) == DialogResult.OK)
                    {
                        string chosen = fbd.SelectedPath;
                        if (!chosen.EndsWith("HeyST-Studio", StringComparison.OrdinalIgnoreCase))
                        {
                            _txtPath.Text = Path.Combine(chosen, "HeyST-Studio");
                        }
                        else
                        {
                            _txtPath.Text = chosen;
                        }
                    }
                }
            };
            Controls.Add(_btnBrowse);

            // Options
            _chkDesktop = new CheckBox();
            _chkDesktop.Text = "Masaüstü kısayolu oluştur (HeyST Studio)";
            _chkDesktop.Checked = true;
            _chkDesktop.ForeColor = TextColor;
            _chkDesktop.Location = new Point(24, 222);
            _chkDesktop.AutoSize = true;
            Controls.Add(_chkDesktop);

            _chkLaunch = new CheckBox();
            _chkLaunch.Text = "Kurulum bitince HeyST Studio'yu başlat";
            _chkLaunch.Checked = true;
            _chkLaunch.ForeColor = TextColor;
            _chkLaunch.Location = new Point(24, 248);
            _chkLaunch.AutoSize = true;
            Controls.Add(_chkLaunch);

            // Progress
            _progress = new ProgressBar();
            _progress.Location = new Point(24, 286);
            _progress.Size = new Size(492, 20);
            _progress.Minimum = 0;
            _progress.Maximum = 100;
            Controls.Add(_progress);

            _lblStatus = new Label();
            _lblStatus.Text = "Kuruluma hazır.";
            _lblStatus.ForeColor = MutedColor;
            _lblStatus.Location = new Point(24, 312);
            _lblStatus.Size = new Size(492, 22);
            Controls.Add(_lblStatus);

            // Buttons
            _btnClose = new Button();
            _btnClose.Text = "Kapat";
            _btnClose.BackColor = PanelColor;
            _btnClose.ForeColor = TextColor;
            _btnClose.FlatStyle = FlatStyle.Flat;
            _btnClose.FlatAppearance.BorderColor = BorderColor;
            _btnClose.Location = new Point(306, 344);
            _btnClose.Size = new Size(100, 34);
            _btnClose.Click += delegate { if (!_working) Close(); };
            Controls.Add(_btnClose);

            _btnInstall = new Button();
            _btnInstall.Text = "Kur";
            _btnInstall.BackColor = AccentColor;
            _btnInstall.ForeColor = Color.White;
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _btnInstall.Location = new Point(416, 344);
            _btnInstall.Size = new Size(100, 34);
            _btnInstall.Click += OnInstallClick;
            Controls.Add(_btnInstall);
        }

        private void DetectGpuAsync()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool hasRtx = false;
                string summary = "NVIDIA RTX GPU algılanamadı (kurulum yine de devam edebilir).";
                try
                {
                    string smi = RunProcessCapture("nvidia-smi", "--query-gpu=name,memory.total --format=csv,noheader,nounits");
                    if (!string.IsNullOrEmpty(smi))
                    {
                        string line = smi.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0];
                        string[] parts = line.Split(',');
                        string name = parts.Length > 0 ? parts[0].Trim() : line.Trim();
                        string mem = parts.Length > 1 ? parts[1].Trim() : "";
                        int vramMb;
                        string vramTxt = int.TryParse(mem, out vramMb) ? string.Format(" ({0:0.0} GB VRAM)", vramMb / 1024.0) : "";
                        summary = name + vramTxt;
                        hasRtx = name.IndexOf("RTX", StringComparison.OrdinalIgnoreCase) >= 0;
                        if (!hasRtx && name.IndexOf("NVIDIA", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            summary += " — RTX dışı NVIDIA GPU algılandı.";
                        }
                    }
                    else
                    {
                        using (ManagementObjectSearcher searcher = new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController"))
                        {
                            List<string> names = new List<string>();
                            foreach (ManagementObject obj in searcher.Get())
                            {
                                object n = obj["Name"];
                                if (n != null) names.Add(n.ToString());
                            }
                            if (names.Count > 0)
                            {
                                summary = string.Join(" / ", names.ToArray()) + " (CUDA RTX önerilir)";
                                foreach (string n in names)
                                {
                                    if (n.IndexOf("RTX", StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        hasRtx = true;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
                catch { }

                SafeInvoke(delegate
                {
                    _lblGpuStatus.Text = (hasRtx ? "✓ " : "⚠ ") + summary;
                    _lblGpuStatus.ForeColor = hasRtx ? GreenColor : AmberColor;
                });
            });
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            if (_completed)
            {
                if (_chkLaunch.Checked) LaunchApp(_txtPath.Text.Trim());
                Close();
                return;
            }
            if (_working) return;

            string targetDir = _txtPath.Text.Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show(this, "Lütfen geçerli bir kurulum klasörü seçin.", "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool createDesktop = _chkDesktop.Checked;
            bool launchAfter = _chkLaunch.Checked;

            if (!CanWriteToDirectory(targetDir) && !IsAdmin())
            {
                try
                {
                    string selfExe = Assembly.GetExecutingAssembly().Location;
                    ProcessStartInfo psi = new ProcessStartInfo(selfExe);
                    psi.Arguments = string.Format("--install-dir \"{0}\" --desktop {1} --launch {2}", targetDir.TrimEnd('\\'), createDesktop ? "1" : "0", launchAfter ? "1" : "0");
                    psi.Verb = "runas";
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                    Close();
                }
                catch
                {
                    MessageBox.Show(this, "Seçilen klasöre yazmak için yönetici izni gerekiyor.\nİsterseniz başka bir klasör (ör. D:\\HeyST-Studio) seçebilirsiniz.", "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                return;
            }

            BeginInstall(targetDir, createDesktop);
        }

        private void BeginInstall(string targetDir, bool createDesktop)
        {
            if (_working) return;
            _working = true;
            _btnInstall.Enabled = false;
            _btnClose.Enabled = false;
            _btnBrowse.Enabled = false;
            _txtPath.Enabled = false;
            _chkDesktop.Enabled = false;

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Directory.CreateDirectory(targetDir);
                    GrantUsersModifyPermission(targetDir);
                    ExtractEmbeddedArchive(targetDir, false);

                    string dataDir = Path.Combine(targetDir, "data");
                    string modelsDir = Path.Combine(targetDir, "models");
                    string backupsDir = Path.Combine(targetDir, "backups");
                    Directory.CreateDirectory(dataDir);
                    Directory.CreateDirectory(modelsDir);
                    Directory.CreateDirectory(backupsDir);
                    ApplyNotIndexed(dataDir);
                    ApplyNotIndexed(backupsDir);

                    if (createDesktop)
                    {
                        CreateDesktopShortcut(targetDir);
                    }
                    RefreshShellIconCache();

                    SafeInvoke(delegate
                    {
                        _working = false;
                        _completed = true;
                        _progress.Value = 100;
                        _lblStatus.Text = "Kurulum başarıyla tamamlandı!";
                        _lblStatus.ForeColor = GreenColor;
                        _btnInstall.Text = _chkLaunch.Checked ? "Başlat ve Kapat" : "Tamam";
                        _btnInstall.BackColor = GreenColor;
                        _btnInstall.Enabled = true;
                        _btnClose.Enabled = true;
                    });
                }
                catch (Exception ex)
                {
                    SafeInvoke(delegate
                    {
                        _working = false;
                        _lblStatus.Text = "Hata: " + ex.Message;
                        _lblStatus.ForeColor = AmberColor;
                        _btnInstall.Enabled = true;
                        _btnClose.Enabled = true;
                        _btnBrowse.Enabled = true;
                        _txtPath.Enabled = true;
                        _chkDesktop.Enabled = true;
                    });
                }
            });
        }

        private void StartUpdateWorker()
        {
            _working = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    if (_waitPid > 0)
                    {
                        SetStatus("Uygulamanın kapanması bekleniyor...");
                        WaitForPidExit(_waitPid, 30000);
                    }
                    Thread.Sleep(500);
                    KillProcessesInsideDir(_updateDir);

                    SetStatus("Yeni sürüm dosyaları çıkarılıyor...");
                    ExtractEmbeddedArchive(_updateDir, true);

                    string dataDir = Path.Combine(_updateDir, "data");
                    string backupsDir = Path.Combine(_updateDir, "backups");
                    Directory.CreateDirectory(dataDir);
                    Directory.CreateDirectory(backupsDir);
                    ApplyNotIndexed(dataDir);
                    ApplyNotIndexed(backupsDir);
                    RefreshShellIconCache();

                    SetStatus("Güncelleme tamamlandı!");
                    SafeInvoke(delegate { _progress.Value = 100; });

                    if (_relaunch)
                    {
                        LaunchApp(_updateDir);
                    }

                    ScheduleSelfCleanupIfInStaging(_updateDir);
                    SafeInvoke(delegate { _working = false; Close(); });
                }
                catch (Exception ex)
                {
                    SafeInvoke(delegate
                    {
                        _working = false;
                        MessageBox.Show(this, "Güncelleme sırasında hata oluştu:\n" + ex.Message, "HeyST Studio Güncelleyici", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        Close();
                    });
                }
            });
        }

        private void ExtractEmbeddedArchive(string targetDir, bool preserveUserData)
        {
            string selfExe = Assembly.GetExecutingAssembly().Location;
            using (FileStream fs = new FileStream(selfExe, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length < Program.FooterSize)
                    throw new InvalidOperationException("Kurulum dosyası bozuk veya eksik (paket sonu bulunamadı).");

                fs.Seek(-Program.FooterSize, SeekOrigin.End);
                byte[] footer = new byte[Program.FooterSize];
                if (fs.Read(footer, 0, Program.FooterSize) != Program.FooterSize)
                    throw new InvalidOperationException("Kurulum dosyası başlığı okunamadı.");

                for (int i = 0; i < 8; i++)
                {
                    if (footer[i] != Program.Magic[i])
                        throw new InvalidOperationException("Bu kurulum dosyası gömülü uygulama paketini içermiyor.");
                }

                long zipOffset = (long)BitConverter.ToUInt64(footer, 8);
                long zipLength = (long)BitConverter.ToUInt64(footer, 16);
                if (zipOffset <= 0 || zipLength <= 0 || zipOffset + zipLength > fs.Length)
                    throw new InvalidOperationException("Gömülü arşiv boyutları geçersiz.");

                using (SubStream sub = new SubStream(fs, zipOffset, zipLength))
                using (ZipArchive archive = new ZipArchive(sub, ZipArchiveMode.Read))
                {
                    int total = archive.Entries.Count;
                    int done = 0;
                    string targetRoot = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        done++;
                        string norm = entry.FullName.Replace('/', '\\');

                        if (preserveUserData)
                        {
                            string lower = norm.ToLowerInvariant();
                            if (lower.StartsWith("data\\") || lower.StartsWith("models\\") ||
                                lower.StartsWith("backups\\") || lower.StartsWith("_staging\\"))
                            {
                                continue;
                            }
                        }

                        string destPath = Path.GetFullPath(Path.Combine(targetDir, norm));
                        if (!destPath.StartsWith(targetRoot, StringComparison.OrdinalIgnoreCase))
                            continue;

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(destPath);
                            continue;
                        }

                        string parent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);

                        ExtractEntryWithRetry(entry, destPath);

                        if (done % 10 == 0 || done == total)
                        {
                            int pct = total > 0 ? Math.Min(99, (int)((done * 100L) / total)) : 0;
                            string label = entry.Name;
                            SafeInvoke(delegate
                            {
                                _progress.Value = pct;
                                _lblStatus.Text = string.Format("Çıkarılıyor ({0}%): {1}", pct, label);
                            });
                        }
                    }
                }
            }
        }

        private static void ExtractEntryWithRetry(ZipArchiveEntry entry, string destPath)
        {
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    entry.ExtractToFile(destPath, true);
                    return;
                }
                catch (IOException)
                {
                    if (attempt == 4) throw;
                    Thread.Sleep(350);
                }
            }
        }

        private static void WaitForPidExit(int pid, int timeoutMs)
        {
            try
            {
                Process p = Process.GetProcessById(pid);
                if (!p.HasExited) p.WaitForExit(timeoutMs);
            }
            catch { }
        }

        private static void KillProcessesInsideDir(string dir)
        {
            string normDir = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string[] names = { "HeyST Studio", "llama-server", "st-job-guard" };
            foreach (string name in names)
            {
                try
                {
                    Process[] procs = Process.GetProcessesByName(name);
                    foreach (Process p in procs)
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

        private static void CreateDesktopShortcut(string targetDir)
        {
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnkPath = Path.Combine(desktop, "HeyST Studio.lnk");
                string exePath = Path.Combine(targetDir, "HeyST Studio.exe");

                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { targetDir });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "HeyST Studio" });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                Marshal.FinalReleaseComObject(shortcut);
                Marshal.FinalReleaseComObject(shell);
            }
            catch { }
        }

        private static void ApplyNotIndexed(string dir)
        {
            RunProcessHidden("attrib", "+I \"" + dir + "\"");
        }

        private static bool IsAdmin()
        {
            try
            {
                using (WindowsIdentity id = WindowsIdentity.GetCurrent())
                {
                    WindowsPrincipal principal = new WindowsPrincipal(id);
                    return principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch { return false; }
        }

        private static bool CanWriteToDirectory(string dir)
        {
            try
            {
                string check = dir;
                while (!string.IsNullOrEmpty(check) && !Directory.Exists(check))
                {
                    string parent = Path.GetDirectoryName(check);
                    if (parent == check) break;
                    check = parent;
                }
                if (string.IsNullOrEmpty(check) || !Directory.Exists(check)) return false;
                string probe = Path.Combine(check, ".heyst-write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch { return false; }
        }

        private static void GrantUsersModifyPermission(string dir)
        {
            // S-1-5-32-545 = BUILTIN\Users (tum Windows dillerinde gecerli)
            RunProcessHidden("icacls", "\"" + dir.TrimEnd('\\') + "\" /grant *S-1-5-32-545:(OI)(CI)M /Q");
        }

        private static void RefreshShellIconCache()
        {
            try
            {
                SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
            }
            catch { }
            RunProcessHidden("ie4uinit.exe", "-show");
        }

        private static void LaunchApp(string targetDir)
        {
            string exe = Path.Combine(targetDir, "HeyST Studio.exe");
            if (File.Exists(exe))
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe);
                psi.WorkingDirectory = targetDir;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
        }

        private static void ScheduleSelfCleanupIfInStaging(string updateDir)
        {
            try
            {
                string selfExe = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                string stagingUpdate = Path.GetFullPath(Path.Combine(updateDir, "_staging", "update"));
                if (selfExe.StartsWith(stagingUpdate, StringComparison.OrdinalIgnoreCase))
                {
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + stagingUpdate + "\"");
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    Process.Start(psi);
                }
            }
            catch { }
        }

        private static void RunProcessHidden(string fileName, string args)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(fileName, args);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process p = Process.Start(psi))
                {
                    if (p != null) p.WaitForExit(5000);
                }
            }
            catch { }
        }

        private static string RunProcessCapture(string fileName, string args)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(fileName, args);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return "";
                    string output = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(4000);
                    return output.Trim();
                }
            }
            catch { return ""; }
        }

        private void SetStatus(string text)
        {
            SafeInvoke(delegate { _lblStatus.Text = text; });
        }

        private void SafeInvoke(Action action)
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired) Invoke(action);
                else action();
            }
            catch { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (_working)
            {
                e.Cancel = true;
                return;
            }
            base.OnFormClosing(e);
        }
    }
}
