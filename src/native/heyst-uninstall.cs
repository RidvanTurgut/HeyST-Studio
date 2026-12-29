using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("HeyST Studio Kaldırıcı")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.2.1.0")]
[assembly: AssemblyFileVersion("0.2.1.0")]

namespace HeySTUninstall
{
    sealed class UninstLangMeta
    {
        public string Code, WinTitle, HeaderTitle, FolderLabel, UacWarn, KeepTitle, KeepDesc, DelTitle, DelDesc, Cancel, Uninstall, ConfirmDel, ConfirmKeep, ConfirmTitle, Stopping, Done;
    }

    static class UninstI18n
    {
        private static readonly UninstLangMeta[] Langs = new[]
        {
            new UninstLangMeta { Code="en", WinTitle="HeyST Studio — Uninstall", HeaderTitle="HeyST Studio Uninstaller", FolderLabel="Folder: ", UacWarn="Administrator permission is required to uninstall from this folder. Please accept the UAC prompt.", KeepTitle="Keep Data (Recommended)", KeepDesc="Only app files and desktop shortcut are removed.\ndata/, models/, and backups/ folders are preserved.", DelTitle="Delete Everything", DelDesc="All models, chats, backups, and the app folder are permanently deleted.", Cancel="Cancel", Uninstall="Uninstall", ConfirmDel="All chats, characters, models, and backups will be PERMANENTLY deleted.\nDo you want to continue?", ConfirmKeep="HeyST Studio app files will be removed (data, models, and backups will be kept).\nDo you want to continue?", ConfirmTitle="Uninstall HeyST Studio", Stopping="Checking running processes...", Done="HeyST Studio was successfully uninstalled." },
            new UninstLangMeta { Code="tr", WinTitle="HeyST Studio — Kaldır", HeaderTitle="HeyST Studio Kaldırıcı", FolderLabel="Klasör: ", UacWarn="Bu klasörü kaldırmak için yönetici izni gerekiyor. Lütfen UAC onayını verin.", KeepTitle="Verileri Koru (Önerilen)", KeepDesc="Yalnızca uygulama dosyaları ve masaüstü kısayolu silinir.\ndata/, models/ ve backups/ klasörleri korunur.", DelTitle="Her Şeyi Sil", DelDesc="Tüm modeller, sohbetler, yedekler ve uygulama klasörü kalıcı olarak silinir.", Cancel="İptal", Uninstall="Kaldır", ConfirmDel="Tüm sohbetler, karakterler, modeller ve yedekler KALICI OLARAK silinecek.\nDevam etmek istiyor musunuz?", ConfirmKeep="HeyST Studio uygulama dosyaları kaldırılacak (data, models ve backups korunacak).\nDevam etmek istiyor musunuz?", ConfirmTitle="HeyST Studio Kaldır", Stopping="Çalışan süreçler kontrol ediliyor...", Done="HeyST Studio başarıyla kaldırıldı." },
            new UninstLangMeta { Code="de", WinTitle="HeyST Studio — Deinstallieren", HeaderTitle="HeyST Studio Deinstallation", FolderLabel="Ordner: ", UacWarn="Für die Deinstallation werden Administratorrechte benötigt. Bitte bestätigen Sie die UAC-Abfrage.", KeepTitle="Daten behalten (Empfohlen)", KeepDesc="Nur App-Dateien und Desktop-Verknüpfung werden entfernt.\ndata/, models/ und backups/ bleiben erhalten.", DelTitle="Alles löschen", DelDesc="Alle Modelle, Chats, Backups und der App-Ordner werden dauerhaft gelöscht.", Cancel="Abbrechen", Uninstall="Deinstallieren", ConfirmDel="Alle Chats, Charaktere, Modelle und Backups werden DAUERHAFT gelöscht.\nMöchten Sie fortfahren?", ConfirmKeep="HeyST Studio-App-Dateien werden entfernt (data, models und backups bleiben erhalten).\nMöchten Sie fortfahren?", ConfirmTitle="HeyST Studio deinstallieren", Stopping="Laufende Prozesse werden geprüft...", Done="HeyST Studio wurde erfolgreich deinstalliert." },
            new UninstLangMeta { Code="es", WinTitle="HeyST Studio — Desinstalar", HeaderTitle="Desinstalador de HeyST Studio", FolderLabel="Carpeta: ", UacWarn="Se requieren permisos de administrador para desinstalar esta carpeta. Acepte el aviso de UAC.", KeepTitle="Conservar datos (Recomendado)", KeepDesc="Solo se eliminan los archivos de la app y el acceso directo.\ndata/, models/ y backups/ se conservan.", DelTitle="Eliminar todo", DelDesc="Todos los modelos, chats, copias de seguridad y la carpeta se eliminarán.", Cancel="Cancelar", Uninstall="Desinstalar", ConfirmDel="Todos los chats, personajes, modelos y copias de seguridad se eliminarán PERMANENTEMENTE.\n¿Desea continuar?", ConfirmKeep="Se eliminarán los archivos de la app (data, models y backups se conservarán).\n¿Desea continuar?", ConfirmTitle="Desinstalar HeyST Studio", Stopping="Comprobando procesos activos...", Done="HeyST Studio se desinstaló correctamente." },
            new UninstLangMeta { Code="fr", WinTitle="HeyST Studio — Désinstaller", HeaderTitle="Désinstalleur HeyST Studio", FolderLabel="Dossier : ", UacWarn="Des droits d'administrateur sont requis pour désinstaller ce dossier. Veuillez accepter l'invite UAC.", KeepTitle="Conserver les données (Recommandé)", KeepDesc="Seuls les fichiers de l'app et le raccourci sont supprimés.\ndata/, models/ et backups/ sont conservés.", DelTitle="Tout supprimer", DelDesc="Tous les modèles, chats, sauvegardes et le dossier seront supprimés définitivement.", Cancel="Annuler", Uninstall="Désinstaller", ConfirmDel="Tous les chats, personnages, modèles et sauvegardes seront supprimés DÉFINITIVEMENT.\nVoulez-vous continuer ?", ConfirmKeep="Les fichiers de HeyST Studio seront supprimés (data, models et backups conservés).\nVoulez-vous continuer ?", ConfirmTitle="Désinstaller HeyST Studio", Stopping="Vérification des processus...", Done="HeyST Studio a été désinstallé avec succès." },
            new UninstLangMeta { Code="it", WinTitle="HeyST Studio — Disinstalla", HeaderTitle="Disinstallazione HeyST Studio", FolderLabel="Cartella: ", UacWarn="Sono necessari i permessi di amministratore per disinstallare questa cartella.", KeepTitle="Mantieni dati (Consigliato)", KeepDesc="Vengono rimossi solo i file dell'app e il collegamento.\ndata/, models/ e backups/ restano intatti.", DelTitle="Elimina tutto", DelDesc="Tutti i modelli, le chat, i backup e la cartella verranno eliminati definitivamente.", Cancel="Annulla", Uninstall="Disinstalla", ConfirmDel="Tutte le chat, i personaggi, i modelli e i backup verranno eliminati PERMANENTEMENTE.\nContinuare?", ConfirmKeep="I file dell'app verranno rimossi (data, models e backups saranno conservati).\nContinuare?", ConfirmTitle="Disinstalla HeyST Studio", Stopping="Controllo processi in esecuzione...", Done="HeyST Studio è stato disinstallato con successo." },
            new UninstLangMeta { Code="pt", WinTitle="HeyST Studio — Desinstalar", HeaderTitle="Desinstalador HeyST Studio", FolderLabel="Pasta: ", UacWarn="Permissão de administrador necessária para desinstalar esta pasta.", KeepTitle="Manter dados (Recomendado)", KeepDesc="Apenas os arquivos do app e o atalho serão removidos.\ndata/, models/ e backups/ serão mantidos.", DelTitle="Excluir tudo", DelDesc="Todos os modelos, chats, backups e a pasta serão excluídos permanentemente.", Cancel="Cancelar", Uninstall="Desinstalar", ConfirmDel="Todos os chats, personagens, modelos e backups serão excluídos PERMANENTEMENTE.\nDeseja continuar?", ConfirmKeep="Os arquivos do app serão removidos (data, models e backups serão mantidos).\nDeseja continuar?", ConfirmTitle="Desinstalar HeyST Studio", Stopping="Verificando processos em execução...", Done="HeyST Studio foi desinstalado com sucesso." },
            new UninstLangMeta { Code="ru", WinTitle="HeyST Studio — Удаление", HeaderTitle="Удаление HeyST Studio", FolderLabel="Папка: ", UacWarn="Для удаления из этой папки требуются права администратора.", KeepTitle="Сохранить данные (Рекомендуется)", KeepDesc="Удаляются только файлы приложения и ярлык.\ndata/, models/ и backups/ сохраняются.", DelTitle="Удалить всё", DelDesc="Все модели, чаты, резервные копии и папка будут удалены навсегда.", Cancel="Отмена", Uninstall="Удалить", ConfirmDel="Все чаты, персонажи, модели и резервные копии будут УДАЛЕНЫ НАВСЕГДА.\nПродолжить?", ConfirmKeep="Файлы приложения будут удалены (data, models и backups сохранятся).\nПродолжить?", ConfirmTitle="Удаление HeyST Studio", Stopping="Проверка запущенных процессов...", Done="HeyST Studio успешно удалён." },
            new UninstLangMeta { Code="zh-CN", WinTitle="HeyST Studio — 卸载", HeaderTitle="HeyST Studio 卸载程序", FolderLabel="目录：", UacWarn="从此目录卸载需要管理员权限，请同意 UAC 提示。", KeepTitle="保留数据（推荐）", KeepDesc="仅删除应用文件和桌面快捷方式。\ndata/、models/ 和 backups/ 将被保留。", DelTitle="删除全部", DelDesc="所有模型、对话、备份和应用目录将被永久删除。", Cancel="取消", Uninstall="卸载", ConfirmDel="所有对话、角色、模型和备份将被永久删除。\n是否继续？", ConfirmKeep="将删除 HeyST Studio 应用文件（保留 data、models 和 backups）。\n是否继续？", ConfirmTitle="卸载 HeyST Studio", Stopping="正在检查运行中的进程...", Done="HeyST Studio 已成功卸载。" },
            new UninstLangMeta { Code="ja", WinTitle="HeyST Studio — アンインストール", HeaderTitle="HeyST Studio アンインストーラー", FolderLabel="フォルダ: ", UacWarn="このフォルダからアンインストールするには管理者権限が必要です。", KeepTitle="データを残す（推奨）", KeepDesc="アプリ本体とショートカットのみ削除します。\ndata/、models/、backups/ は保持されます。", DelTitle="すべて削除", DelDesc="すべてのモデル、チャット、バックアップ、フォルダが完全に削除されます。", Cancel="キャンセル", Uninstall="アンインストール", ConfirmDel="すべてのチャット、キャラ、モデル、バックアップが完全に削除されます。\n続行しますか？", ConfirmKeep="アプリ本体を削除します（data、models、backups は保持されます）。\n続行しますか？", ConfirmTitle="HeyST Studio のアンインストール", Stopping="実行中のプロセスを確認しています...", Done="HeyST Studio は正常にアンインストールされました。" },
            new UninstLangMeta { Code="ko", WinTitle="HeyST Studio — 제거", HeaderTitle="HeyST Studio 제거 프로그램", FolderLabel="폴더: ", UacWarn="이 폴더에서 제거하려면 관리자 권한이 필요합니다.", KeepTitle="데이터 유지 (권장)", KeepDesc="앱 파일과 바탕 화면 바로가기만 삭제됩니다.\ndata/, models/, backups/ 폴더는 유지됩니다.", DelTitle="모두 삭제", DelDesc="모든 모델, 대화, 백업 및 앱 폴더가 영구 삭제됩니다.", Cancel="취소", Uninstall="제거", ConfirmDel="모든 대화, 캐릭터, 모델 및 백업이 영구적으로 삭제됩니다.\n계속하시겠습니까?", ConfirmKeep="앱 파일이 제거됩니다 (data, models, backups는 유지됩니다).\n계속하시겠습니까?", ConfirmTitle="HeyST Studio 제거", Stopping="실행 중인 프로세스 확인 중...", Done="HeyST Studio가 성공적으로 제거되었습니다." },
        };

        public static UninstLangMeta Resolve(string appDir)
        {
            string code = "";
            try
            {
                string cfgPath = Path.Combine(appDir, "data", "config.json");
                if (File.Exists(cfgPath))
                {
                    string raw = File.ReadAllText(cfgPath);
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
        static void Main()
        {
            string appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
            UninstLangMeta lm = UninstI18n.Resolve(appDir);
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
            Application.Run(new UninstallForm(lm));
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

        public UninstallForm(UninstLangMeta lm)
        {
            _lm = lm;
            _appDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);

            Text = _lm.WinTitle;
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
            pathLbl.Size = new Size(436, 18);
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
            keepDesc.Size = new Size(412, 34);
            Controls.Add(keepDesc);

            _rbDeleteAll = new RadioButton();
            _rbDeleteAll.Text = _lm.DelTitle;
            _rbDeleteAll.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _rbDeleteAll.ForeColor = TextColor;
            _rbDeleteAll.Location = new Point(24, 152);
            _rbDeleteAll.AutoSize = true;
            Controls.Add(_rbDeleteAll);

            Label delDesc = new Label();
            delDesc.Text = _lm.DelDesc;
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
            _btnCancel.Text = _lm.Cancel;
            _btnCancel.BackColor = PanelColor;
            _btnCancel.ForeColor = TextColor;
            _btnCancel.FlatStyle = FlatStyle.Flat;
            _btnCancel.FlatAppearance.BorderColor = BorderColor;
            _btnCancel.Location = new Point(246, 228);
            _btnCancel.Size = new Size(100, 32);
            _btnCancel.Click += delegate { Close(); };
            Controls.Add(_btnCancel);

            _btnUninstall = new Button();
            _btnUninstall.Text = _lm.Uninstall;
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
            string confirmMsg = deleteAll ? _lm.ConfirmDel : _lm.ConfirmKeep;

            if (MessageBox.Show(this, confirmMsg, _lm.ConfirmTitle, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                return;

            _btnUninstall.Enabled = false;
            _btnCancel.Enabled = false;
            _rbKeepData.Enabled = false;
            _rbDeleteAll.Enabled = false;
            _lblStatus.Text = _lm.Stopping;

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
                        MessageBox.Show(this, _lm.Done, "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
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
