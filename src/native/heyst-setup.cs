using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("HeyST Studio Kurulum Sihirbazı")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.2.3.0")]
[assembly: AssemblyFileVersion("0.2.3.0")]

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
            string autoAppLang = null;
            string autoChatLang = null;
            bool autoLangChanged = false;
            string desktopDir = null;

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
                else if (args[i] == "--app-lang" && i + 1 < args.Length)
                {
                    autoAppLang = args[++i];
                }
                else if (args[i] == "--chat-lang" && i + 1 < args.Length)
                {
                    autoChatLang = args[++i];
                }
                else if (args[i] == "--lang-changed" && i + 1 < args.Length)
                {
                    autoLangChanged = args[++i] == "1";
                }
                else if (args[i] == "--desktop-dir" && i + 1 < args.Length)
                {
                    desktopDir = args[++i];
                }
            }

            if (!string.IsNullOrEmpty(updateDir))
            {
                if (!SetupForm.CanWriteToDirectory(updateDir) && !SetupForm.IsAdmin())
                {
                    try
                    {
                        string selfExe = Assembly.GetExecutingAssembly().Location;
                        string elevArgs = "--update-dir " + SetupForm.QuoteArg(updateDir);
                        if (waitPid > 0) elevArgs += " --wait-pid " + waitPid.ToString();
                        if (relaunch) elevArgs += " --relaunch";
                        if (!string.IsNullOrEmpty(autoAppLang)) elevArgs += " --app-lang " + SetupForm.QuoteArg(autoAppLang);
                        ProcessStartInfo psi = new ProcessStartInfo(selfExe);
                        psi.Arguments = elevArgs;
                        psi.Verb = "runas";
                        psi.UseShellExecute = true;
                        Process.Start(psi);
                        return;
                    }
                    catch
                    {
                        SetupForm.ShowAdminNeededMessage(updateDir, autoAppLang);
                        return;
                    }
                }
                Application.Run(new SetupForm(updateDir, waitPid, relaunch, null, false, false, autoAppLang, autoChatLang, autoLangChanged, desktopDir));
            }
            else
            {
                Application.Run(new SetupForm(null, 0, false, autoInstallDir, autoDesktop, autoLaunch, autoAppLang, autoChatLang, autoLangChanged, desktopDir));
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
        private readonly string _desktopDir;

        private bool _gpuCheckDone;
        private bool _gpuHasRtx;
        private bool _gpuIsNvidia;
        private bool _gpuHasVulkan;
        private string _gpuName = "";
        private int _gpuVramMb;
        private string _gpuFallbackNames = "";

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
        private ComboBox _cmbAppLang;
        private ComboBox _cmbChatLang;
        private ComboBox _cmbChatOtherLang;
        private Label _lblAppLang;
        private Label _lblChatLang;
        private Label _lblDir;
        private Label _lblHeaderSub;
        private Label _lblGpuTitle;
        private CheckBox _chkDesktop;
        private CheckBox _chkLaunch;
        private Label _lblGpuStatus;
        private Label _lblStatus;
        private ProgressBar _progress;
        private Button _btnInstall;
        private Button _btnClose;

        private readonly string _systemLang;
        private string _currentAppLang;
        private string _selectedChatLang;
        private bool _langUserChanged;

        private sealed class LangOption
        {
            public string Code;
            public string Label;
            public override string ToString() { return Label; }
        }

        private sealed class SetupLangMeta
        {
            public string Code, Name, Rec, Other, Native, Title, Sub, GpuTitle, DirLabel, Browse, AppLang, ChatLang, Desktop, Launch, Ready, Close, Install, Done, LaunchClose;
            public string GpuNotFound, GpuNonRtx, GpuRtxRec, InvalidDir, AdminNeeded, ExtractingFmt, ErrorPrefix, UpdWinTitle, UpdTitle, UpdSub, UpdWait, UpdExtract, UpdDone, UpdErr, UpdErrTitle, PkgCorrupt;
        }

        private static readonly SetupLangMeta[] AppLangs = new[]
        {
            new SetupLangMeta { Code="en", Name="English", Rec="Recommended", Other="Other", Native="Native", Title="HeyST Studio — Setup Wizard", Sub="Offline Setup • Zero Registry • CUDA • Vulkan • CPU", GpuTitle="Graphics Card Check", DirLabel="Install Folder (Zero Registry, all data stays in this folder):", Browse="Browse...", AppLang="App Language:", ChatLang="Chat Language:", Desktop="Create desktop shortcut (HeyST Studio)", Launch="Launch HeyST Studio after setup", Ready="Ready to install.", Close="Close", Install="Install", Done="Setup completed successfully!", LaunchClose="Launch && Close", GpuNotFound="No dedicated GPU detected — CPU mode will be used.", GpuNonRtx=" — CUDA / Vulkan compatible", GpuRtxRec=" (Vulkan GPU Ready)", InvalidDir="Please select a valid install folder.", AdminNeeded="Administrator permission is required to write to the selected folder.\nYou can also choose another folder (e.g. D:\\HeyST-Studio).", ExtractingFmt="Extracting ({0}%): {1}", ErrorPrefix="Error: ", UpdWinTitle="HeyST Studio — Updating", UpdTitle="Updating HeyST Studio...", UpdSub="Your data (data, models, backups) is safely preserved.", UpdWait="Waiting for the app to close...", UpdExtract="Extracting new version files...", UpdDone="Update completed!", UpdErr="An error occurred during the update:\n", UpdErrTitle="HeyST Studio Updater", PkgCorrupt="Setup file is corrupted or incomplete." },
            new SetupLangMeta { Code="tr", Name="Türkçe", Rec="Önerilen", Other="Diğer", Native="Doğal", Title="HeyST Studio — Kurulum Sihirbazı", Sub="Çevrimdışı Kurulum • Sıfır Kayıt Defteri • CUDA • Vulkan • CPU", GpuTitle="Ekran Kartı Kontrolü", DirLabel="Kurulum Klasörü (Sıfır Kayıt Defteri, tüm veriler bu klasörde tutulur):", Browse="Seç...", AppLang="Uygulama Dili:", ChatLang="Sohbet Dili:", Desktop="Masaüstü kısayolu oluştur (HeyST Studio)", Launch="Kurulum bitince HeyST Studio'yu başlat", Ready="Kuruluma hazır.", Close="Kapat", Install="Kur", Done="Kurulum başarıyla tamamlandı!", LaunchClose="Başlat ve Kapat", GpuNotFound="Harici GPU algılanamadı — CPU modu kullanılabilir.", GpuNonRtx=" — CUDA / Vulkan uyumlu", GpuRtxRec=" (Vulkan GPU Hazır)", InvalidDir="Lütfen geçerli bir kurulum klasörü seçin.", AdminNeeded="Seçilen klasöre yazmak için yönetici izni gerekiyor.\nİsterseniz başka bir klasör (ör. D:\\HeyST-Studio) seçebilirsiniz.", ExtractingFmt="Çıkarılıyor ({0}%): {1}", ErrorPrefix="Hata: ", UpdWinTitle="HeyST Studio — Güncelleniyor", UpdTitle="HeyST Studio Güncelleniyor...", UpdSub="Verileriniz (data, models, backups) güvenle korunur.", UpdWait="Uygulamanın kapanması bekleniyor...", UpdExtract="Yeni sürüm dosyaları çıkarılıyor...", UpdDone="Güncelleme tamamlandı!", UpdErr="Güncelleme sırasında hata oluştu:\n", UpdErrTitle="HeyST Studio Güncelleyici", PkgCorrupt="Kurulum dosyası bozuk veya eksik." },
            new SetupLangMeta { Code="de", Name="Deutsch", Rec="Empfohlen", Other="Andere", Native="Nativ", Title="HeyST Studio — Installationsassistent", Sub="Offline-Setup • Keine Registry • CUDA • Vulkan • CPU", GpuTitle="Grafikkarten-Prüfung", DirLabel="Installationsordner (alle Daten bleiben hier):", Browse="Wählen...", AppLang="App-Sprache:", ChatLang="Chat-Sprache:", Desktop="Desktop-Verknüpfung erstellen (HeyST Studio)", Launch="HeyST Studio nach Installation starten", Ready="Bereit zur Installation.", Close="Schließen", Install="Installieren", Done="Installation erfolgreich abgeschlossen!", LaunchClose="Starten && Schließen", GpuNotFound="Keine dedizierte GPU erkannt — CPU-Modus wird verwendet.", GpuNonRtx=" — CUDA / Vulkan kompatibel", GpuRtxRec=" (Vulkan GPU Bereit)", InvalidDir="Bitte wählen Sie einen gültigen Installationsordner.", AdminNeeded="Für diesen Ordner sind Administratorrechte erforderlich.\nSie können auch einen anderen Ordner wählen (z. B. D:\\HeyST-Studio).", ExtractingFmt="Entpacken ({0}%): {1}", ErrorPrefix="Fehler: ", UpdWinTitle="HeyST Studio — Aktualisierung", UpdTitle="HeyST Studio wird aktualisiert...", UpdSub="Ihre Daten (data, models, backups) bleiben sicher erhalten.", UpdWait="Warten, bis die App geschlossen wird...", UpdExtract="Neue Versionsdateien werden entpackt...", UpdDone="Aktualisierung abgeschlossen!", UpdErr="Bei der Aktualisierung ist ein Fehler aufgetreten:\n", UpdErrTitle="HeyST Studio Updater", PkgCorrupt="Installationsdatei ist beschädigt oder unvollständig." },
            new SetupLangMeta { Code="es", Name="Español", Rec="Recomendado", Other="Otro", Native="Nativo", Title="HeyST Studio — Asistente de instalación", Sub="Instalación offline • Sin registro • CUDA • Vulkan • CPU", GpuTitle="Comprobación de GPU", DirLabel="Carpeta de instalación (todos los datos se guardan aquí):", Browse="Elegir...", AppLang="Idioma de la app:", ChatLang="Idioma del chat:", Desktop="Crear acceso directo en el escritorio", Launch="Iniciar HeyST Studio al finalizar", Ready="Listo para instalar.", Close="Cerrar", Install="Instalar", Done="¡Instalación completada!", LaunchClose="Iniciar y Cerrar", GpuNotFound="No se detectó GPU dedicada — se usará el modo CPU.", GpuNonRtx=" — compatible con CUDA / Vulkan", GpuRtxRec=" (GPU Vulkan lista)", InvalidDir="Por favor, selecciona una carpeta de instalación válida.", AdminNeeded="Se requieren permisos de administrador para escribir en esta carpeta.\nTambién puedes elegir otra carpeta (p. ej. D:\\HeyST-Studio).", ExtractingFmt="Extrayendo ({0}%): {1}", ErrorPrefix="Error: ", UpdWinTitle="HeyST Studio — Actualizando", UpdTitle="Actualizando HeyST Studio...", UpdSub="Tus datos (data, models, backups) se conservan de forma segura.", UpdWait="Esperando a que se cierre la aplicación...", UpdExtract="Extrayendo archivos de la nueva versión...", UpdDone="¡Actualización completada!", UpdErr="Ocurrió un error durante la actualización:\n", UpdErrTitle="Actualizador de HeyST Studio", PkgCorrupt="El archivo de instalación está dañado o incompleto." },
            new SetupLangMeta { Code="fr", Name="Français", Rec="Recommandé", Other="Autre", Native="Natif", Title="HeyST Studio — Assistant d'installation", Sub="Installation hors ligne • Sans registre • CUDA • Vulkan • CPU", GpuTitle="Vérification GPU", DirLabel="Dossier d'installation (toutes les données restent ici) :", Browse="Parcourir...", AppLang="Langue de l'app :", ChatLang="Langue du chat :", Desktop="Créer un raccourci sur le bureau", Launch="Lancer HeyST Studio après l'installation", Ready="Prêt à installer.", Close="Fermer", Install="Installer", Done="Installation terminée !", LaunchClose="Lancer et Fermer", GpuNotFound="Aucun GPU dédié détecté — le mode CPU sera utilisé.", GpuNonRtx=" — compatible CUDA / Vulkan", GpuRtxRec=" (GPU Vulkan prêt)", InvalidDir="Veuillez sélectionner un dossier d'installation valide.", AdminNeeded="Des droits d'administrateur sont requis pour écrire dans ce dossier.\nVous pouvez aussi choisir un autre dossier (ex. D:\\HeyST-Studio).", ExtractingFmt="Extraction ({0}%) : {1}", ErrorPrefix="Erreur : ", UpdWinTitle="HeyST Studio — Mise à jour", UpdTitle="Mise à jour de HeyST Studio...", UpdSub="Vos données (data, models, backups) sont conservées en sécurité.", UpdWait="En attente de la fermeture de l'application...", UpdExtract="Extraction des fichiers de la nouvelle version...", UpdDone="Mise à jour terminée !", UpdErr="Une erreur est survenue lors de la mise à jour :\n", UpdErrTitle="Mise à jour HeyST Studio", PkgCorrupt="Le fichier d'installation est corrompu ou incomplet." },
            new SetupLangMeta { Code="it", Name="Italiano", Rec="Consigliato", Other="Altro", Native="Nativo", Title="HeyST Studio — Installazione guidata", Sub="Setup offline • Zero registro • CUDA • Vulkan • CPU", GpuTitle="Controllo GPU", DirLabel="Cartella di installazione (tutti i dati restano qui):", Browse="Sfoglia...", AppLang="Lingua app:", ChatLang="Lingua chat:", Desktop="Crea collegamento sul desktop", Launch="Avvia HeyST Studio al termine", Ready="Pronto per l'installazione.", Close="Chiudi", Install="Installa", Done="Installazione completata!", LaunchClose="Avvia e Chiudi", GpuNotFound="Nessuna GPU dedicata rilevata — verrà usata la modalità CPU.", GpuNonRtx=" — compatibile CUDA / Vulkan", GpuRtxRec=" (GPU Vulkan pronta)", InvalidDir="Seleziona una cartella di installazione valida.", AdminNeeded="Sono necessari i permessi di amministratore per scrivere in questa cartella.\nPuoi anche scegliere un'altra cartella (es. D:\\HeyST-Studio).", ExtractingFmt="Estrazione ({0}%): {1}", ErrorPrefix="Errore: ", UpdWinTitle="HeyST Studio — Aggiornamento", UpdTitle="Aggiornamento di HeyST Studio...", UpdSub="I tuoi dati (data, models, backups) sono conservati al sicuro.", UpdWait="In attesa della chiusura dell'app...", UpdExtract="Estrazione dei file della nuova versione...", UpdDone="Aggiornamento completato!", UpdErr="Errore durante l'aggiornamento:\n", UpdErrTitle="Aggiornamento HeyST Studio", PkgCorrupt="Il file di installazione è danneggiato o incompleto." },
            new SetupLangMeta { Code="pt", Name="Português", Rec="Recomendado", Other="Outro", Native="Nativo", Title="HeyST Studio — Assistente de Instalação", Sub="Instalação offline • Sem registro • CUDA • Vulkan • CPU", GpuTitle="Verificação de GPU", DirLabel="Pasta de instalação (todos os dados ficam aqui):", Browse="Procurar...", AppLang="Idioma do app:", ChatLang="Idioma do chat:", Desktop="Criar atalho na área de trabalho", Launch="Iniciar HeyST Studio ao concluir", Ready="Pronto para instalar.", Close="Fechar", Install="Instalar", Done="Instalação concluída!", LaunchClose="Iniciar e Fechar", GpuNotFound="Nenhuma GPU dedicada detectada — o modo CPU será usado.", GpuNonRtx=" — compatível com CUDA / Vulkan", GpuRtxRec=" (GPU Vulkan pronta)", InvalidDir="Selecione uma pasta de instalação válida.", AdminNeeded="Permissão de administrador necessária para gravar nesta pasta.\nVocê também pode escolher outra pasta (ex. D:\\HeyST-Studio).", ExtractingFmt="Extraindo ({0}%): {1}", ErrorPrefix="Erro: ", UpdWinTitle="HeyST Studio — Atualizando", UpdTitle="Atualizando o HeyST Studio...", UpdSub="Seus dados (data, models, backups) estão preservados com segurança.", UpdWait="Aguardando o fechamento do app...", UpdExtract="Extraindo arquivos da nova versão...", UpdDone="Atualização concluída!", UpdErr="Ocorreu um erro durante a atualização:\n", UpdErrTitle="Atualizador do HeyST Studio", PkgCorrupt="O arquivo de instalação está corrompido ou incompleto." },
            new SetupLangMeta { Code="ru", Name="Русский", Rec="Рекомендуется", Other="Другой", Native="Родной", Title="HeyST Studio — Мастер установки", Sub="Офлайн-установка • Без реестра • CUDA • Vulkan • CPU", GpuTitle="Проверка видеокарты", DirLabel="Папка установки (все данные хранятся здесь):", Browse="Обзор...", AppLang="Язык приложения:", ChatLang="Язык чата:", Desktop="Создать ярлык на рабочем столе", Launch="Запустить HeyST Studio после установки", Ready="Готово к установке.", Close="Закрыть", Install="Установить", Done="Установка успешно завершена!", LaunchClose="Запустить и закрыть", GpuNotFound="Дискретная GPU не обнаружена — будет использован режим CPU.", GpuNonRtx=" — совместима с CUDA / Vulkan", GpuRtxRec=" (GPU Vulkan готова)", InvalidDir="Пожалуйста, выберите корректную папку установки.", AdminNeeded="Для записи в эту папку требуются права администратора.\nВы также можете выбрать другую папку (напр. D:\\HeyST-Studio).", ExtractingFmt="Распаковка ({0}%): {1}", ErrorPrefix="Ошибка: ", UpdWinTitle="HeyST Studio — Обновление", UpdTitle="Обновление HeyST Studio...", UpdSub="Ваши данные (data, models, backups) надёжно сохраняются.", UpdWait="Ожидание закрытия приложения...", UpdExtract="Распаковка файлов новой версии...", UpdDone="Обновление завершено!", UpdErr="Ошибка при обновлении:\n", UpdErrTitle="Обновление HeyST Studio", PkgCorrupt="Файл установки повреждён или неполон." },
            new SetupLangMeta { Code="zh-CN", Name="中文 (简体)", Rec="推荐", Other="其他", Native="原生", Title="HeyST Studio — 安装向导", Sub="离线安装 • 零注册表 • CUDA • Vulkan • CPU", GpuTitle="显卡检测", DirLabel="安装目录（所有数据保存在此文件夹）：", Browse="浏览...", AppLang="应用语言：", ChatLang="对话语言：", Desktop="创建桌面快捷方式 (HeyST Studio)", Launch="安装完成后启动 HeyST Studio", Ready="准备就绪。", Close="关闭", Install="安装", Done="安装成功完成！", LaunchClose="启动并关闭", GpuNotFound="未检测到独立显卡 — 将使用 CPU 模式。", GpuNonRtx=" — 兼容 CUDA / Vulkan", GpuRtxRec="（Vulkan GPU 就绪）", InvalidDir="请选择有效的安装文件夹。", AdminNeeded="写入所选文件夹需要管理员权限。\n您也可以选择其他文件夹（例如 D:\\HeyST-Studio）。", ExtractingFmt="正在解压 ({0}%)：{1}", ErrorPrefix="错误：", UpdWinTitle="HeyST Studio — 正在更新", UpdTitle="正在更新 HeyST Studio...", UpdSub="您的数据（data、models、backups）将安全保留。", UpdWait="正在等待应用关闭...", UpdExtract="正在解压新版本文件...", UpdDone="更新完成！", UpdErr="更新过程中发生错误：\n", UpdErrTitle="HeyST Studio 更新程序", PkgCorrupt="安装文件已损坏或不完整。" },
            new SetupLangMeta { Code="ja", Name="日本語", Rec="推奨", Other="その他", Native="ネイティブ", Title="HeyST Studio — セットアップ", Sub="オフライン設置 • レジストリ不使用 • CUDA • Vulkan • CPU", GpuTitle="GPU チェック", DirLabel="インストール先フォルダ：", Browse="参照...", AppLang="アプリ言語：", ChatLang="チャット言語：", Desktop="デスクトップにショートカットを作成", Launch="完了後に HeyST Studio を起動", Ready="インストールの準備ができました。", Close="閉じる", Install="インストール", Done="インストールが完了しました！", LaunchClose="起動して閉じる", GpuNotFound="専用 GPU が検出されませんでした — CPU モードを使用します。", GpuNonRtx=" — CUDA / Vulkan 対応", GpuRtxRec="（Vulkan GPU 対応）", InvalidDir="有効なインストールフォルダを選択してください。", AdminNeeded="選択したフォルダに書き込むには管理者権限が必要です。\n別のフォルダ（例: D:\\HeyST-Studio）も選択できます。", ExtractingFmt="展開中 ({0}%): {1}", ErrorPrefix="エラー: ", UpdWinTitle="HeyST Studio — 更新中", UpdTitle="HeyST Studio を更新しています...", UpdSub="データ（data、models、backups）は安全に保持されます。", UpdWait="アプリの終了を待っています...", UpdExtract="新バージョンのファイルを展開しています...", UpdDone="更新が完了しました！", UpdErr="更新中にエラーが発生しました:\n", UpdErrTitle="HeyST Studio アップデーター", PkgCorrupt="セットアップファイルが破損または不完全です。" },
            new SetupLangMeta { Code="ko", Name="한국어", Rec="권장", Other="기타", Native="원어", Title="HeyST Studio — 설치 마법사", Sub="오프라인 설치 • 레지스트리 미사용 • CUDA • Vulkan • CPU", GpuTitle="그래픽카드 확인", DirLabel="설치 폴더 (모든 데이터는 여기에 저장):", Browse="찾아보기...", AppLang="앱 언어:", ChatLang="대화 언어:", Desktop="바탕 화면 바로가기 만들기", Launch="설치 후 HeyST Studio 실행", Ready="설치 준비 완료.", Close="닫기", Install="설치", Done="설치가 완료되었습니다!", LaunchClose="실행 및 닫기", GpuNotFound="전용 GPU를 감지하지 못했습니다 — CPU 모드로 실행됩니다.", GpuNonRtx=" — CUDA / Vulkan 호환", GpuRtxRec=" (Vulkan GPU 준비됨)", InvalidDir="올바른 설치 폴더를 선택하세요.", AdminNeeded="선택한 폴더에 쓰려면 관리자 권한이 필요합니다.\n다른 폴더(예: D:\\HeyST-Studio)를 선택할 수도 있습니다.", ExtractingFmt="압축 해제 중 ({0}%): {1}", ErrorPrefix="오류: ", UpdWinTitle="HeyST Studio — 업데이트 중", UpdTitle="HeyST Studio 업데이트 중...", UpdSub="데이터(data, models, backups)는 안전하게 유지됩니다.", UpdWait="앱 종료 대기 중...", UpdExtract="새 버전 파일 압축 해제 중...", UpdDone="업데이트 완료!", UpdErr="업데이트 중 오류가 발생했습니다:\n", UpdErrTitle="HeyST Studio 업데이터", PkgCorrupt="설치 파일이 손상되었거나 불완전합니다." },
        };

        private static readonly string[,] ChatOOMeta = new[,]
        {
            { "tr", "TR", "Türkçe" },
            { "de", "DE", "Deutsch" },
            { "es", "ES", "Español" },
            { "fr", "FR", "Français" },
            { "it", "IT", "Italiano" },
            { "ru", "RU", "Русский" },
            { "zh-CN", "ZH", "中文 (简体)" },
        };

        private static readonly string[,] ChatOtherMeta = new[,]
        {
            { "pt", "PT", "Português" },
            { "ja", "JA", "日本語" },
            { "ko", "KO", "한국어" },
            { "ar", "AR", "العربية" },
            { "pl", "PL", "Polski" },
            { "nl", "NL", "Nederlands" },
            { "uk", "UK", "Українська" },
            { "vi", "VI", "Tiếng Việt" },
            { "hi", "HI", "हिन्दी" },
            { "id", "ID", "Bahasa Indonesia" },
        };

        private static string DetectSystemLang()
        {
            try
            {
                string name = CultureInfo.CurrentUICulture.Name.ToLowerInvariant();
                if (name.StartsWith("zh")) return "zh-CN";
                string two = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName.ToLowerInvariant();
                foreach (SetupLangMeta m in AppLangs)
                {
                    if (string.Equals(m.Code, two, StringComparison.OrdinalIgnoreCase))
                        return m.Code;
                }
            }
            catch { }
            return "en";
        }

        private static SetupLangMeta GetLangMeta(string code)
        {
            foreach (SetupLangMeta m in AppLangs)
            {
                if (string.Equals(m.Code, code, StringComparison.OrdinalIgnoreCase))
                    return m;
            }
            return AppLangs[0];
        }

        private static string DetectConfigLang(string appDir)
        {
            try
            {
                if (string.IsNullOrEmpty(appDir)) return "";
                string cfgPath = Path.Combine(appDir, "data", "config.json");
                if (File.Exists(cfgPath))
                {
                    string raw = File.ReadAllText(cfgPath, Encoding.UTF8);
                    Match m = Regex.Match(raw, "\"appLang\"\\s*:\\s*\"([^\"]+)\"");
                    if (m.Success) return m.Groups[1].Value.Trim();
                }
            }
            catch { }
            return "";
        }

        private bool _working;
        private bool _completed;
        private bool _createdInitialConfig;

        [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr GetShellWindow();

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint processAccess, bool bInheritHandle, uint processId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out LUID lpLuid);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool AdjustTokenPrivileges(IntPtr TokenHandle, bool DisableAllPrivileges, ref TOKEN_PRIVILEGES NewState, uint BufferLength, IntPtr PreviousState, IntPtr ReturnLength);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool DuplicateTokenEx(IntPtr hExistingToken, uint dwDesiredAccess, IntPtr lpTokenAttributes, int ImpersonationLevel, int TokenType, out IntPtr phNewToken);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcessWithTokenW(IntPtr hToken, uint dwLogonFlags, string lpApplicationName, string lpCommandLine, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

        private const uint PROCESS_QUERY_INFORMATION = 0x0400;
        private const uint TOKEN_DUPLICATE = 0x0002;
        private const uint TOKEN_QUERY = 0x0008;
        private const uint TOKEN_ASSIGN_PRIMARY = 0x0001;
        private const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
        private const uint TOKEN_ADJUST_DEFAULT = 0x0080;
        private const uint TOKEN_ADJUST_SESSIONID = 0x0100;
        private const uint SE_PRIVILEGE_ENABLED = 0x00000002;

        [StructLayout(LayoutKind.Sequential)]
        private struct LUID
        {
            public uint LowPart;
            public int HighPart;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct TOKEN_PRIVILEGES
        {
            public uint PrivilegeCount;
            public LUID Luid;
            public uint Attributes;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        public static string QuoteArg(string arg)
        {
            if (arg == null) return "\"\"";
            string s = arg.Replace("\"", "\\\"");
            int bs = 0;
            for (int i = s.Length - 1; i >= 0 && s[i] == '\\'; i--) bs++;
            if (bs > 0) s += new string('\\', bs);
            return "\"" + s + "\"";
        }

        public static void ShowAdminNeededMessage(string appDir, string appLang)
        {
            string cfgLang = DetectConfigLang(appDir);
            string code = !string.IsNullOrEmpty(appLang)
                ? appLang
                : (!string.IsNullOrEmpty(cfgLang) ? cfgLang : DetectSystemLang());
            SetupLangMeta lm = GetLangMeta(code);
            MessageBox.Show(lm.AdminNeeded, lm.UpdErrTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        public SetupForm(string updateDir, int waitPid, bool relaunch, string autoInstallDir, bool autoDesktop, bool autoLaunch, string autoAppLang, string autoChatLang, bool autoLangChanged, string desktopDir)
        {
            _isUpdateMode = !string.IsNullOrEmpty(updateDir);
            _updateDir = updateDir;
            _waitPid = waitPid;
            _relaunch = relaunch;
            _autoInstallDir = autoInstallDir;
            _autoDesktop = autoDesktop;
            _autoLaunch = autoLaunch;
            _desktopDir = desktopDir ?? "";
            _langUserChanged = autoLangChanged;
            _systemLang = DetectSystemLang();
            string cfgLang = _isUpdateMode ? DetectConfigLang(_updateDir) : "";
            _currentAppLang = !string.IsNullOrEmpty(autoAppLang)
                ? GetLangMeta(autoAppLang).Code
                : (!string.IsNullOrEmpty(cfgLang) ? GetLangMeta(cfgLang).Code : _systemLang);
            _selectedChatLang = !string.IsNullOrEmpty(autoChatLang) ? autoChatLang : _systemLang;

            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            Text = _isUpdateMode ? lm.UpdWinTitle : lm.Title;
            ClientSize = _isUpdateMode ? new Size(504, 188) : new Size(564, 480);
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
                SetupLangMeta lm = GetLangMeta(_currentAppLang);
                Label title = new Label();
                title.Text = lm.UpdTitle;
                title.Font = new Font("Segoe UI", 13f, FontStyle.Bold);
                title.ForeColor = TextColor;
                title.Location = new Point(22, 20);
                title.AutoSize = true;
                Controls.Add(title);

                Label sub = new Label();
                sub.Text = lm.UpdSub;
                sub.ForeColor = MutedColor;
                sub.Location = new Point(24, 50);
                sub.Size = new Size(456, 34);
                Controls.Add(sub);

                _progress = new ProgressBar();
                _progress.Location = new Point(24, 94);
                _progress.Size = new Size(456, 22);
                _progress.Minimum = 0;
                _progress.Maximum = 100;
                Controls.Add(_progress);

                _lblStatus = new Label();
                _lblStatus.Text = lm.UpdWait;
                _lblStatus.ForeColor = MutedColor;
                _lblStatus.Location = new Point(24, 128);
                _lblStatus.Size = new Size(456, 24);
                _lblStatus.AutoEllipsis = true;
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

            _lblHeaderSub = new Label();
            _lblHeaderSub.Font = new Font("Segoe UI", 8.8f);
            _lblHeaderSub.ForeColor = MutedColor;
            _lblHeaderSub.Location = new Point(24, 45);
            _lblHeaderSub.Size = new Size(516, 20);
            _lblHeaderSub.AutoEllipsis = true;
            header.Controls.Add(_lblHeaderSub);

            // GPU Check Card
            Panel gpuCard = new Panel();
            gpuCard.BackColor = PanelColor;
            gpuCard.Location = new Point(24, 88);
            gpuCard.Size = new Size(516, 54);
            Controls.Add(gpuCard);

            _lblGpuTitle = new Label();
            _lblGpuTitle.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            _lblGpuTitle.ForeColor = TextColor;
            _lblGpuTitle.Location = new Point(12, 8);
            _lblGpuTitle.AutoSize = true;
            gpuCard.Controls.Add(_lblGpuTitle);

            _lblGpuStatus = new Label();
            _lblGpuStatus.Text = "GPU...";
            _lblGpuStatus.ForeColor = MutedColor;
            _lblGpuStatus.Location = new Point(12, 29);
            _lblGpuStatus.Size = new Size(492, 20);
            _lblGpuStatus.AutoEllipsis = true;
            gpuCard.Controls.Add(_lblGpuStatus);

            // Language selectors
            _lblAppLang = new Label();
            _lblAppLang.ForeColor = TextColor;
            _lblAppLang.Location = new Point(24, 154);
            _lblAppLang.AutoSize = true;
            Controls.Add(_lblAppLang);

            _cmbAppLang = new ComboBox();
            _cmbAppLang.DropDownStyle = ComboBoxStyle.DropDownList;
            _cmbAppLang.BackColor = PanelColor;
            _cmbAppLang.ForeColor = TextColor;
            _cmbAppLang.Location = new Point(24, 176);
            _cmbAppLang.Size = new Size(224, 26);
            Controls.Add(_cmbAppLang);

            _lblChatLang = new Label();
            _lblChatLang.ForeColor = TextColor;
            _lblChatLang.Location = new Point(260, 154);
            _lblChatLang.AutoSize = true;
            Controls.Add(_lblChatLang);

            _cmbChatLang = new ComboBox();
            _cmbChatLang.DropDownStyle = ComboBoxStyle.DropDownList;
            _cmbChatLang.BackColor = PanelColor;
            _cmbChatLang.ForeColor = TextColor;
            _cmbChatLang.Location = new Point(260, 176);
            _cmbChatLang.Size = new Size(280, 26);
            Controls.Add(_cmbChatLang);

            _cmbChatOtherLang = new ComboBox();
            _cmbChatOtherLang.DropDownStyle = ComboBoxStyle.DropDownList;
            _cmbChatOtherLang.BackColor = PanelColor;
            _cmbChatOtherLang.ForeColor = TextColor;
            _cmbChatOtherLang.Location = new Point(260, 206);
            _cmbChatOtherLang.Size = new Size(280, 24);
            _cmbChatOtherLang.Visible = false;
            Controls.Add(_cmbChatOtherLang);

            PopulateSetupLanguageCombos();
            _cmbAppLang.SelectedIndexChanged += delegate
            {
                if (_populatingCombos) return;
                LangOption opt = _cmbAppLang.SelectedItem as LangOption;
                if (opt != null)
                {
                    _currentAppLang = opt.Code;
                    _langUserChanged = true;
                    ApplySetupLanguage();
                    PopulateSetupLanguageCombos();
                }
            };
            _cmbChatLang.SelectedIndexChanged += delegate
            {
                if (_populatingCombos) return;
                LangOption opt = _cmbChatLang.SelectedItem as LangOption;
                if (opt == null) return;
                _langUserChanged = true;
                if (opt.Code == "other")
                {
                    _cmbChatOtherLang.Visible = true;
                    LangOption o2 = _cmbChatOtherLang.SelectedItem as LangOption;
                    if (o2 != null) _selectedChatLang = o2.Code;
                }
                else
                {
                    _cmbChatOtherLang.Visible = false;
                    _selectedChatLang = opt.Code;
                }
            };
            _cmbChatOtherLang.SelectedIndexChanged += delegate
            {
                if (_populatingCombos) return;
                LangOption o2 = _cmbChatOtherLang.SelectedItem as LangOption;
                if (o2 != null && _cmbChatOtherLang.Visible)
                {
                    _selectedChatLang = o2.Code;
                    _langUserChanged = true;
                    PopulateSetupLanguageCombos();
                }
            };

            // Install path
            _lblDir = new Label();
            _lblDir.ForeColor = TextColor;
            _lblDir.Location = new Point(24, 238);
            _lblDir.Size = new Size(516, 22);
            _lblDir.AutoEllipsis = true;
            Controls.Add(_lblDir);

            _txtPath = new TextBox();
            _txtPath.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "HeyST-Studio");
            _txtPath.BackColor = PanelColor;
            _txtPath.ForeColor = TextColor;
            _txtPath.BorderStyle = BorderStyle.FixedSingle;
            _txtPath.Location = new Point(24, 262);
            _txtPath.Size = new Size(400, 26);
            Controls.Add(_txtPath);

            _btnBrowse = new Button();
            _btnBrowse.BackColor = PanelColor;
            _btnBrowse.ForeColor = TextColor;
            _btnBrowse.FlatStyle = FlatStyle.Flat;
            _btnBrowse.FlatAppearance.BorderColor = BorderColor;
            _btnBrowse.Location = new Point(432, 261);
            _btnBrowse.Size = new Size(108, 27);
            _btnBrowse.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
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
            _chkDesktop.Checked = true;
            _chkDesktop.ForeColor = TextColor;
            _chkDesktop.Location = new Point(24, 300);
            _chkDesktop.AutoSize = true;
            Controls.Add(_chkDesktop);

            _chkLaunch = new CheckBox();
            _chkLaunch.Checked = true;
            _chkLaunch.ForeColor = TextColor;
            _chkLaunch.Location = new Point(24, 326);
            _chkLaunch.AutoSize = true;
            Controls.Add(_chkLaunch);

            // Progress
            _progress = new ProgressBar();
            _progress.Location = new Point(24, 362);
            _progress.Size = new Size(516, 20);
            _progress.Minimum = 0;
            _progress.Maximum = 100;
            Controls.Add(_progress);

            _lblStatus = new Label();
            _lblStatus.ForeColor = MutedColor;
            _lblStatus.Location = new Point(24, 388);
            _lblStatus.Size = new Size(516, 22);
            _lblStatus.AutoEllipsis = true;
            Controls.Add(_lblStatus);

            // Buttons
            _btnClose = new Button();
            _btnClose.BackColor = PanelColor;
            _btnClose.ForeColor = TextColor;
            _btnClose.FlatStyle = FlatStyle.Flat;
            _btnClose.FlatAppearance.BorderColor = BorderColor;
            _btnClose.Location = new Point(236, 424);
            _btnClose.Size = new Size(112, 34);
            _btnClose.Click += delegate { if (!_working) Close(); };
            Controls.Add(_btnClose);

            _btnInstall = new Button();
            _btnInstall.BackColor = AccentColor;
            _btnInstall.ForeColor = Color.White;
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            _btnInstall.Location = new Point(356, 424);
            _btnInstall.Size = new Size(184, 34);
            _btnInstall.Click += OnInstallClick;
            Controls.Add(_btnInstall);

            ApplySetupLanguage();
        }

        private bool _populatingCombos;

        private void PopulateSetupLanguageCombos()
        {
            if (_populatingCombos || _cmbAppLang == null || _cmbChatLang == null) return;
            _populatingCombos = true;
            try
            {
                SetupLangMeta curMeta = GetLangMeta(_currentAppLang);
                SetupLangMeta sysMeta = GetLangMeta(_systemLang);

                _cmbAppLang.Items.Clear();
                List<SetupLangMeta> ordered = new List<SetupLangMeta>();
                ordered.Add(sysMeta);
                foreach (SetupLangMeta m in AppLangs)
                {
                    if (!string.Equals(m.Code, _systemLang, StringComparison.OrdinalIgnoreCase))
                        ordered.Add(m);
                }
                int appSelIdx = 0;
                for (int i = 0; i < ordered.Count; i++)
                {
                    SetupLangMeta m = ordered[i];
                    string label = string.Equals(m.Code, _systemLang, StringComparison.OrdinalIgnoreCase)
                        ? string.Format("{0} ({1})", m.Name, m.Rec)
                        : m.Name;
                    _cmbAppLang.Items.Add(new LangOption { Code = m.Code, Label = label });
                    if (string.Equals(m.Code, _currentAppLang, StringComparison.OrdinalIgnoreCase))
                        appSelIdx = i;
                }
                _cmbAppLang.SelectedIndex = appSelIdx;

                _cmbChatLang.Items.Clear();
                string enLabel = string.Equals(_systemLang, "en", StringComparison.OrdinalIgnoreCase)
                    ? string.Format("English ({0} · {1})", sysMeta.Native, sysMeta.Rec)
                    : string.Format("English ({0})", curMeta.Native);
                _cmbChatLang.Items.Add(new LangOption { Code = "en", Label = enLabel });

                List<int> ooOrder = new List<int>();
                for (int i = 0; i < ChatOOMeta.GetLength(0); i++)
                {
                    if (string.Equals(ChatOOMeta[i, 0], _systemLang, StringComparison.OrdinalIgnoreCase))
                        ooOrder.Insert(0, i);
                    else
                        ooOrder.Add(i);
                }
                bool isOther = !string.Equals(_selectedChatLang, "en", StringComparison.OrdinalIgnoreCase);
                int chatSelIdx = 0;
                foreach (int idx in ooOrder)
                {
                    string c = ChatOOMeta[idx, 0];
                    string sh = ChatOOMeta[idx, 1];
                    string nm = ChatOOMeta[idx, 2];
                    SetupLangMeta itemMeta = GetLangMeta(c);
                    string lbl = string.Equals(c, _systemLang, StringComparison.OrdinalIgnoreCase)
                        ? string.Format("{0} (EN → {1} · Online + Offline · {2})", nm, sh, itemMeta.Rec)
                        : string.Format("{0} (EN → {1} · Online + Offline)", nm, sh);
                    int pos = _cmbChatLang.Items.Add(new LangOption { Code = c, Label = lbl });
                    if (string.Equals(c, _selectedChatLang, StringComparison.OrdinalIgnoreCase))
                    {
                        chatSelIdx = pos;
                        isOther = false;
                    }
                }

                string otherShort = "";
                for (int i = 0; i < ChatOtherMeta.GetLength(0); i++)
                {
                    if (string.Equals(ChatOtherMeta[i, 0], _selectedChatLang, StringComparison.OrdinalIgnoreCase))
                        otherShort = ChatOtherMeta[i, 1];
                }
                string otherLbl = (isOther && !string.IsNullOrEmpty(otherShort))
                    ? string.Format("{0} (EN → {1} · Online)", curMeta.Other, otherShort)
                    : string.Format("{0} (Online)", curMeta.Other);
                int otherPos = _cmbChatLang.Items.Add(new LangOption { Code = "other", Label = otherLbl });
                if (isOther) chatSelIdx = otherPos;
                _cmbChatLang.SelectedIndex = chatSelIdx;

                _cmbChatOtherLang.Items.Clear();
                int oSelIdx = 0;
                for (int i = 0; i < ChatOtherMeta.GetLength(0); i++)
                {
                    string c = ChatOtherMeta[i, 0];
                    string sh = ChatOtherMeta[i, 1];
                    string nm = ChatOtherMeta[i, 2];
                    int pos = _cmbChatOtherLang.Items.Add(new LangOption { Code = c, Label = string.Format("{0} (EN → {1} · Online)", nm, sh) });
                    if (string.Equals(c, _selectedChatLang, StringComparison.OrdinalIgnoreCase))
                        oSelIdx = pos;
                }
                if (_cmbChatOtherLang.Items.Count > 0) _cmbChatOtherLang.SelectedIndex = oSelIdx;
                _cmbChatOtherLang.Visible = isOther;
            }
            finally
            {
                _populatingCombos = false;
            }
        }

        private void ApplySetupLanguage()
        {
            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            Text = lm.Title;
            if (_lblHeaderSub != null) _lblHeaderSub.Text = lm.Sub;
            if (_lblGpuTitle != null) _lblGpuTitle.Text = lm.GpuTitle;
            if (_lblAppLang != null) _lblAppLang.Text = lm.AppLang;
            if (_lblChatLang != null) _lblChatLang.Text = lm.ChatLang;
            if (_lblDir != null) _lblDir.Text = lm.DirLabel;
            if (_btnBrowse != null) _btnBrowse.Text = lm.Browse;
            if (_chkDesktop != null) _chkDesktop.Text = lm.Desktop;
            if (_chkLaunch != null) _chkLaunch.Text = lm.Launch;
            if (_lblStatus != null)
            {
                if (_completed) _lblStatus.Text = lm.Done;
                else if (!_working) _lblStatus.Text = lm.Ready;
            }
            if (_btnClose != null) _btnClose.Text = lm.Close;
            if (_btnInstall != null)
            {
                if (_completed) _btnInstall.Text = (_chkLaunch != null && _chkLaunch.Checked) ? lm.LaunchClose : "OK";
                else _btnInstall.Text = lm.Install;
            }
            UpdateGpuStatusText();
        }

        private static string SanitizeLangCode(string code)
        {
            if (string.IsNullOrEmpty(code)) return "en";
            string trimmed = code.Trim();
            if (Regex.IsMatch(trimmed, "^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$"))
                return trimmed;
            return "en";
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n").Replace("\t", "\\t");
        }

        private static void WriteUtf8NoBomAtomic(string path, string content)
        {
            UTF8Encoding utf8NoBom = new UTF8Encoding(false);
            string tmpPath = path + ".tmp";
            File.WriteAllText(tmpPath, content, utf8NoBom);
            if (File.Exists(path))
            {
                try
                {
                    File.Replace(tmpPath, path, null);
                    return;
                }
                catch
                {
                    File.Delete(path);
                }
            }
            File.Move(tmpPath, path);
        }

        private static Dictionary<string, object> GetOrCreateDict(Dictionary<string, object> parent, string key)
        {
            object val;
            if (parent.TryGetValue(key, out val))
            {
                Dictionary<string, object> d = val as Dictionary<string, object>;
                if (d != null) return d;
            }
            Dictionary<string, object> created = new Dictionary<string, object>();
            parent[key] = created;
            return created;
        }

        private bool WriteInitialLanguageConfig(string targetDir, string appLang, string chatLang, bool forceOverwrite)
        {
            try
            {
                string safeAppLang = SanitizeLangCode(appLang);
                string safeChatLang = SanitizeLangCode(chatLang);
                string dataDir = Path.Combine(targetDir, "data");
                Directory.CreateDirectory(dataDir);
                string cfgPath = Path.Combine(dataDir, "config.json");
                string trMode = string.Equals(safeChatLang, "en", StringComparison.OrdinalIgnoreCase) ? "off" : "both";
                string userLang = string.Equals(safeChatLang, "en", StringComparison.OrdinalIgnoreCase) ? "en" : safeChatLang;

                if (!File.Exists(cfgPath) || forceOverwrite)
                {
                    string json =
                        "{\r\n" +
                        "  \"schemaVersion\": 4,\r\n" +
                        "  \"general\": {\r\n" +
                        "    \"autoStart\": true,\r\n" +
                        "    \"llmPort\": 8080,\r\n" +
                        "    \"modelsDir\": \"models\",\r\n" +
                        "    \"userName\": \"User\",\r\n" +
                        "    \"appLang\": \"" + EscapeJson(safeAppLang) + "\",\r\n" +
                        "    \"chatLang\": \"" + EscapeJson(safeChatLang) + "\"\r\n" +
                        "  },\r\n" +
                        "  \"translation\": {\r\n" +
                        "    \"mode\": \"" + EscapeJson(trMode) + "\",\r\n" +
                        "    \"provider\": \"google\",\r\n" +
                        "    \"userLang\": \"" + EscapeJson(userLang) + "\",\r\n" +
                        "    \"modelLang\": \"en\"\r\n" +
                        "  }\r\n" +
                        "}\r\n";
                    WriteUtf8NoBomAtomic(cfgPath, json);
                    return true;
                }

                string existing = File.ReadAllText(cfgPath, Encoding.UTF8).TrimStart('\uFEFF');
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = int.MaxValue;
                Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(existing);
                if (root == null) return false;

                Dictionary<string, object> general = GetOrCreateDict(root, "general");
                string existingAppLang = "";
                object existingVal;
                if (general.TryGetValue("appLang", out existingVal) && existingVal != null)
                {
                    existingAppLang = existingVal.ToString().Trim();
                }

                if (!_langUserChanged && !string.IsNullOrEmpty(existingAppLang))
                {
                    return false;
                }

                general["appLang"] = safeAppLang;
                general["chatLang"] = safeChatLang;

                if (_langUserChanged)
                {
                    Dictionary<string, object> translation = GetOrCreateDict(root, "translation");
                    translation["mode"] = trMode;
                    translation["userLang"] = userLang;
                }

                string updated = ser.Serialize(root);
                WriteUtf8NoBomAtomic(cfgPath, updated);
                return false;
            }
            catch { return false; }
        }

        private void UpdateGpuStatusText()
        {
            if (_lblGpuStatus == null || !_gpuCheckDone) return;
            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            string summary;
            bool ok = false;
            if (!string.IsNullOrEmpty(_gpuName))
            {
                string vramTxt = _gpuVramMb > 0
                    ? string.Format(" ({0:0.0} GB VRAM · CUDA)", _gpuVramMb / 1024.0)
                    : " (CUDA)";
                summary = _gpuName + vramTxt;
                if (!_gpuHasRtx && _gpuIsNvidia) summary += lm.GpuNonRtx;
                ok = _gpuIsNvidia || _gpuHasRtx;
            }
            else if (!string.IsNullOrEmpty(_gpuFallbackNames))
            {
                summary = _gpuFallbackNames + (_gpuHasVulkan ? lm.GpuRtxRec : "");
                ok = _gpuHasVulkan;
            }
            else
            {
                summary = lm.GpuNotFound;
                ok = false;
            }

            _lblGpuStatus.Text = (ok ? "✓ " : "⚠ ") + summary;
            _lblGpuStatus.ForeColor = ok ? GreenColor : AmberColor;
        }

        private void DetectGpuAsync()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool hasRtx = false;
                bool isNvidia = false;
                bool hasVulkan = false;
                string chosenName = "";
                int chosenVramMb = 0;
                string fallbackNames = "";
                try
                {
                    string smi = RunProcessCapture("nvidia-smi", "--query-gpu=name,memory.total --format=csv,noheader,nounits", 4000);
                    if (!string.IsNullOrEmpty(smi))
                    {
                        string[] lines = smi.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                        foreach (string rawLine in lines)
                        {
                            string[] parts = rawLine.Split(',');
                            string name = parts.Length > 0 ? parts[0].Trim() : rawLine.Trim();
                            if (string.IsNullOrEmpty(name)) continue;
                            string mem = parts.Length > 1 ? parts[1].Trim() : "";
                            double vramVal = 0;
                            int vramMb = double.TryParse(mem, NumberStyles.Float, CultureInfo.InvariantCulture, out vramVal)
                                ? (int)Math.Round(vramVal)
                                : 0;
                            bool lineIsRtx = name.IndexOf("RTX", StringComparison.OrdinalIgnoreCase) >= 0;
                            bool lineIsNvidia = name.IndexOf("NVIDIA", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                                name.IndexOf("GeForce", StringComparison.OrdinalIgnoreCase) >= 0;
                            if (lineIsRtx || string.IsNullOrEmpty(chosenName))
                            {
                                chosenName = name;
                                chosenVramMb = vramMb;
                                hasRtx = lineIsRtx;
                                isNvidia = lineIsNvidia || lineIsRtx;
                                if (lineIsRtx) break;
                            }
                        }
                    }
                    else
                    {
                        using (ManagementObjectSearcher searcher = new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController"))
                        using (ManagementObjectCollection results = searcher.Get())
                        {
                            List<string> names = new List<string>();
                            foreach (ManagementObject obj in results)
                            {
                                using (obj)
                                {
                                    object n = obj["Name"];
                                    if (n == null) continue;
                                    string ns = n.ToString().Trim();
                                    if (string.IsNullOrEmpty(ns)) continue;
                                    if (Regex.IsMatch(ns, "Microsoft Basic|Remote Display|Virtual", RegexOptions.IgnoreCase))
                                        continue;
                                    names.Add(ns);
                                }
                            }
                            if (names.Count > 0)
                            {
                                fallbackNames = string.Join(" / ", names.ToArray());
                                foreach (string n in names)
                                {
                                    if (n.IndexOf("RTX", StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        hasRtx = true;
                                        isNvidia = true;
                                    }
                                    if (Regex.IsMatch(n, "AMD|Radeon|Intel|Arc|Iris|UHD|NVIDIA|GeForce", RegexOptions.IgnoreCase))
                                    {
                                        hasVulkan = true;
                                    }
                                }
                            }
                        }
                    }
                }
                catch { }

                SafeInvoke(delegate
                {
                    _gpuHasRtx = hasRtx;
                    _gpuIsNvidia = isNvidia;
                    _gpuHasVulkan = hasVulkan;
                    _gpuName = chosenName;
                    _gpuVramMb = chosenVramMb;
                    _gpuFallbackNames = fallbackNames;
                    _gpuCheckDone = true;
                    UpdateGpuStatusText();
                });
            });
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            if (_completed)
            {
                if (_createdInitialConfig)
                {
                    WriteInitialLanguageConfig(_txtPath.Text.Trim(), _currentAppLang, _selectedChatLang, true);
                }
                if (_chkLaunch.Checked) LaunchApp(_txtPath.Text.Trim());
                Close();
                return;
            }
            if (_working) return;

            string targetDir = _txtPath.Text.Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show(this, lm.InvalidDir, "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool createDesktop = _chkDesktop.Checked;
            bool launchAfter = _chkLaunch.Checked;

            if (!CanWriteToDirectory(targetDir) && !IsAdmin())
            {
                try
                {
                    string desktop = !string.IsNullOrEmpty(_desktopDir)
                        ? _desktopDir
                        : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    string selfExe = Assembly.GetExecutingAssembly().Location;
                    ProcessStartInfo psi = new ProcessStartInfo(selfExe);
                    psi.Arguments = string.Format(
                        "--install-dir {0} --desktop {1} --launch {2} --app-lang {3} --chat-lang {4} --lang-changed {5} --desktop-dir {6}",
                        QuoteArg(targetDir.TrimEnd('\\')),
                        createDesktop ? "1" : "0",
                        launchAfter ? "1" : "0",
                        QuoteArg(_currentAppLang),
                        QuoteArg(_selectedChatLang),
                        _langUserChanged ? "1" : "0",
                        QuoteArg(desktop));
                    psi.Verb = "runas";
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                    Close();
                }
                catch
                {
                    MessageBox.Show(this, lm.AdminNeeded, "HeyST Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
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
            _cmbAppLang.Enabled = false;
            _cmbChatLang.Enabled = false;
            _cmbChatOtherLang.Enabled = false;

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Directory.CreateDirectory(targetDir);
                    GrantUsersModifyPermission(targetDir);
                    ExtractEmbeddedArchive(targetDir, false);
                    CleanLegacyFlatEngineFiles(targetDir);

                    string dataDir = Path.Combine(targetDir, "data");
                    string modelsDir = Path.Combine(targetDir, "models");
                    string backupsDir = Path.Combine(targetDir, "backups");
                    Directory.CreateDirectory(dataDir);
                    Directory.CreateDirectory(modelsDir);
                    Directory.CreateDirectory(backupsDir);
                    ApplyNotIndexed(dataDir);
                    ApplyNotIndexed(backupsDir);
                    _createdInitialConfig = WriteInitialLanguageConfig(targetDir, _currentAppLang, _selectedChatLang, false);

                    if (createDesktop)
                    {
                        CreateDesktopShortcut(targetDir, _desktopDir);
                    }
                    RefreshShellIconCache();

                    SafeInvoke(delegate
                    {
                        SetupLangMeta doneMeta = GetLangMeta(_currentAppLang);
                        _working = false;
                        _completed = true;
                        _progress.Value = 100;
                        _lblStatus.Text = doneMeta.Done;
                        _lblStatus.ForeColor = GreenColor;
                        _btnInstall.Text = _chkLaunch.Checked ? doneMeta.LaunchClose : "OK";
                        _btnInstall.BackColor = GreenColor;
                        _btnInstall.Enabled = true;
                        _btnClose.Enabled = true;
                    });
                }
                catch (Exception ex)
                {
                    SafeInvoke(delegate
                    {
                        SetupLangMeta errMeta = GetLangMeta(_currentAppLang);
                        _working = false;
                        _lblStatus.Text = errMeta.ErrorPrefix + ex.Message;
                        _lblStatus.ForeColor = AmberColor;
                        _btnInstall.Enabled = true;
                        _btnClose.Enabled = true;
                        _btnBrowse.Enabled = true;
                        _txtPath.Enabled = true;
                        _chkDesktop.Enabled = true;
                        _cmbAppLang.Enabled = true;
                        _cmbChatLang.Enabled = true;
                        _cmbChatOtherLang.Enabled = true;
                    });
                }
            });
        }

        private void StartUpdateWorker()
        {
            _working = true;
            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    if (_waitPid > 0)
                    {
                        SetStatus(lm.UpdWait);
                        WaitForPidExit(_waitPid, 30000);
                    }
                    Thread.Sleep(500);
                    KillProcessesInsideDir(_updateDir);

                    SetStatus(lm.UpdExtract);
                    ExtractEmbeddedArchive(_updateDir, true);
                    CleanLegacyFlatEngineFiles(_updateDir);

                    string dataDir = Path.Combine(_updateDir, "data");
                    string backupsDir = Path.Combine(_updateDir, "backups");
                    Directory.CreateDirectory(dataDir);
                    Directory.CreateDirectory(backupsDir);
                    ApplyNotIndexed(dataDir);
                    ApplyNotIndexed(backupsDir);
                    RefreshShellIconCache();

                    SetStatus(lm.UpdDone);
                    SafeInvoke(delegate { _progress.Value = 100; });

                    if (_relaunch)
                    {
                        LaunchApp(_updateDir);
                    }

                    SafeInvoke(delegate
                    {
                        ScheduleSelfCleanupIfInStaging(_updateDir);
                        _working = false;
                        Close();
                    });
                }
                catch (Exception ex)
                {
                    SafeInvoke(delegate
                    {
                        _working = false;
                        MessageBox.Show(this, lm.UpdErr + ex.Message, lm.UpdErrTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                        Close();
                    });
                }
            });
        }

        private static void CleanLegacyFlatEngineFiles(string targetDir)
        {
            try
            {
                if (string.IsNullOrEmpty(targetDir)) return;
                string engineDir = Path.Combine(targetDir, "resources", "engine");
                string newCudaExe = Path.Combine(engineDir, "cuda", "llama-server.exe");
                if (!Directory.Exists(engineDir) || !File.Exists(newCudaExe)) return;

                foreach (string f in Directory.GetFiles(engineDir))
                {
                    string ext = Path.GetExtension(f);
                    if (string.Equals(ext, ".exe", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(ext, ".dll", StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Delete(f); } catch { }
                    }
                }
            }
            catch { }
        }

        private void ExtractEmbeddedArchive(string targetDir, bool preserveUserData)
        {
            SetupLangMeta lm = GetLangMeta(_currentAppLang);
            string selfExe = Assembly.GetExecutingAssembly().Location;
            using (FileStream fs = new FileStream(selfExe, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length < Program.FooterSize)
                    throw new InvalidOperationException(lm.PkgCorrupt);

                fs.Seek(-Program.FooterSize, SeekOrigin.End);
                byte[] footer = new byte[Program.FooterSize];
                if (fs.Read(footer, 0, Program.FooterSize) != Program.FooterSize)
                    throw new InvalidOperationException(lm.PkgCorrupt);

                for (int i = 0; i < 8; i++)
                {
                    if (footer[i] != Program.Magic[i])
                        throw new InvalidOperationException(lm.PkgCorrupt);
                }

                long zipOffset = (long)BitConverter.ToUInt64(footer, 8);
                long zipLength = (long)BitConverter.ToUInt64(footer, 16);
                if (zipOffset <= 0 || zipLength <= 0 || zipOffset + zipLength > fs.Length)
                    throw new InvalidOperationException(lm.PkgCorrupt);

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
                                _lblStatus.Text = string.Format(lm.ExtractingFmt, pct, label);
                            });
                        }
                    }
                }
            }
        }

        private static void ExtractEntryWithRetry(ZipArchiveEntry entry, string destPath)
        {
            for (int attempt = 0; attempt < 6; attempt++)
            {
                try
                {
                    entry.ExtractToFile(destPath, true);
                    return;
                }
                catch (IOException)
                {
                    if (attempt == 5) throw;
                    try { if (File.Exists(destPath)) File.SetAttributes(destPath, FileAttributes.Normal); } catch { }
                    Thread.Sleep(300 * (attempt + 1));
                }
                catch (UnauthorizedAccessException)
                {
                    if (attempt == 5) throw;
                    try { if (File.Exists(destPath)) File.SetAttributes(destPath, FileAttributes.Normal); } catch { }
                    Thread.Sleep(300 * (attempt + 1));
                }
            }
        }

        private static void WaitForPidExit(int pid, int timeoutMs)
        {
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    if (!p.HasExited) p.WaitForExit(timeoutMs);
                }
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

        private static void CreateDesktopShortcut(string targetDir, string preferredDesktopDir)
        {
            try
            {
                string desktop = !string.IsNullOrEmpty(preferredDesktopDir)
                    ? preferredDesktopDir
                    : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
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

        public static bool IsAdmin()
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

        public static bool CanWriteToDirectory(string dir)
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

        private static bool TryLaunchDeElevated(string exePath, string workingDir)
        {
            IntPtr hCurToken = IntPtr.Zero;
            IntPtr hShellProc = IntPtr.Zero;
            IntPtr hShellToken = IntPtr.Zero;
            IntPtr hPrimaryToken = IntPtr.Zero;
            PROCESS_INFORMATION pi = new PROCESS_INFORMATION();
            try
            {
                using (Process self = Process.GetCurrentProcess())
                {
                    if (!OpenProcessToken(self.Handle, TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out hCurToken))
                        return false;
                }

                LUID luid;
                if (!LookupPrivilegeValue(null, "SeIncreaseQuotaPrivilege", out luid))
                    return false;

                TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
                tp.PrivilegeCount = 1;
                tp.Luid = luid;
                tp.Attributes = SE_PRIVILEGE_ENABLED;
                AdjustTokenPrivileges(hCurToken, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);

                IntPtr shellWnd = GetShellWindow();
                if (shellWnd == IntPtr.Zero) return false;

                uint shellPid;
                GetWindowThreadProcessId(shellWnd, out shellPid);
                if (shellPid == 0) return false;

                hShellProc = OpenProcess(PROCESS_QUERY_INFORMATION, false, shellPid);
                if (hShellProc == IntPtr.Zero) return false;

                if (!OpenProcessToken(hShellProc, TOKEN_DUPLICATE, out hShellToken))
                    return false;

                uint access = TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_ADJUST_DEFAULT | TOKEN_ADJUST_SESSIONID;
                if (!DuplicateTokenEx(hShellToken, access, IntPtr.Zero, 2, 1, out hPrimaryToken))
                    return false;

                STARTUPINFO si = new STARTUPINFO();
                si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
                return CreateProcessWithTokenW(hPrimaryToken, 0, exePath, null, 0, IntPtr.Zero, workingDir, ref si, out pi);
            }
            catch
            {
                return false;
            }
            finally
            {
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
                if (hPrimaryToken != IntPtr.Zero) CloseHandle(hPrimaryToken);
                if (hShellToken != IntPtr.Zero) CloseHandle(hShellToken);
                if (hShellProc != IntPtr.Zero) CloseHandle(hShellProc);
                if (hCurToken != IntPtr.Zero) CloseHandle(hCurToken);
            }
        }

        private static void LaunchApp(string targetDir)
        {
            string exe = Path.Combine(targetDir, "HeyST Studio.exe");
            if (!File.Exists(exe)) return;

            if (IsAdmin())
            {
                if (TryLaunchDeElevated(exe, targetDir)) return;
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe);
                psi.WorkingDirectory = targetDir;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch { }
        }

        private static void ScheduleSelfCleanupIfInStaging(string updateDir)
        {
            try
            {
                string selfExe = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
                string stagingUpdate = Path.GetFullPath(Path.Combine(updateDir, "_staging", "update")).TrimEnd(Path.DirectorySeparatorChar);
                string stagingPrefix = stagingUpdate + Path.DirectorySeparatorChar;
                if (selfExe.StartsWith(stagingPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    string cmd = "/c for /L %i in (1,1,15) do (ping 127.0.0.1 -n 2 >nul & rmdir /s /q \"" + stagingUpdate + "\" 2>nul & if not exist \"" + stagingUpdate + "\" exit /b 0)";
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmd);
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    psi.WorkingDirectory = Path.GetPathRoot(updateDir) ?? "C:\\";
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

        private static string RunProcessCapture(string fileName, string args, int timeoutMs)
        {
            try
            {
                StringBuilder outBuf = new StringBuilder();
                ProcessStartInfo psi = new ProcessStartInfo(fileName, args);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = new Process())
                {
                    p.StartInfo = psi;
                    p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                    {
                        if (e.Data != null) outBuf.AppendLine(e.Data);
                    };
                    p.ErrorDataReceived += delegate { };
                    if (!p.Start()) return "";
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    if (!p.WaitForExit(timeoutMs))
                    {
                        try { p.Kill(); } catch { }
                        return "";
                    }
                    p.WaitForExit();
                    return outBuf.ToString().Trim();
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
