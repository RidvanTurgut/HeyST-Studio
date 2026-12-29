using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("HeyST Studio Kaldırıcı")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.2.2.0")]
[assembly: AssemblyFileVersion("0.2.2.0")]

namespace HeySTUninstall
{
    sealed class UninstLangMeta
    {
        public string Code, WinTitle, HeaderTitle, FolderLabel, UacWarn, InvalidDir, KeepTitle, KeepDesc, DelTitle, DelDesc, Cancel, Uninstall, ConfirmDel, ConfirmKeep, ConfirmTitle, Stopping, Done;
    }

    static class UninstI18n
    {
        private static readonly UninstLangMeta[] Langs = new[]
        {
            new UninstLangMeta { Code="en", WinTitle="HeyST Studio — Uninstall", HeaderTitle="HeyST Studio Uninstaller", FolderLabel="Folder: ", UacWarn="Administrator permission is required to uninstall from this folder. Please accept the UAC prompt.", InvalidDir="This folder does not appear to be a valid HeyST Studio installation. Uninstall was aborted for safety.", KeepTitle="Keep Data (Recommended)", KeepDesc="Only app files and desktop shortcut are removed.\ndata/, models/, and backups/ folders are preserved.", DelTitle="Delete Everything", DelDesc="All models, chats, backups, and the app folder are permanently deleted.", Cancel="Cancel", Uninstall="Uninstall", ConfirmDel="All chats, characters, models, and backups will be PERMANENTLY deleted.\nDo you want to continue?", ConfirmKeep="HeyST Studio app files will be removed (data, models, and backups will be kept).\nDo you want to continue?", ConfirmTitle="Uninstall HeyST Studio", Stopping="Checking running processes...", Done="HeyST Studio was successfully uninstalled." },
            new UninstLangMeta { Code="tr", WinTitle="HeyST Studio — Kaldır", HeaderTitle="HeyST Studio Kaldırıcı", FolderLabel="Klasör: ", UacWarn="Bu klasörü kaldırmak için yönetici izni gerekiyor. Lütfen UAC onayını verin.", InvalidDir="Bu klasör geçerli bir HeyST Studio kurulumu gibi görünmüyor. Güvenlik için kaldırma işlemi durduruldu.", KeepTitle="Verileri Koru (Önerilen)", KeepDesc="Yalnızca uygulama dosyaları ve masaüstü kısayolu silinir.\ndata/, models/ ve backups/ klasörleri korunur.", DelTitle="Her Şeyi Sil", DelDesc="Tüm modeller, sohbetler, yedekler ve uygulama klasörü kalıcı olarak silinir.", Cancel="İptal", Uninstall="Kaldır", ConfirmDel="Tüm sohbetler, karakterler, modeller ve yedekler KALICI OLARAK silinecek.\nDevam etmek istiyor musunuz?", ConfirmKeep="HeyST Studio uygulama dosyaları kaldırılacak (data, models ve backups korunacak).\nDevam etmek istiyor musunuz?", ConfirmTitle="HeyST Studio Kaldır", Stopping="Çalışan süreçler kontrol ediliyor...", Done="HeyST Studio başarıyla kaldırıldı." },
            new UninstLangMeta { Code="de", WinTitle="HeyST Studio — Deinstallieren", HeaderTitle="HeyST Studio Deinstallation", FolderLabel="Ordner: ", UacWarn="Für die Deinstallation werden Administratorrechte benötigt. Bitte bestätigen Sie die UAC-Abfrage.", InvalidDir="Dieser Ordner scheint keine gültige HeyST Studio-Installation zu sein. Die Deinstallation wurde aus Sicherheitsgründen abgebrochen.", KeepTitle="Daten behalten (Empfohlen)", KeepDesc="Nur App-Dateien und Desktop-Verknüpfung werden entfernt.\ndata/, models/ und backups/ bleiben erhalten.", DelTitle="Alles löschen", DelDesc="Alle Modelle, Chats, Backups und der App-Ordner werden dauerhaft gelöscht.", Cancel="Abbrechen", Uninstall="Deinstallieren", ConfirmDel="Alle Chats, Charaktere, Modelle und Backups werden DAUERHAFT gelöscht.\nMöchten Sie fortfahren?", ConfirmKeep="HeyST Studio-App-Dateien werden entfernt (data, models und backups bleiben erhalten).\nMöchten Sie fortfahren?", ConfirmTitle="HeyST Studio deinstallieren", Stopping="Laufende Prozesse werden geprüft...", Done="HeyST Studio wurde erfolgreich deinstalliert." },
            new UninstLangMeta { Code="es", WinTitle="HeyST Studio — Desinstalar", HeaderTitle="Desinstalador de HeyST Studio", FolderLabel="Carpeta: ", UacWarn="Se requieren permisos de administrador para desinstalar esta carpeta. Acepte el aviso de UAC.", InvalidDir="Esta carpeta no parece ser una instalación válida de HeyST Studio. La desinstalación se canceló por seguridad.", KeepTitle="Conservar datos (Recomendado)", KeepDesc="Solo se eliminan los archivos de la app y el acceso directo.\ndata/, models/ y backups/ se conservan.", DelTitle="Eliminar todo", DelDesc="Todos los modelos, chats, copias de seguridad y la carpeta se eliminarán.", Cancel="Cancelar", Uninstall="Desinstalar", ConfirmDel="Todos los chats, personajes, modelos y copias de seguridad se eliminarán PERMANENTEMENTE.\n¿Desea continuar?", ConfirmKeep="Se eliminarán los archivos de la app (data, models y backups se conservarán).\n¿Desea continuar?", ConfirmTitle="Desinstalar HeyST Studio", Stopping="Comprobando procesos activos...", Done="HeyST Studio se desinstaló correctamente." },
            new UninstLangMeta { Code="fr", WinTitle="HeyST Studio — Désinstaller", HeaderTitle="Désinstalleur HeyST Studio", FolderLabel="Dossier : ", UacWarn="Des droits d'administrateur sont requis pour désinstaller ce dossier. Veuillez accepter l'invite UAC.", InvalidDir="Ce dossier ne semble pas être une installation valide de HeyST Studio. La désinstallation a été annulée par sécurité.", KeepTitle="Conserver les données (Recommandé)", KeepDesc="Seuls les fichiers de l'app et le raccourci sont supprimés.\ndata/, models/ et backups/ sont conservés.", DelTitle="Tout supprimer", DelDesc="Tous les modèles, chats, sauvegardes et le dossier seront supprimés définitivement.", Cancel="Annuler", Uninstall="Désinstaller", ConfirmDel="Tous les chats, personnages, modèles et sauvegardes seront supprimés DÉFINITIVEMENT.\nVoulez-vous continuer ?", ConfirmKeep="Les fichiers de HeyST Studio seront supprimés (data, models et backups conservés).\nVoulez-vous continuer ?", ConfirmTitle="Désinstaller HeyST Studio", Stopping="Vérification des processus...", Done="HeyST Studio a été désinstallé avec succès." },
            new UninstLangMeta { Code="it", WinTitle="HeyST Studio — Disinstalla", HeaderTitle="Disinstallazione HeyST Studio", FolderLabel="Cartella: ", UacWarn="Sono necessari i permessi di amministratore per disinstallare questa cartella.", InvalidDir="Questa cartella non sembra essere un'installazione valida di HeyST Studio. Disinstallazione annullata per sicurezza.", KeepTitle="Mantieni dati (Consigliato)", KeepDesc="Vengono rimossi solo i file dell'app e il collegamento.\ndata/, models/ e backups/ restano intatti.", DelTitle="Elimina tutto", DelDesc="Tutti i modelli, le chat, i backup e la cartella verranno eliminati definitivamente.", Cancel="Annulla", Uninstall="Disinstalla", ConfirmDel="Tutte le chat, i personaggi, i modelli e i backup verranno eliminati PERMANENTEMENTE.\nContinuare?", ConfirmKeep="I file dell'app verranno rimossi (data, models e backups saranno conservati).\nContinuare?", ConfirmTitle="Disinstalla HeyST Studio", Stopping="Controllo processi in esecuzione...", Done="HeyST Studio è stato disinstallato con successo." },
            new UninstLangMeta { Code="pt", WinTitle="HeyST Studio — Desinstalar", HeaderTitle="Desinstalador HeyST Studio", FolderLabel="Pasta: ", UacWarn="Permissão de administrador necessária para desinstalar esta pasta.", InvalidDir="Esta pasta não parece ser uma instalação válida do HeyST Studio. A desinstalação foi cancelada por segurança.", KeepTitle="Manter dados (Recomendado)", KeepDesc="Apenas os arquivos do app e o atalho serão removidos.\ndata/, models/ e backups/ serão mantidos.", DelTitle="Excluir tudo", DelDesc="Todos os modelos, chats, backups e a pasta serão excluídos permanentemente.", Cancel="Cancelar", Uninstall="Desinstalar", ConfirmDel="Todos os chats, personagens, modelos e backups serão excluídos PERMANENTEMENTE.\nDeseja continuar?", ConfirmKeep="Os arquivos do app serão removidos (data, models e backups serão mantidos).\nDeseja continuar?", ConfirmTitle="Desinstalar HeyST Studio", Stopping="Verificando processos em execução...", Done="HeyST Studio foi desinstalado com sucesso." },
            new UninstLangMeta { Code="ru", WinTitle="HeyST Studio — Удаление", HeaderTitle="Удаление HeyST Studio", FolderLabel="Папка: ", UacWarn="Для удаления из этой папки требуются права администратора.", InvalidDir="Эта папка не похожа на корректную установку HeyST Studio. Удаление отменено из соображений безопасности.", KeepTitle="Сохранить данные (Рекомендуется)", KeepDesc="Удаляются только файлы приложения и ярлык.\ndata/, models/ и backups/ сохраняются.", DelTitle="Удалить всё", DelDesc="Все модели, чаты, резервные копии и папка будут удалены навсегда.", Cancel="Отмена", Uninstall="Удалить", ConfirmDel="Все чаты, персонажи, модели и резервные копии будут УДАЛЕНЫ НАВСЕГДА.\nПродолжить?", ConfirmKeep="Файлы приложения будут удалены (data, models и backups сохранятся).\nПродолжить?", ConfirmTitle="Удаление HeyST Studio", Stopping="Проверка запущенных процессов...", Done="HeyST Studio успешно удалён." },
            new UninstLangMeta { Code="zh-CN", WinTitle="HeyST Studio — 卸载", HeaderTitle="HeyST Studio 卸载程序", FolderLabel="目录：", UacWarn="从此目录卸载需要管理员权限，请同意 UAC 提示。", InvalidDir="此目录似乎不是有效的 HeyST Studio 安装目录。出于安全考虑已取消卸载。", KeepTitle="保留数据（推荐）", KeepDesc="仅删除应用文件和桌面快捷方式。\ndata/、models/ 和 backups/ 将被保留。", DelTitle="删除全部", DelDesc="所有模型、对话、备份和应用目录将被永久删除。", Cancel="取消", Uninstall="卸载", ConfirmDel="所有对话、角色、模型和备份将被永久删除。\n是否继续？", ConfirmKeep="将删除 HeyST Studio 应用文件（保留 data、models 和 backups）。\n是否继续？", ConfirmTitle="卸载 HeyST Studio", Stopping="正在检查运行中的进程...", Done="HeyST Studio 已成功卸载。" },
            new UninstLangMeta { Code="ja", WinTitle="HeyST Studio — アンインストール", HeaderTitle="HeyST Studio アンインストーラー", FolderLabel="フォルダ: ", UacWarn="このフォルダからアンインストールするには管理者権限が必要です。", InvalidDir="このフォルダは有効な HeyST Studio のインストール先ではないようです。安全のためアンインストールを中止しました。", KeepTitle="データを残す（推奨）", KeepDesc="アプリ本体とショートカットのみ削除します。\ndata/、models/、backups/ は保持されます。", DelTitle="すべて削除", DelDesc="すべてのモデル、チャット、バックアップ、フォルダが完全に削除されます。", Cancel="キャンセル", Uninstall="アンインストール", ConfirmDel="すべてのチャット、キャラ、モデル、バックアップが完全に削除されます。\n続行しますか？", ConfirmKeep="アプリ本体を削除します（data、models、backups は保持されます）。\n続行しますか？", ConfirmTitle="HeyST Studio のアンインストール", Stopping="実行中のプロセスを確認しています...", Done="HeyST Studio は正常にアンインストールされました。" },
            new UninstLangMeta { Code="ko", WinTitle="HeyST Studio — 제거", HeaderTitle="HeyST Studio 제거 프로그램", FolderLabel="폴더: ", UacWarn="이 폴더에서 제거하려면 관리자 권한이 필요합니다.", InvalidDir="이 폴더는 올바른 HeyST Studio 설치 폴더가 아닌 것 같습니다. 안전을 위해 제거가 취소되었습니다.", KeepTitle="데이터 유지 (권장)", KeepDesc="앱 파일과 바탕 화면 바로가기만 삭제됩니다.\ndata/, models/, backups/ 폴더는 유지됩니다.", DelTitle="모두 삭제", DelDesc="모든 모델, 대화, 백업 및 앱 폴더가 영구 삭제됩니다.", Cancel="취소", Uninstall="제거", ConfirmDel="모든 대화, 캐릭터, 모델 및 백업이 영구적으로 삭제됩니다.\n계속하시겠습니까?", ConfirmKeep="앱 파일이 제거됩니다 (data, models, backups는 유지됩니다).\n계속하시겠습니까?", ConfirmTitle="HeyST Studio 제거", Stopping="실행 중인 프로세스 확인 중...", Done="HeyST Studio가 성공적으로 제거되었습니다." },
        };

        public static UninstLangMeta Resolve(string appDir)
        {
            string code = "";
            try
            {
                string cfgPath = Path.Combine(appDir, "data", "config.json");
                if (File.Exists(cfgPath))
                {
                    string raw = File.ReadAllText(cfgPath, Encoding.UTF8).TrimStart('\uFEFF');
                    Match m = Regex.Match(raw, "\"appLang\"\\s*:\\s*\"([^\"]+)\"");
                    if (m.Success) code = m.Groups[1].Value.Trim();
                }
            }
            catch { }

            if (string.IsNullOrEmpty(code))
            {
                try
                {
                    string name = CultureInfo.CurrentUICulture.Name.ToLowerInvariant();
                    code = name.StartsWith("zh") ? "zh-CN" : CultureInfo.CurrentUICulture.TwoLetterISOLanguageName.ToLowerInvariant();
                }
                catch { }
            }

            foreach (UninstLangMeta lm in Langs)
            {
                if (string.Equals(lm.Code, code, StringComparison.OrdinalIgnoreCase))
                    return lm;
            }
            return Langs[0]; // English fallback
        }
    }

    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            string origDesktopDir = "";
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--desktop-dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                    {
                        origDesktopDir = args[++i];
                    }
                }
            }

            string appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
            UninstLangMeta lm = UninstI18n.Resolve(appDir);

            if (!IsSafeUninstallDir(appDir))
            {
                MessageBox.Show(
                    lm.InvalidDir,
                    lm.ConfirmTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            if (!CanWriteDirectory(appDir))
            {
                try
                {
                    string desktop = !string.IsNullOrEmpty(origDesktopDir)
                        ? origDesktopDir
                        : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    ProcessStartInfo psi = new ProcessStartInfo(Assembly.GetExecutingAssembly().Location);
                    psi.Arguments = "--desktop-dir " + QuoteArg(desktop);
                    psi.UseShellExecute = true;
                    psi.Verb = "runas";
                    Process.Start(psi);
                    return;
                }
                catch
                {
                    MessageBox.Show(
                        lm.UacWarn,
                        lm.ConfirmTitle,
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                    return;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UninstallForm(lm, origDesktopDir));
        }

        public static bool IsSafeUninstallDir(string dir)
        {
            try
            {
                if (string.IsNullOrEmpty(dir)) return false;
                string full = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar);
                if (full.Length <= 3) return false;

                string root = Path.GetPathRoot(full);
                if (!string.IsNullOrEmpty(root))
                {
                    string normRoot = root.TrimEnd(Path.DirectorySeparatorChar);
                    if (string.Equals(full, normRoot, StringComparison.OrdinalIgnoreCase))
                        return false;
                }

                Environment.SpecialFolder[] blockedFolders = new[]
                {
                    Environment.SpecialFolder.Windows,
                    Environment.SpecialFolder.System,
                    Environment.SpecialFolder.SystemX86,
                    Environment.SpecialFolder.ProgramFiles,
                    Environment.SpecialFolder.ProgramFilesX86,
                    Environment.SpecialFolder.CommonProgramFiles,
                    Environment.SpecialFolder.UserProfile,
                    Environment.SpecialFolder.Desktop,
                    Environment.SpecialFolder.DesktopDirectory,
                    Environment.SpecialFolder.CommonDesktopDirectory,
                    Environment.SpecialFolder.MyDocuments,
                    Environment.SpecialFolder.Personal,
                    Environment.SpecialFolder.ApplicationData,
                    Environment.SpecialFolder.LocalApplicationData,
                    Environment.SpecialFolder.CommonApplicationData,
                    Environment.SpecialFolder.StartMenu,
                    Environment.SpecialFolder.Programs
                };
                foreach (Environment.SpecialFolder sf in blockedFolders)
                {
                    try
                    {
                        string p = Environment.GetFolderPath(sf);
                        if (string.IsNullOrEmpty(p)) continue;
                        string normP = Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar);
                        if (string.Equals(full, normP, StringComparison.OrdinalIgnoreCase))
                            return false;
                    }
                    catch { }
                }

                string tempPath = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
                if (string.Equals(full, tempPath, StringComparison.OrdinalIgnoreCase))
                    return false;

                bool hasExe = File.Exists(Path.Combine(full, "HeyST Studio.exe"));
                bool hasAsar = File.Exists(Path.Combine(full, "resources", "app.asar"));
                bool hasGuard = File.Exists(Path.Combine(full, "resources", "bin", "st-job-guard.exe"));
                return hasExe || hasAsar || hasGuard;
            }
            catch
            {
                return false;
            }
        }

        private static string QuoteArg(string arg)
        {
            if (arg == null) return "\"\"";
            string s = arg.Replace("\"", "\\\"");
            int bs = 0;
            for (int i = s.Length - 1; i >= 0 && s[i] == '\\'; i--) bs++;
            if (bs > 0) s += new string('\\', bs);
            return "\"" + s + "\"";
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
        private readonly string _origDesktopDir;
        private readonly UninstLangMeta _lm;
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
        private bool _working;

        public UninstallForm(UninstLangMeta lm, string origDesktopDir)
        {
            _lm = lm;
            _origDesktopDir = origDesktopDir ?? "";
            _appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);

            Text = _lm.WinTitle;
            ClientSize = new Size(510, 304);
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
            title.Text = _lm.HeaderTitle;
            title.Font = new Font("Segoe UI", 14f, FontStyle.Bold);
            title.ForeColor = TextColor;
            title.Location = new Point(22, 12);
            title.AutoSize = true;
            header.Controls.Add(title);

            Label pathLbl = new Label();
            pathLbl.Text = _lm.FolderLabel + _appDir;
            pathLbl.Font = new Font("Segoe UI", 8.5f);
            pathLbl.ForeColor = MutedColor;
            pathLbl.Location = new Point(23, 40);
            pathLbl.Size = new Size(466, 18);
            pathLbl.AutoEllipsis = true;
            header.Controls.Add(pathLbl);

            _rbKeepData = new RadioButton();
            _rbKeepData.Text = _lm.KeepTitle;
            _rbKeepData.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _rbKeepData.Checked = true;
            _rbKeepData.ForeColor = TextColor;
            _rbKeepData.Location = new Point(24, 84);
            _rbKeepData.AutoSize = true;
            Controls.Add(_rbKeepData);

            Label keepDesc = new Label();
            keepDesc.Text = _lm.KeepDesc;
            keepDesc.ForeColor = MutedColor;
            keepDesc.Font = new Font("Segoe UI", 8.6f);
            keepDesc.Location = new Point(44, 108);
            keepDesc.Size = new Size(442, 36);
            Controls.Add(keepDesc);

            _rbDeleteAll = new RadioButton();
            _rbDeleteAll.Text = _lm.DelTitle;
            _rbDeleteAll.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _rbDeleteAll.ForeColor = TextColor;
            _rbDeleteAll.Location = new Point(24, 154);
            _rbDeleteAll.AutoSize = true;
            Controls.Add(_rbDeleteAll);

            Label delDesc = new Label();
            delDesc.Text = _lm.DelDesc;
            delDesc.ForeColor = MutedColor;
            delDesc.Font = new Font("Segoe UI", 8.6f);
            delDesc.Location = new Point(44, 178);
            delDesc.Size = new Size(442, 38);
            Controls.Add(delDesc);

            _lblStatus = new Label();
            _lblStatus.Text = "";
            _lblStatus.ForeColor = MutedColor;
            _lblStatus.Location = new Point(24, 224);
            _lblStatus.Size = new Size(462, 20);
            _lblStatus.AutoEllipsis = true;
            Controls.Add(_lblStatus);

            _btnCancel = new Button();
            _btnCancel.Text = _lm.Cancel;
            _btnCancel.BackColor = PanelColor;
            _btnCancel.ForeColor = TextColor;
            _btnCancel.FlatStyle = FlatStyle.Flat;
            _btnCancel.FlatAppearance.BorderColor = BorderColor;
            _btnCancel.Location = new Point(232, 254);
            _btnCancel.Size = new Size(112, 34);
            _btnCancel.Click += delegate { if (!_working) Close(); };
            Controls.Add(_btnCancel);

            _btnUninstall = new Button();
            _btnUninstall.Text = _lm.Uninstall;
            _btnUninstall.BackColor = DangerColor;
            _btnUninstall.ForeColor = Color.White;
            _btnUninstall.FlatStyle = FlatStyle.Flat;
            _btnUninstall.FlatAppearance.BorderSize = 0;
            _btnUninstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _btnUninstall.Location = new Point(352, 254);
            _btnUninstall.Size = new Size(142, 34);
            _btnUninstall.Click += OnUninstallClick;
            Controls.Add(_btnUninstall);
        }

        private void OnUninstallClick(object sender, EventArgs e)
        {
            if (_working) return;
            if (!Program.IsSafeUninstallDir(_appDir))
            {
                MessageBox.Show(this, _lm.InvalidDir, _lm.ConfirmTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            bool deleteAll = _rbDeleteAll.Checked;
            string confirmMsg = deleteAll ? _lm.ConfirmDel : _lm.ConfirmKeep;

            if (MessageBox.Show(this, confirmMsg, _lm.ConfirmTitle, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                return;

            _working = true;
            _btnUninstall.Enabled = false;
            _btnCancel.Enabled = false;
            _rbKeepData.Enabled = false;
            _rbDeleteAll.Enabled = false;
            _lblStatus.Text = _lm.Stopping;

            ThreadPool.QueueUserWorkItem(delegate
            {
                KillProcessesInsideDir(_appDir);
                RemoveDesktopShortcutIfMatches(_appDir, _origDesktopDir);

                string selfExe = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                SafeDeleteContents(_appDir, selfExe, deleteAll);

                if (!IsDisposed)
                {
                    try
                    {
                        Invoke((Action)delegate
                        {
                            _working = false;
                            MessageBox.Show(this, _lm.Done, "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            ScheduleSelfCleanup(selfExe, _appDir, deleteAll);
                            Close();
                        });
                    }
                    catch
                    {
                        ScheduleSelfCleanup(selfExe, _appDir, deleteAll);
                    }
                }
                else
                {
                    ScheduleSelfCleanup(selfExe, _appDir, deleteAll);
                }
            });
        }

        private static void ScheduleSelfCleanup(string selfExe, string appDir, bool deleteAll)
        {
            string cmd;
            if (deleteAll)
            {
                cmd = "/c for /L %i in (1,1,20) do (ping 127.0.0.1 -n 2 >nul & del /f /q \"" + selfExe + "\" 2>nul & rmdir /s /q \"" + appDir + "\" 2>nul & if not exist \"" + appDir + "\" exit /b 0)";
            }
            else
            {
                cmd = "/c for /L %i in (1,1,20) do (ping 127.0.0.1 -n 2 >nul & del /f /q \"" + selfExe + "\" 2>nul & if not exist \"" + selfExe + "\" exit /b 0)";
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmd);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.WorkingDirectory = Path.GetPathRoot(appDir) ?? "C:\\";
                Process.Start(psi);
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

        private static void ClearAttributesRecursive(string dirPath)
        {
            try
            {
                foreach (string file in Directory.GetFiles(dirPath))
                {
                    try { File.SetAttributes(file, FileAttributes.Normal); } catch { }
                }
                foreach (string sub in Directory.GetDirectories(dirPath))
                {
                    try { File.SetAttributes(sub, FileAttributes.Normal); } catch { }
                    ClearAttributesRecursive(sub);
                }
            }
            catch { }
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
                    try
                    {
                        ClearAttributesRecursive(dir);
                        File.SetAttributes(dir, FileAttributes.Normal);
                        Directory.Delete(dir, true);
                    }
                    catch { }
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
                    Process[] procs = Process.GetProcessesByName(name);
                    foreach (Process p in procs)
                    {
                        using (p)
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
                }
                catch { }
            }
        }

        private static void RemoveDesktopShortcutIfMatches(string appDir, string origDesktopDir)
        {
            string currentDesktop = "";
            try { currentDesktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory); } catch { }

            string[] desktops = new[] { origDesktopDir, currentDesktop };
            string expectedExe = Path.Combine(appDir, "HeyST Studio.exe");

            foreach (string desktop in desktops)
            {
                if (string.IsNullOrEmpty(desktop)) continue;
                try
                {
                    string lnkPath = Path.Combine(desktop, "HeyST Studio.lnk");
                    if (!File.Exists(lnkPath)) continue;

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
}
