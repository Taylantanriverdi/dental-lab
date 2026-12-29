// DIGICAD Yeni İş Uyarısı — Windows arka plan programı.
// Hekim iş gönderince ekranın sağ altında, kapatılana kadar duran bir pencere açar.
// Tarayıcının ya da Gelen İş Paneli'nin açık olması gerekmez. Veriyi yalnız OKUR, hiçbir kaydı değiştirmez.
// DIGICAD-Yeni-Is-Uyarisi-Kur.bat bu dosyayı bilgisayarda derleyip kurar (C# 5, .NET Framework 4).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("DIGICAD Yeni İş Uyarısı")]
[assembly: AssemblyProduct("DIGICAD Yeni İş Uyarısı")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace Digicad
{
    static class Cfg
    {
        public const string ApiKey = "AIzaSyBKf0ze58oEbOcSVfPPdqX1ElTaxm7JN8E";
        public const string Email = "personel.digicad@hesap.digicad.app";
        public const string Panel = "https://taylantanriverdi.github.io/dental-lab/GelenIslerPaneli.html";
#if TEST
        public static readonly string Auth = Environment.GetEnvironmentVariable("T_URL") + "/auth", Token = Environment.GetEnvironmentVariable("T_URL") + "/token", Db = Environment.GetEnvironmentVariable("T_URL");
#else
        public const string Auth = "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword", Token = "https://securetoken.googleapis.com/v1/token", Db = "https://primer-dental-default-rtdb.europe-west1.firebasedatabase.app";
#endif
        public static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DIGICAD", "YeniIsUyarisi");
        public static readonly CultureInfo Tr = new CultureInfo("tr-TR");
    }

    class Job { public string Id, Patient, Doctor, Type, Teeth, Color, Due, Files, Note, At; public bool Remake; }

    // Oturum anahtarı Windows hesabına kilitli saklanır; şifrenin kendisi saklanmaz.
    static class Store
    {
        static readonly object L = new object();
        static string SessionFile { get { return Path.Combine(Cfg.Dir, "oturum.dat"); } }
        static string ClosedFile { get { return Path.Combine(Cfg.Dir, "kapatilan.txt"); } }
        static HashSet<string> closed;
        public static string LoadSession()
        {
            try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(SessionFile), null, DataProtectionScope.CurrentUser)); } catch { return null; }
        }
        public static void SaveSession(string t)
        {
            try
            {
                if (t == null) { File.Delete(SessionFile); return; }
                Directory.CreateDirectory(Cfg.Dir); File.WriteAllBytes(SessionFile, ProtectedData.Protect(Encoding.UTF8.GetBytes(t), null, DataProtectionScope.CurrentUser));
            }
            catch { }
        }
        // İlk kurulumda null: eldeki işler "yeni" sayılmasın
        public static bool FirstRun { get { lock (L) { Load(); return closed == null; } } }
        static void Load() { if (closed == null && File.Exists(ClosedFile)) { try { closed = new HashSet<string>(File.ReadAllLines(ClosedFile)); } catch { } } }
        public static bool IsClosed(string id) { lock (L) { Load(); return closed != null && closed.Contains(id); } }
        public static void Close(IEnumerable<string> ids)
        {
            lock (L)
            {
                Load(); if (closed == null) closed = new HashSet<string>();
                foreach (var i in ids) closed.Add(i);
                if (closed.Count > 4000) closed = new HashSet<string>(closed.OrderByDescending(x => x, StringComparer.Ordinal).Take(2000));
                try { Directory.CreateDirectory(Cfg.Dir); File.WriteAllLines(ClosedFile, closed.ToArray()); } catch { }
            }
        }
    }

    class AuthError : Exception { public AuthError(string m) : base(m) { } }

    static class Api
    {
        static JavaScriptSerializer Js() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }; }
        public static object Parse(string s) { return Js().DeserializeObject(s); }
        static Dictionary<string, object> Post(string url, string type, string body)
        {
            var r = (HttpWebRequest)WebRequest.Create(url + "?key=" + Cfg.ApiKey);
            r.Method = "POST"; r.ContentType = type; r.Timeout = 25000; r.Referer = Cfg.Panel;
            var b = Encoding.UTF8.GetBytes(body);
            try
            {
                using (var s = r.GetRequestStream()) s.Write(b, 0, b.Length);
                using (var p = r.GetResponse()) using (var rd = new StreamReader(p.GetResponseStream(), Encoding.UTF8)) return (Dictionary<string, object>)Parse(rd.ReadToEnd());
            }
            catch (WebException e)
            {
                var h = e.Response as HttpWebResponse; if (h == null) throw;
                string t; using (var rd = new StreamReader(h.GetResponseStream(), Encoding.UTF8)) t = rd.ReadToEnd();
                if ((int)h.StatusCode == 400) throw new AuthError(t);
                throw;
            }
        }
        // Panelle aynı deneme sırası: yazıldığı gibi, boşluksuz, ilk harfi küçük
        public static string Login(string pw)
        {
            var c = new List<string> { pw }; var t = pw.Trim(); if (t.Length > 0) { c.Add(t); c.Add(t.Substring(0, 1).ToLower(Cfg.Tr) + t.Substring(1)); }
            AuthError last = null;
            foreach (var x in c.Distinct())
            {
                try { return (string)Post(Cfg.Auth, "application/json", Js().Serialize(new { email = Cfg.Email, password = x + "#DgC", returnSecureToken = true }))["refreshToken"]; }
                catch (AuthError e) { last = e; if (e.Message.IndexOf("INVALID", StringComparison.Ordinal) < 0) throw; }
            }
            throw last;
        }
        public static string IdToken(string refresh) { return (string)Post(Cfg.Token, "application/x-www-form-urlencoded", "grant_type=refresh_token&refresh_token=" + Uri.EscapeDataString(refresh))["id_token"]; }
    }

    // Veritabanını canlı dinler (yalnız son 5 günün talepleri; sonra sadece değişiklikler gelir)
    class Watcher
    {
        public Action<Job> OnJob; public Action<string> OnState; public Action NeedLogin;
        readonly AutoResetEvent wake = new AutoResetEvent(false);
        readonly Dictionary<string, Dictionary<string, object>> known = new Dictionary<string, Dictionary<string, object>>();
        readonly HashSet<string> shown = new HashSet<string>();
        volatile string session; bool loaded;
        public void Start() { session = Store.LoadSession(); var t = new Thread(Loop) { IsBackground = true }; t.Start(); }
        public void SetSession(string s) { session = s; Store.SaveSession(s); wake.Set(); }
        void Loop()
        {
            int fail = 0;
            while (true)
            {
                if (session == null) { OnState("Personel şifresi bekleniyor"); NeedLogin(); wake.WaitOne(); fail = 0; continue; }
                var s = session;
                try { var t = Api.IdToken(s); if (Listen(t)) fail = 0; else fail++; }
                catch (AuthError e)
                {
                    // Şifre değişmiş ya da oturum kapatılmış: yeniden sor. Diğer 400'lerde beklenip yeniden denenir.
                    if (System.Text.RegularExpressions.Regex.IsMatch(e.Message, "TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|MISSING_REFRESH_TOKEN")) { if (session == s) { session = null; Store.SaveSession(null); } continue; }
                    fail++; OnState("Bağlantı kurulamadı, yeniden denenecek");
                }
                catch (Exception) { fail++; OnState("İnternet bağlantısı yok, yeniden denenecek"); }
                if (fail > 0) wake.WaitOne(Math.Min(60, 5 * fail) * 1000);
            }
        }
        bool Listen(string token)
        {
            var from = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - 5L * 86400000;
            var r = (HttpWebRequest)WebRequest.Create(Cfg.Db + "/db/digicad/doctorSubmissions.json?orderBy=%22%24key%22&startAt=%22" + from + "%22&auth=" + Uri.EscapeDataString(token));
            r.Accept = "text/event-stream"; r.Timeout = 30000; r.ReadWriteTimeout = 80000;   // sunucu 30 sn'de bir "keep-alive" yollar
            bool ok = false; var t0 = Stopwatch.StartNew();
            try
            {
                using (var p = (HttpWebResponse)r.GetResponse())
                using (var rd = new StreamReader(p.GetResponseStream(), Encoding.UTF8))
                {
                    string line, ev = "";
                    while ((line = rd.ReadLine()) != null)
                    {
                        if (line.StartsWith("event:")) ev = line.Substring(6).Trim();
                        else if (line.StartsWith("data:"))
                        {
                            if (ev == "put" || ev == "patch") { Apply(ev, line.Substring(5).Trim()); ok = true; OnState("Bağlı, yeni iş bekleniyor"); }
                            else if (ev == "cancel") { OnState("Personel hesabının okuma yetkisi yok"); return false; }
                            else if (ev == "auth_revoked") return true;
                        }
                        if (t0.Elapsed.TotalMinutes > 55) return true;   // oturum anahtarı 60 dk geçerli
                    }
                }
            }
            catch (WebException e)
            {
                var h = e.Response as HttpWebResponse; if (h != null && (int)h.StatusCode == 401) { OnState("Personel hesabının okuma yetkisi yok"); return false; }
                if (!ok) throw;
            }
            catch (IOException) { if (!ok) throw; }
            finally { try { r.Abort(); } catch { } }
            return ok;
        }
        void Apply(string ev, string json)
        {
            var m = Api.Parse(json) as Dictionary<string, object>; if (m == null) return;
            var path = ((m.ContainsKey("path") ? m["path"] : "/") as string ?? "/").Trim('/').Split('/'); var data = m.ContainsKey("data") ? m["data"] : null;
            var hit = new List<string>();
            if (path[0] == "")
            {
                var all = data as Dictionary<string, object>;
                if (ev == "put") known.Clear();
                if (all != null) foreach (var k in all) { var d = k.Value as Dictionary<string, object>; if (d != null) { known[k.Key] = d; hit.Add(k.Key); } else known.Remove(k.Key); }
                if (!loaded && Store.FirstRun) Store.Close(hit);   // ilk kurulum: eldekiler için uyarı açma
            }
            else if (path.Length == 1)
            {
                var d = data as Dictionary<string, object>; Dictionary<string, object> old;
                if (d == null) { known.Remove(path[0]); return; }
                if (ev == "patch" && known.TryGetValue(path[0], out old)) foreach (var k in d) old[k.Key] = k.Value; else known[path[0]] = d;
                hit.Add(path[0]);
            }
            else return;
            bool live = loaded && path[0] != ""; loaded = true;
            foreach (var id in hit.OrderBy(x => x, StringComparer.Ordinal))
            {
                if (shown.Contains(id) || Store.IsClosed(id)) continue;
                var d = known[id]; var st = Str(d, "status");
                // Canlı gelen iş hemen işe alınmış olsa da gösterilir; sonradan bağlanınca yalnız bekleyenler
                if (!(st == "" || st == "Yeni" || (live && st == "Aktarıldı" && Recent(d)))) continue;
                if (d.ContainsKey("cancelRequested") && true.Equals(d["cancelRequested"])) continue;
                if (Str(d, "drId") == "" && Str(d, "patient") == "") continue;
                shown.Add(id); OnJob(ToJob(id, d));
            }
        }
        static bool Recent(Dictionary<string, object> d) { DateTime t; return DateTime.TryParse(Str(d, "createdAt"), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out t) && Math.Abs((DateTime.UtcNow - t.ToUniversalTime()).TotalMinutes) < 30; }
        static string Str(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture).Trim() : ""; }
        static object[] Arr(Dictionary<string, object> d, string k)
        {
            object v; if (!d.TryGetValue(k, out v) || v == null) return new object[0];
            var a = v as object[]; if (a != null) return a.Where(x => x != null).ToArray();
            var o = v as Dictionary<string, object>; return o != null ? o.Values.Where(x => x != null).ToArray() : new object[0];
        }
        public static Job ToJob(string id, Dictionary<string, object> d)
        {
            var teeth = Arr(d, "teeth").Select(x => Convert.ToString(x, CultureInfo.InvariantCulture)).OrderBy(x => x, StringComparer.Ordinal).ToArray();
            var ty = Arr(d, "jobTypes").OfType<Dictionary<string, object>>().Select(x => Str(x, "type") + (Str(x, "qty") != "" && Str(x, "qty") != "1" ? " × " + Str(x, "qty") : "")).Where(x => x != "").ToArray();
            var type = ty.Length > 0 ? string.Join(", ", ty) : Str(d, "jobType"); if (ty.Length == 0 && type != "" && teeth.Length > 1) type += " × " + teeth.Length;
            var due = Str(d, "dateout"); if (due.Length >= 10) due = due.Substring(8, 2) + "." + due.Substring(5, 2) + "." + due.Substring(0, 4);
            DateTime t; var at = DateTime.TryParse(Str(d, "createdAt"), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out t) ? t.ToLocalTime() : DateTime.Now; int n = Arr(d, "files").Length;
            return new Job { Id = id, Patient = Or(Str(d, "patient"), "İsimsiz hasta"), Doctor = Or(Str(d, "doctorName"), "Hekim").ToUpper(Cfg.Tr), Type = Or(type, "Yazılmamış"), Teeth = string.Join(", ", teeth), Color = Str(d, "color"), Due = due, Files = n > 0 ? n + " dosya" : "Dosya yok", Note = Str(d, "notes"), At = at.Date == DateTime.Today ? at.ToString("HH:mm") : at.ToString("dd.MM HH:mm"), Remake = Str(d, "remakeOf") != "" };
        }
        static string Or(string a, string b) { return a == "" ? b : a; }
    }

    static class Ui
    {
        public static readonly Color Ink = Color.FromArgb(0x17, 0x2A, 0x2E), Pri = Color.FromArgb(0x0E, 0x6B, 0x6B), Gum = Color.FromArgb(0xC4, 0x50, 0x6A), Mut = Color.FromArgb(0x54, 0x66, 0x6A), Line = Color.FromArgb(0xD5, 0xDE, 0xDB);
        public static float K = 1f;
        public static int S(int v) { return (int)Math.Round(v * K); }
        public static Font F(float px, bool b) { return new Font("Segoe UI", px * K, b ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel); }
        public static Button Btn(string t, bool pri)
        {
            var b = new Button { Text = t, FlatStyle = FlatStyle.Flat, Font = F(14, true), BackColor = pri ? Pri : Color.White, ForeColor = pri ? Color.White : Ink, Cursor = Cursors.Hand, UseVisualStyleBackColor = false, TabStop = false };
            b.FlatAppearance.BorderColor = pri ? Pri : Line; return b;
        }
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
        // Odağı çalmadan en üste
        public static void Top(Form f) { try { SetWindowPos(f.Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); } catch { } }
    }

    // Tek işin penceresi. Yazı yazarken odağı çalmaz, kapatılana kadar durur.
    class Card : Form
    {
        public readonly Job J; readonly Panel head; readonly Label title; readonly Label all; public event Action CloseAll;
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams { get { var c = base.CreateParams; c.ExStyle |= 0x8 | 0x80; c.ClassStyle |= 0x20000; return c; } }
        public Card(Job j, Action<Card, bool> done)
        {
            J = j; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; BackColor = Color.White; Text = "DIGICAD yeni iş"; AutoScaleMode = AutoScaleMode.None;
            int w = Ui.S(400), p = Ui.S(18), y = Ui.S(46);
            head = new Panel { Bounds = new Rectangle(0, 0, w, Ui.S(40)), BackColor = Ui.Gum }; Controls.Add(head);
            title = new Label { Text = (j.Remake ? "Yeniden yapım" : "Yeni iş geldi") + "   " + j.At, Font = Ui.F(15, true), ForeColor = Color.White, Bounds = new Rectangle(p, 0, Ui.S(210), Ui.S(40)), TextAlign = ContentAlignment.MiddleLeft }; head.Controls.Add(title);
            all = new Label { Font = Ui.F(13, true), ForeColor = Color.White, Bounds = new Rectangle(Ui.S(206), 0, Ui.S(150), Ui.S(40)), TextAlign = ContentAlignment.MiddleRight, Visible = false, Cursor = Cursors.Hand }; all.Click += delegate { if (CloseAll != null) CloseAll(); }; head.Controls.Add(all);
            var x = new Label { Text = "✕", Font = Ui.F(17, false), ForeColor = Color.White, Bounds = new Rectangle(w - Ui.S(42), 0, Ui.S(42), Ui.S(40)), TextAlign = ContentAlignment.MiddleCenter, Cursor = Cursors.Hand }; x.Click += delegate { done(this, false); }; head.Controls.Add(x);
            y = Put(j.Patient, Ui.F(22, true), Ui.Ink, p, y, w - 2 * p, 2); y = Put(j.Doctor, Ui.F(15, false), Ui.Mut, p, y, w - 2 * p, 1) + Ui.S(6);
            foreach (var r in new[] { new[] { "İş", j.Type }, new[] { "Dişler", j.Teeth }, new[] { "Renk", j.Color }, new[] { "Teslim", j.Due }, new[] { "Dosya", j.Files }, new[] { "Not", j.Note } })
            {
                if (string.IsNullOrEmpty(r[1])) continue;
                Put(r[0], Ui.F(15, false), Ui.Mut, p, y, Ui.S(62), 1); y = Put(r[1], Ui.F(15, r[0] != "Not"), Ui.Ink, p + Ui.S(64), y, w - 2 * p - Ui.S(64), 3) + Ui.S(1);
            }
            y += Ui.S(10); int bw = (w - 2 * p - Ui.S(10)) / 2;
            var no = Ui.Btn("Kapat", false); no.Bounds = new Rectangle(p, y, bw, Ui.S(40)); no.Click += delegate { done(this, false); }; Controls.Add(no);
            var go = Ui.Btn("İşi aç", true); go.Bounds = new Rectangle(p + bw + Ui.S(10), y, bw, Ui.S(40)); go.Click += delegate { done(this, true); }; Controls.Add(go);
            ClientSize = new Size(w, y + Ui.S(40) + p);
        }
        int Put(string t, Font f, Color c, int x, int y, int w, int lines)
        {
            var fl = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.TextBoxControl;
            int one = TextRenderer.MeasureText("Ağ", f).Height, h = Math.Min(TextRenderer.MeasureText(t, f, new Size(w - 6, 9999), fl).Height, one * lines) + 2;
            Controls.Add(new Label { Text = t, Font = f, ForeColor = c, Bounds = new Rectangle(x, y, w, h), UseMnemonic = false, AutoEllipsis = true }); return y + h;
        }
        public void Pulse(bool on) { head.BackColor = on ? Ui.Gum : Ui.Ink; }
        public void Count(int n) { all.Visible = n > 1; all.Text = "Hepsini kapat (" + n + ")"; }
        protected override void OnPaint(PaintEventArgs e) { base.OnPaint(e); using (var p = new Pen(Ui.Line)) e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1); }
        protected override void OnFormClosing(FormClosingEventArgs e) { if (e.CloseReason == CloseReason.UserClosing && !Closable) e.Cancel = true; base.OnFormClosing(e); }
        public bool Closable;
    }

    class LoginForm : Form
    {
        public LoginForm(Action<string> done)
        {
            Text = "DIGICAD Yeni İş Uyarısı"; FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen; BackColor = Color.White; TopMost = true; AutoScaleMode = AutoScaleMode.None; ClientSize = new Size(Ui.S(400), Ui.S(236));
            int p = Ui.S(22), w = ClientSize.Width - 2 * p;
            Controls.Add(new Label { Text = "Personel şifresini yazın", Font = Ui.F(20, true), ForeColor = Ui.Ink, Bounds = new Rectangle(p, Ui.S(18), w, Ui.S(30)) });
            Controls.Add(new Label { Text = "Gelen İş Paneli'ne girdiğiniz şifre. Bir kez sorulur.", Font = Ui.F(14, false), ForeColor = Ui.Mut, Bounds = new Rectangle(p, Ui.S(50), w, Ui.S(24)) });
            var t = new TextBox { UseSystemPasswordChar = true, Font = Ui.F(18, false), Bounds = new Rectangle(p, Ui.S(84), w, Ui.S(34)) }; Controls.Add(t);
            var m = new Label { Font = Ui.F(13, false), ForeColor = Color.FromArgb(0xB8, 0x3A, 0x32), Bounds = new Rectangle(p, Ui.S(122), w, Ui.S(40)) }; Controls.Add(m);
            var b = Ui.Btn("Giriş yap", true); b.TabStop = true; b.Bounds = new Rectangle(p, Ui.S(172), w, Ui.S(42)); Controls.Add(b); AcceptButton = b;
            b.Click += delegate
            {
                var pw = t.Text; if (pw == "") return; b.Enabled = false; b.Text = "Giriş yapılıyor…"; m.Text = "";
                ThreadPool.QueueUserWorkItem(delegate
                {
                    string s = null, err = null;
                    try { s = Api.Login(pw); }
                    catch (AuthError e) { err = e.Message.Contains("TOO_MANY") ? "Çok fazla hatalı deneme. Birkaç dakika bekleyin." : "Şifre hatalı. Personel şifresi, 4 haneli program şifresi değildir."; }
                    catch (Exception) { err = "Sunucuya ulaşılamadı. İnternet bağlantısını kontrol edin."; }
                    try { BeginInvoke((Action)delegate { b.Enabled = true; b.Text = "Giriş yap"; if (s == null) { m.Text = err; t.SelectAll(); t.Focus(); } else { done(s); Close(); } }); } catch { }
                });
            };
            Shown += delegate { Activate(); t.Focus(); };
        }
    }

    class App : ApplicationContext
    {
        readonly Control ui = new Control(); readonly NotifyIcon tray; readonly Watcher w = new Watcher(); readonly List<Card> cards = new List<Card>(); LoginForm login; bool beat;
        public App()
        {
            var h = ui.Handle; var state = new ToolStripMenuItem("Bağlanıyor…") { Enabled = false };
            var menu = new ContextMenuStrip(); menu.Items.Add(state); menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Gelen İş Paneli'ni aç", null, delegate { OpenPanel(""); });
            menu.Items.Add("Deneme uyarısı göster", null, delegate { Demo(); });
            menu.Items.Add("Personel şifresini yeniden gir", null, delegate { AskLogin(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Bu bilgisayardan kaldır", null, delegate { Remove(); });
            menu.Items.Add("Kapat (uyarı gelmez)", null, delegate { Quit(); });
            Icon ic; try { ic = new Icon(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "personel.ico"), SystemInformation.SmallIconSize); } catch { ic = SystemIcons.Information; }
            tray = new NotifyIcon { Icon = ic, Text = "DIGICAD Yeni İş Uyarısı", ContextMenuStrip = menu, Visible = true }; tray.DoubleClick += delegate { OpenPanel(""); };
            w.OnJob = j => ui.BeginInvoke((Action)(() => Add(j))); w.OnState = s => ui.BeginInvoke((Action)(() => { state.Text = s; })); w.NeedLogin = () => ui.BeginInvoke((Action)AskLogin);
            var t = new System.Windows.Forms.Timer { Interval = 900 }; int n = 0;
            t.Tick += delegate { beat = !beat; n++; foreach (var c in cards.Where(q => q.Visible)) { c.Pulse(beat); if (n % 5 == 0) Ui.Top(c); } }; t.Start();
            Microsoft.Win32.SystemEvents.DisplaySettingsChanged += delegate { try { ui.BeginInvoke((Action)Arrange); } catch { } };
            w.Start();
            if (Environment.GetCommandLineArgs().Contains("--deneme")) Demo();
        }
        void Demo() { if (!cards.Any(c => c.J.Id == "deneme")) Add(new Job { Id = "deneme", Patient = "Deneme uyarısı", Doctor = "HEKİM ADI", Type = "Monolitik Zirkon × 3", Teeth = "11, 12, 13", Color = "A2", Due = DateTime.Today.AddDays(3).ToString("dd.MM.yyyy"), Files = "1 dosya", Note = "Yeni iş gelince böyle görünür. Kapatana kadar ekranda kalır.", At = DateTime.Now.ToString("HH:mm") }); }
        void Add(Job j)
        {
            if (cards.Any(x => x.J.Id == j.Id)) return;
            var c = new Card(j, Done); c.CloseAll += delegate { foreach (var x in cards.ToArray()) Finish(x); Arrange(); };
            cards.Insert(0, c); Arrange(); try { System.Media.SystemSounds.Exclamation.Play(); } catch { }
        }
        void Finish(Card c) { cards.Remove(c); if (c.J.Id != "deneme") Store.Close(new[] { c.J.Id }); c.Closable = true; c.Close(); c.Dispose(); }
        void Done(Card c, bool open) { var id = c.J.Id; Finish(c); Arrange(); if (open) OpenPanel(id == "deneme" ? "" : "#sub=" + id + "&u=1"); }
        // En yenisi en altta; ekrana sığmayanlar sırada bekler, biri kapanınca görünür
        void Arrange()
        {
            var a = Screen.PrimaryScreen.WorkingArea; int g = Ui.S(12), y = a.Bottom - g; bool full = false;
            for (int i = 0; i < cards.Count; i++)
            {
                var c = cards[i]; if (i > 0 && y - c.Height < a.Top + g) full = true;
                if (full) { if (c.Visible) c.Hide(); continue; }
                y -= c.Height; c.Location = new Point(a.Right - g - c.Width, Math.Max(a.Top, y)); y -= g; c.Count(i == 0 ? cards.Count : 0);
                if (!c.Visible) { c.Show(); Ui.Top(c); }
            }
        }
        void AskLogin() { if (login != null) { login.Activate(); return; } login = new LoginForm(s => w.SetSession(s)); login.FormClosed += delegate { login = null; }; login.Show(); }
        static void OpenPanel(string hash)
        {
            var url = Cfg.Panel + hash;
            var pf = new[] { Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetEnvironmentVariable("ProgramW6432"), Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("LOCALAPPDATA") }.Where(x => !string.IsNullOrEmpty(x)).ToArray();
            var exe = pf.Select(x => Path.Combine(x, "Google\\Chrome\\Application\\chrome.exe")).Concat(pf.Select(x => Path.Combine(x, "Microsoft\\Edge\\Application\\msedge.exe"))).FirstOrDefault(File.Exists);
            try { if (exe != null) Process.Start(exe, "--app=" + url + " --start-maximized"); else Process.Start(url); } catch { }
        }
        void Remove()
        {
            if (MessageBox.Show("Yeni iş uyarısı bu bilgisayardan kaldırılsın mı?", "DIGICAD", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            try { File.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "DIGICAD Yeni İş Uyarısı.lnk")); } catch { }
            Store.SaveSession(null); Quit();
        }
        void Quit() { tray.Visible = false; ExitThread(); }
    }

    static class Program
    {
        [STAThread]
        static void Main()
        {
            bool mine; using (var m = new Mutex(true, "DIGICAD-YeniIsUyarisi", out mine))
            {
                if (!mine) return;
                try { Ui.SetProcessDPIAware(); } catch { }
                try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; } catch { }   // TLS 1.2
                Thread.CurrentThread.CurrentCulture = Cfg.Tr;
                Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
                Application.ThreadException += delegate { };   // bir pencere hatası uyarıları durdurmasın
                try { using (var g = Graphics.FromHwnd(IntPtr.Zero)) Ui.K = Math.Max(1f, g.DpiX / 96f); } catch { }
                Application.Run(new App());
            }
        }
    }
}
