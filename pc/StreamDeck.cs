// Stream Deck tablette : appli PC (icône près de l'horloge).
// Elle lance le serveur Python (server\deck.py), le relance s'il plante, et arrête tout quand on la quitte.
// Compilation : pc\build.ps1 (compilateur C# fourni avec Windows, C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Management;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Stream Deck tablette")]
[assembly: AssemblyProduct("Stream Deck tablette")]
[assembly: AssemblyDescription("Stream Deck tablette")]
[assembly: AssemblyVersion("1.3.0.0")]
[assembly: AssemblyFileVersion("1.3.0.0")]

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        bool background = Array.IndexOf(args, "--background") >= 0;
        bool first;
        using (Mutex mutex = new Mutex(true, "Local\\StreamDeckTabletteApp", out first))
        {
            bool open = Array.IndexOf(args, "--open") >= 0;
            if (!first)
            {
                // déjà lancée : un double-clic ouvre la page de configuration
                if (!background) App.OpenConfig();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (App app = new App(background || open))
            {
                if (open) App.OpenConfig();
                Application.Run(app);
            }
        }
    }
}

class App : ApplicationContext
{
    const int Port = 47800;
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunName = "StreamDeckTablette";
    // français si Windows est en français, anglais sinon (comme l'interface)
    static readonly bool French = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "fr";
    static string L(string fr, string en) { return French ? fr : en; }
    static readonly string AppName = L("Stream Deck tablette", "Stream Deck tablet");
    static readonly string Base = "http://127.0.0.1:" + Port;

    readonly string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    readonly NotifyIcon tray = new NotifyIcon();
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly ToolStripMenuItem itStatus = new ToolStripMenuItem();
    readonly ToolStripMenuItem itToggle = new ToolStripMenuItem();
    readonly ToolStripMenuItem itConfig = new ToolStripMenuItem(L("Configurer les touches", "Configure keys"));
    readonly ToolStripMenuItem itAuto = new ToolStripMenuItem(L("Lancer avec Windows", "Start with Windows"));
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly SynchronizationContext ui;
    readonly Icon iconOn, iconOff;
    readonly IntPtr job;
    readonly bool adbWasRunning;

    Process server;
    bool wanted;          // l'utilisateur veut que le serveur tourne
    bool checking;        // une vérification est en cours
    int fails;            // réponses manquées d'affilée
    int crashes;          // plantages rapprochés
    DateTime startedAt, retryAt = DateTime.MinValue;
    string status = L("Démarrage…", "Starting…");

    public App(bool background)
    {
        // crée la fenêtre invisible de Windows Forms, pour revenir sur le fil principal
        menu.CreateControl();
        ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
        Icon app = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"))
            if (s != null) app = new Icon(s, SystemInformation.SmallIconSize);
        iconOn = app;
        iconOff = Grey(app);
        job = CreateKillJob();

        itStatus.Enabled = false;
        itConfig.Font = new Font(menu.Font, FontStyle.Bold);
        itConfig.Click += delegate { if (!wanted) StartServer(); OpenConfig(); };
        itToggle.Click += delegate { if (wanted) StopServer(); else StartServer(); };
        itAuto.Click += delegate { SetAutoStart(!AutoStart()); };
        ToolStripMenuItem quit = new ToolStripMenuItem(L("Quitter", "Quit"));
        quit.Click += delegate { Quit(); };
        menu.Items.AddRange(new ToolStripItem[] { itStatus, new ToolStripSeparator(), itConfig, itToggle, itAuto,
            new ToolStripSeparator(), quit });
        menu.Renderer = new DarkRenderer();
        menu.BackColor = DarkRenderer.Back;
        foreach (ToolStripItem i in menu.Items) { i.ForeColor = Color.White; i.Padding = new Padding(0, 3, 0, 3); }
        menu.Opening += delegate { itAuto.Checked = AutoStart(); Check(); Refresh(); };

        tray.ContextMenuStrip = menu;
        tray.Icon = iconOff;
        tray.Text = AppName;
        tray.MouseDoubleClick += delegate(object o, MouseEventArgs e) { if (e.Button == MouseButtons.Left) itConfig.PerformClick(); };
        tray.Visible = true;

        // un adb lancé par notre ancien serveur est à nous aussi
        adbWasRunning = !RemoveOldVersion() && Process.GetProcessesByName("adb").Length > 0;
        Application.ApplicationExit += delegate { Cleanup(); };
        SystemEvents.SessionEnded += delegate { Cleanup(); };

        timer.Interval = 5000;
        timer.Tick += delegate { Tick(); };
        timer.Start();
        StartServer();
        if (!background && wanted)
            tray.ShowBalloonTip(5000, AppName, L("L'appli tourne ici, près de l'horloge. Clic droit pour configurer, arrêter ou quitter.", "The app runs here, next to the clock. Right-click to configure, stop or quit."), ToolTipIcon.None);
    }

    // ------------------------------------------------------------ serveur
    void StartServer()
    {
        wanted = true;
        fails = 0;
        if (server != null) return;
        string deck = Path.Combine(root, @"server\deck.py");
        if (!File.Exists(deck))
        {
            wanted = false; SetStatus(L("Dossier « server » introuvable", "\"server\" folder not found"));
            MessageBox.Show(L("Le dossier « server » est introuvable à côté de StreamDeck.exe.\n\nGarde l'appli dans son dossier (utilise un raccourci si tu la veux sur le bureau).", "The \"server\" folder was not found next to StreamDeck.exe.\n\nKeep the app in its folder (use a shortcut if you want it on the desktop)."),
                AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        string py = FindPython();
        if (py == null)
        {
            wanted = false; SetStatus(L("Python n'est pas installé", "Python is not installed"));
            if (MessageBox.Show(L("Il faut Python 3.10 ou plus récent pour faire tourner le Stream Deck.\n\nOuvrir la page de téléchargement ?", "Python 3.10 or newer is required to run the Stream Deck.\n\nOpen the download page?"),
                AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                Open("https://www.python.org/downloads/windows/");
            return;
        }
        ProcessStartInfo si = new ProcessStartInfo(py, "-X faulthandler -X utf8 \"" + deck + "\"");
        si.WorkingDirectory = root;
        si.UseShellExecute = false;
        si.CreateNoWindow = true;
        si.RedirectStandardError = true;
        si.StandardErrorEncoding = Encoding.UTF8;
        Process p = new Process();
        p.StartInfo = si;
        p.EnableRaisingEvents = true;
        p.ErrorDataReceived += delegate(object o, DataReceivedEventArgs e) { if (e.Data != null) CrashLog(e.Data); };
        p.Exited += delegate { ui.Post(delegate { OnExit(p); }, null); };
        try { p.Start(); }
        catch (Exception ex) { wanted = false; SetStatus(L("Impossible de lancer Python", "Could not start Python")); CrashLog(ex.Message); return; }
        AssignProcessToJobObject(job, p.Handle);
        p.BeginErrorReadLine();
        server = p;
        startedAt = DateTime.Now;
        SetStatus(L("Démarrage…", "Starting…"));
    }

    void StopServer()
    {
        wanted = false;
        KillServer();
        SetStatus(L("Arrêté", "Stopped"));
    }

    void KillServer()
    {
        Process p = server;
        server = null;
        if (p == null) return;
        try { if (!p.HasExited) { p.Kill(); p.WaitForExit(3000); } } catch (Exception) { }
        p.Dispose();
    }

    void OnExit(Process p)
    {
        if (p != server) return;   // arrêt demandé
        server = null;
        p.Dispose();
        if (!wanted) return;
        crashes = (DateTime.Now - startedAt).TotalSeconds < 60 ? crashes + 1 : 1;
        // relance de plus en plus espacée si ça replante aussitôt
        retryAt = DateTime.Now.AddSeconds(Math.Min(60, 2 * crashes));
        CrashLog("serveur arrêté, relance prévue");
        SetStatus(L("Relance du serveur…", "Restarting the server…"));
    }

    void Tick()
    {
        if (!wanted) return;
        if (server == null) { if (DateTime.Now >= retryAt) StartServer(); return; }
        Check();
    }

    // demande son état au serveur, sans bloquer le menu
    void Check()
    {
        if (checking || server == null) return;
        checking = true;
        Process asked = server;
        ThreadPool.QueueUserWorkItem(delegate
        {
            string json = null;
            try
            {
                HttpWebRequest rq = (HttpWebRequest)WebRequest.Create(Base + "/api/status");
                rq.Proxy = null; rq.Timeout = 4000; rq.ReadWriteTimeout = 4000; rq.KeepAlive = false;
                using (WebResponse rs = rq.GetResponse())
                using (StreamReader r = new StreamReader(rs.GetResponseStream(), Encoding.UTF8)) json = r.ReadToEnd();
            }
            catch (Exception) { }
            ui.Post(delegate { checking = false; if (asked == server) OnStatus(json); }, null);
        });
    }

    void OnStatus(string json)
    {
        if (json == null)
        {
            // six vérifications sans réponse (~30 s) : serveur bloqué, on le relance
            if (++fails >= 6) { CrashLog("le serveur ne répond plus, relance"); KillServer(); StartServer(); }
            return;
        }
        fails = 0;
        Match m = Regex.Match(json, "\"tablets\": \\[([^\\]]*)\\]");
        string t = m.Success ? m.Groups[1].Value : "";
        SetStatus(t.Contains("usb") ? L("Tablette connectée en USB", "Tablet connected over USB") : t.Contains("wifi") ? L("Tablette connectée en Wi-Fi", "Tablet connected over Wi-Fi") : L("En attente de la tablette", "Waiting for the tablet"));
    }

    // ------------------------------------------------------------ affichage
    void SetStatus(string s)
    {
        status = s;
        Refresh();
    }

    void Refresh()
    {
        itStatus.Text = status;
        itToggle.Text = wanted ? L("Arrêter le serveur", "Stop the server") : L("Démarrer le serveur", "Start the server");
        tray.Icon = wanted ? iconOn : iconOff;
        tray.Text = AppName + "\n" + status;
    }

    public static void OpenConfig()
    {
        // au tout début, le serveur met une ou deux secondes à répondre
        Thread t = new Thread(delegate()
        {
            for (int i = 0; i < 40; i++)
            {
                try
                {
                    HttpWebRequest rq = (HttpWebRequest)WebRequest.Create(Base + "/api/ping");
                    rq.Proxy = null; rq.Timeout = 1000;
                    using (rq.GetResponse()) break;
                }
                catch (Exception) { Thread.Sleep(250); }
            }
            Open(Base + "/?pc=1");
        });
        t.Start();
    }

    static void Open(string url)
    {
        try { Process.Start(url); } catch (Exception) { }
    }

    static Icon Grey(Icon src)
    {
        using (Bitmap b = src.ToBitmap())
        using (Bitmap o = new Bitmap(b.Width, b.Height))
        {
            for (int y = 0; y < b.Height; y++)
                for (int x = 0; x < b.Width; x++)
                {
                    Color c = b.GetPixel(x, y);
                    int g = (c.R * 3 + c.G * 6 + c.B) / 10;
                    o.SetPixel(x, y, Color.FromArgb(c.A * 7 / 10, g, g, g));
                }
            return Icon.FromHandle(o.GetHicon());
        }
    }

    // ------------------------------------------------------------ démarrage avec Windows
    static bool AutoStart()
    {
        using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey))
        {
            string v = k == null ? null : k.GetValue(RunName) as string;
            return v != null && v.IndexOf(Application.ExecutablePath, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    static void SetAutoStart(bool on)
    {
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (on) k.SetValue(RunName, "\"" + Application.ExecutablePath + "\" --background");
            else k.DeleteValue(RunName, false);
        }
    }

    // ------------------------------------------------------------ ancienne version (gardien + tâche planifiée)
    bool RemoveOldVersion()
    {
        bool found = false;
        string lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Stream Deck tablette.lnk");
        if (File.Exists(lnk))
        {
            Run("schtasks.exe", "/delete /f /tn \"Stream Deck tablette (gardien)\"");
            try { File.Delete(lnk); SetAutoStart(true); } catch (Exception) { }
        }
        // l'ancienne icône du bureau lançait le serveur toute seule : elle passe maintenant par l'appli
        foreach (string n in new[] { "Stream Deck - configurer.lnk", "Stream Deck - configure.lnk" })
        {
            string f = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), n);
            if (!File.Exists(f)) continue;
            try
            {
                dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic l = sh.CreateShortcut(f);
                if (((string)l.Arguments).IndexOf(root + "\\server\\deck.py", StringComparison.OrdinalIgnoreCase) < 0) continue;
                l.TargetPath = Application.ExecutablePath; l.Arguments = "--open"; l.WorkingDirectory = root;
                l.Save();
            }
            catch (Exception) { }
        }
        // serveur ou gardien de ce dossier resté ouvert : le port doit être libre
        try
        {
            using (ManagementObjectSearcher q = new ManagementObjectSearcher(
                "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='pythonw.exe' OR Name='python.exe'"))
            {
                List<int> old = new List<int>();
                foreach (ManagementObject o in q.Get())
                {
                    string c = (o["CommandLine"] as string ?? "").Replace('/', '\\');
                    bool mine = c.IndexOf(root + "\\server\\", StringComparison.OrdinalIgnoreCase) >= 0;
                    // le gardien d'abord, sinon il relancerait le serveur
                    if (mine && c.Contains("watchdog.pyw")) old.Insert(0, Convert.ToInt32(o["ProcessId"]));
                    else if (mine && c.Contains("deck.py")) old.Add(Convert.ToInt32(o["ProcessId"]));
                }
                foreach (int id in old)
                    try { Process p = Process.GetProcessById(id); p.Kill(); p.WaitForExit(3000); found = true; } catch (Exception) { }
            }
        }
        catch (Exception) { }
        return found;
    }

    // ------------------------------------------------------------ arrêt
    bool cleaned;

    void Quit()
    {
        timer.Stop();
        Cleanup();
        ExitThread();
    }

    void Cleanup()
    {
        if (cleaned) return;
        cleaned = true;
        wanted = false;
        KillServer();
        tray.Visible = false;
        // adb reste en mémoire après le serveur : on le ferme, sauf s'il tournait déjà avant nous
        if (!adbWasRunning && Process.GetProcessesByName("adb").Length > 0)
        {
            string adb = FindAdb();
            if (adb != null) Run(adb, "kill-server");
        }
    }

    // ------------------------------------------------------------ outils
    static void Run(string exe, string args)
    {
        try
        {
            ProcessStartInfo si = new ProcessStartInfo(exe, args);
            si.UseShellExecute = false; si.CreateNoWindow = true;
            using (Process p = Process.Start(si)) p.WaitForExit(5000);
        }
        catch (Exception) { }
    }

    string FindAdb()
    {
        foreach (string d in new[] { root, Path.GetDirectoryName(root) })
            foreach (string sub in new[] { "platform-tools", "adb", "scrcpy" })
            {
                string f = Path.Combine(d ?? root, sub, "adb.exe");
                if (File.Exists(f)) return f;
            }
        return InPath("adb.exe");
    }

    static string InPath(string exe)
    {
        foreach (string d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                string f = Path.Combine(d.Trim().Trim('"'), exe);
                // les faux python.exe du Microsoft Store font 0 octet
                if (d.Trim().Length > 0 && File.Exists(f) && new FileInfo(f).Length > 0) return f;
            }
            catch (Exception) { }
        }
        return null;
    }

    static string FindPython()
    {
        Version bestV = new Version(3, 9, 99);
        string best = null;
        foreach (RegistryKey hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
            using (RegistryKey core = hive.OpenSubKey(@"Software\Python\PythonCore"))
            {
                if (core == null) continue;
                foreach (string name in core.GetSubKeyNames())
                {
                    Version v;
                    if (!Version.TryParse(name.Split('-')[0], out v) || v <= bestV) continue;
                    using (RegistryKey ip = core.OpenSubKey(name + @"\InstallPath"))
                    {
                        string dir = ip == null ? null : ip.GetValue(null) as string;
                        if (dir == null) continue;
                        string f = Path.Combine(dir, "pythonw.exe");
                        if (File.Exists(f)) { best = f; bestV = v; }
                    }
                }
            }
        // le Python du PATH est prioritaire : c'est là que l'utilisateur installe ses modules (Pillow)
        return InPath("pythonw.exe") ?? best;
    }

    readonly object logLock = new object();

    void CrashLog(string msg)
    {
        try
        {
            lock (logLock)
            {
                string f = Path.Combine(root, "deck-crash.log");
                if (File.Exists(f) && new FileInfo(f).Length > 200000) File.Delete(f);
                File.AppendAllText(f, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + msg + Environment.NewLine, new UTF8Encoding(false));
            }
        }
        catch (Exception) { }
    }

    // « job » Windows : si l'appli disparaît, même brutalement, le serveur s'arrête aussi.
    // SILENT_BREAKAWAY : les applis ouvertes depuis la tablette, elles, restent ouvertes.
    static IntPtr CreateKillJob()
    {
        IntPtr j = CreateJobObject(IntPtr.Zero, null);
        EXT_LIMIT info = new EXT_LIMIT();
        info.Basic.LimitFlags = 0x2000 | 0x1000;
        SetInformationJobObject(j, 9, ref info, Marshal.SizeOf(typeof(EXT_LIMIT)));
        return j;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BASIC_LIMIT
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct EXT_LIMIT
    {
        public BASIC_LIMIT Basic;
        public ulong R, W, O, Rb, Wb, Ob;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXT_LIMIT info, int len);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
}

// menu sombre, dans le style de l'interface du deck
class DarkRenderer : ToolStripProfessionalRenderer
{
    public static readonly Color Back = Color.FromArgb(24, 27, 38);

    class Colors : ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground { get { return Back; } }
        public override Color ImageMarginGradientBegin { get { return Back; } }
        public override Color ImageMarginGradientMiddle { get { return Back; } }
        public override Color ImageMarginGradientEnd { get { return Back; } }
        public override Color MenuBorder { get { return Color.FromArgb(58, 63, 84); } }
        public override Color MenuItemBorder { get { return Color.FromArgb(139, 123, 255); } }
        public override Color MenuItemSelected { get { return Color.FromArgb(52, 48, 92); } }
        public override Color SeparatorDark { get { return Color.FromArgb(58, 63, 84); } }
        public override Color SeparatorLight { get { return Back; } }
    }

    public DarkRenderer() : base(new Colors()) { RoundedEdges = false; }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        // l'état est grisé mais doit rester lisible sur fond sombre
        e.TextColor = e.Item.Enabled ? Color.White : Color.FromArgb(160, 168, 190);
        if (e.Item.Enabled) { base.OnRenderItemText(e); return; }
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, e.TextRectangle, e.TextColor, e.TextFormat);
    }

    protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
    {
        Rectangle r = e.ImageRectangle;
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (Pen p = new Pen(Color.FromArgb(139, 123, 255), 2f))
            e.Graphics.DrawLines(p, new[] { new Point(r.Left + 3, r.Top + r.Height / 2), new Point(r.Left + r.Width / 2 - 1, r.Bottom - 4), new Point(r.Right - 3, r.Top + 4) });
    }
}
