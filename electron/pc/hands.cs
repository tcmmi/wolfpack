// What Wolfpack sees and works this PC with: windows, their pictures and controls, the mouse and the
// keyboard. Windows compiles it when an agent first needs it, and it talks to Wolfpack over a pipe
// only the two of them know, one line of JSON each way. It decides nothing: what an agent may touch
// is decided in Wolfpack and handed over with each request (allow), and checked again here at the
// moment of the click, so a window that moves in between is never hit by mistake.
// Written for the C# 5 compiler every Windows 10 and 11 has.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public static class WolfpackPc
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

    // Something the request may not do, with the app it is about, so Wolfpack can ask the person.
    class Held : Exception
    {
        public readonly object Facts;
        public Held(string why, object facts) : base(why) { Facts = facts; }
    }

    public static void Run(StreamReader from, StreamWriter to)
    {
        // Real pixels everywhere, also on screens that are scaled.
        if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetThreadDpiAwarenessContext(new IntPtr(-4));
        string line;
        while ((line = from.ReadLine()) != null)
        {
            var reply = new Dictionary<string, object>();
            try
            {
                var q = Json.Deserialize<Dictionary<string, object>>(line);
                reply["id"] = q["id"];
                try { reply["ok"] = Do(q); }
                catch (Held e) { reply["held"] = e.Message; reply["facts"] = e.Facts; }
                catch (Exception e) { reply["error"] = (e is TargetInvocationException && e.InnerException != null ? e.InnerException : e).Message; }
            }
            catch (Exception e) { reply["error"] = e.Message; }
            to.WriteLine(Json.Serialize(reply));
            to.Flush();
        }
    }

    static object Do(Dictionary<string, object> q)
    {
        string what = Str(q, "do");
        if (what == "hello") return Hello();
        if (what == "apps") return Installed();
        if (what == "launch") { Launch(Str(q, "target"), Bool(q, "app")); return true; }
        if (what == "opener") return Opener(Str(q, "target"));
        if (Locked()) throw new Held("locked", null);
        Names(Allow, q, "allow");
        Names(Deny, q, "deny");
        Names(NoType, q, "notype");
        Own.Clear();
        foreach (object k in List(q, "own")) Own.Add(Convert.ToInt32(k));
        AnyApp = Bool(q, "any");
        switch (what)
        {
            case "windows": return Windows();
            case "window": return Describe(Handle(q));
            case "wake": return Wake(Handle(q));
            case "front": return Front(Handle(q));
            case "look": return Look(q);
            case "still": return Still(q);
            case "aside": return Aside();
            case "spot": { AutomationElement e = Element(q); return Spot(e, One(e.Current.Name, 80)); }
            case "press": return Quietly(q, Press);
            case "fill": return Quietly(q, Fill);
            case "read": return ReadAll(q);
            case "point": return Point(q);
            case "mouse": return Mouse(q);
            case "wheel": return Wheel(q);
            case "keys": return Keys(q);
            case "type": return Type(q);
            case "person": return Person();
        }
        throw new Exception("Unknown request " + what);
    }

    // ---- What a request holds

    static object Get(Dictionary<string, object> q, string k) { object v; return q.TryGetValue(k, out v) ? v : null; }
    static string Str(Dictionary<string, object> q, string k) { object v = Get(q, k); return v == null ? "" : v.ToString(); }
    static bool Bool(Dictionary<string, object> q, string k) { object v = Get(q, k); return v is bool && (bool)v; }
    static int Int(Dictionary<string, object> q, string k, int or) { object v = Get(q, k); return v == null ? or : (int)Math.Round(Convert.ToDouble(v)); }
    static IEnumerable List(Dictionary<string, object> q, string k) { return Get(q, k) as IEnumerable ?? new object[0]; }
    static IntPtr Handle(Dictionary<string, object> q)
    {
        IntPtr h = new IntPtr(Convert.ToInt64(Get(q, "window") ?? 0));
        if (h == IntPtr.Zero || !IsWindow(h)) throw new Held("gone", null);
        return h;
    }
    static Dictionary<string, object> Map(params object[] kv)
    {
        var m = new Dictionary<string, object>();
        for (int i = 0; i < kv.Length; i += 2) if (kv[i + 1] != null) m[(string)kv[i]] = kv[i + 1];
        return m;
    }

    // ---- Who a window belongs to

    // allow: apps the person said yes to, or any. deny: apps no agent touches. notype: apps where a
    // line of text is a command, so nothing is typed there.
    static readonly HashSet<string> Allow = new HashSet<string>(), Deny = new HashSet<string>(), NoType = new HashSet<string>();
    static readonly HashSet<int> Own = new HashSet<int>();
    static bool AnyApp;
    static void Names(HashSet<string> set, Dictionary<string, object> q, string k) { set.Clear(); foreach (object v in List(q, k)) set.Add(v.ToString().ToLowerInvariant()); }
    static bool In(HashSet<string> set, string exe)
    {
        if (set.Contains(exe)) return true;
        foreach (string s in set) if (s.EndsWith("*") && exe.StartsWith(s.TrimEnd('*'))) return true;
        return false;
    }

    // The person names apps the way they know them, so both the file and the name count.
    static bool Denied(App a) { return In(Deny, a.Exe) || Deny.Contains("=" + a.Name.ToLowerInvariant()); }

    class App { public int Pid; public string Exe = "", Name = "", Path = ""; public bool Admin; }
    static readonly Dictionary<string, string> Described = new Dictionary<string, string>();

    static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
    static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }

    // A Store app is drawn inside a frame that belongs to Windows; the app itself is what is in it.
    static int PidOf(IntPtr h)
    {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (Class(h) != "ApplicationFrameWindow") return (int)pid;
        uint inner = 0;
        EnumChildWindows(h, delegate(IntPtr c, IntPtr p)
        {
            uint other;
            GetWindowThreadProcessId(c, out other);
            if (other != pid && other != 0) { inner = other; return false; }
            return true;
        }, IntPtr.Zero);
        return (int)(inner != 0 ? inner : pid);
    }

    static App AppOf(IntPtr h)
    {
        var a = new App { Pid = PidOf(h) };
        IntPtr p = OpenProcess(0x1000, false, a.Pid);
        if (p != IntPtr.Zero)
        {
            try
            {
                var s = new StringBuilder(1024);
                int n = s.Capacity;
                if (QueryFullProcessImageName(p, 0, s, ref n)) a.Path = s.ToString();
                a.Admin = !IAmAdmin && Elevated(p);
            }
            finally { CloseHandle(p); }
        }
        a.Exe = Path.GetFileName(a.Path).ToLowerInvariant();
        string cls = Class(h);
        // The taskbar, the desktop and File Explorer are one program and three different things.
        if (a.Exe == "explorer.exe" && cls != "CabinetWClass" && cls != "ExploreWClass") { a.Exe = cls == "#32770" ? "explorer.exe:run" : "explorer.exe:shell"; a.Name = cls == "#32770" ? Title(h) : "Taskbar and desktop"; }
        else if (a.Exe == "applicationframehost.exe") { a.Exe = "store:" + Title(h).ToLowerInvariant(); a.Name = Title(h); }
        else a.Name = Named(a.Path);
        if (a.Name == "") a.Name = Title(h);
        return a;
    }

    static string Named(string path)
    {
        if (path == "") return "";
        string name;
        if (Described.TryGetValue(path, out name)) return name;
        try { name = (FileVersionInfo.GetVersionInfo(path).FileDescription ?? "").Trim(); } catch { name = ""; }
        if (name == "") name = Path.GetFileNameWithoutExtension(path);
        return Described[path] = name;
    }

    static bool? admin;
    static bool IAmAdmin { get { if (admin == null) admin = Elevated(Process.GetCurrentProcess().Handle); return admin.Value; } }
    // Windows does not let a program without administrator rights work one that has them, or even look
    // at its token, which is how it shows.
    static bool Elevated(IntPtr process)
    {
        IntPtr token;
        if (!OpenProcessToken(process, 8, out token)) return true;
        try { int on, n; return GetTokenInformation(token, 20, out on, 4, out n) && on != 0; }
        finally { CloseHandle(token); }
    }

    static Dictionary<string, object> Facts(IntPtr h)
    {
        App a = AppOf(h);
        return Map("window", h.ToInt64(), "title", Title(h), "exe", a.Exe, "app", a.Name, "path", a.Path, "pid", a.Pid, "admin", a.Admin, "own", Own.Contains(a.Pid));
    }

    // Every action names the apps it may touch. What is not among them is left alone and handed back.
    static App Check(IntPtr h)
    {
        IntPtr top = GetAncestor(h, 2);
        if (top != IntPtr.Zero) h = top;
        App a = AppOf(h);
        if (Own.Contains(a.Pid)) throw new Held("own", Facts(h));
        if (Denied(a)) throw new Held("never", Facts(h));
        if (a.Admin) throw new Held("admin", Facts(h));
        if (!AnyApp && !Allow.Contains(a.Exe)) throw new Held("app", Facts(h));
        return a;
    }

    // ---- The desktop

    static object Hello()
    {
        var screens = new List<object>();
        foreach (var s in System.Windows.Forms.Screen.AllScreens) screens.Add(Map("x", s.Bounds.X, "y", s.Bounds.Y, "w", s.Bounds.Width, "h", s.Bounds.Height, "main", s.Primary));
        return Map("version", 1, "admin", IAmAdmin, "screens", screens, "pid", Process.GetCurrentProcess().Id);
    }

    // While the PC is locked, or Windows asks for administrator rights, the desktop belongs to Windows.
    static bool Locked()
    {
        IntPtr d = OpenInputDesktop(0, false, 1);
        if (d == IntPtr.Zero) return true;
        try
        {
            var name = new StringBuilder(64);
            int n;
            return GetUserObjectInformation(d, 2, name, 64, out n) && !name.ToString().Equals("Default", StringComparison.OrdinalIgnoreCase);
        }
        finally { CloseDesktop(d); }
    }

    static bool Cloaked(IntPtr h) { int on; return DwmGetWindowAttribute(h, 14, out on, 4) == 0 && on != 0; }
    static bool Shown(IntPtr h) { return IsWindowVisible(h) && !Cloaked(h); }
    // The window as it is seen, without the invisible edge Windows keeps around it for resizing.
    static RECT Frame(IntPtr h)
    {
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0 || r.W <= 0) GetWindowRect(h, out r);
        return r;
    }
    static List<IntPtr> TopLevel()
    {
        var all = new List<IntPtr>();
        EnumWindows(delegate(IntPtr h, IntPtr p) { all.Add(h); return true; }, IntPtr.Zero);
        return all;
    }

    static Dictionary<string, object> Describe(IntPtr h)
    {
        var m = Facts(h);
        RECT r = Frame(h);
        m["x"] = r.L; m["y"] = r.T; m["w"] = r.W; m["h"] = r.H;
        m["small"] = IsIconic(h);
        m["front"] = GetAncestor(GetForegroundWindow(), 2) == h;
        return m;
    }

    // The windows a person would find in the taskbar, the one in front first.
    static object Windows()
    {
        var list = new List<object>();
        foreach (IntPtr h in TopLevel())
        {
            if (!Shown(h) || Title(h) == "") continue;
            long ex = GetWindowLongPtr(h, -20).ToInt64();
            bool taskbar = (ex & 0x40000) != 0;
            if ((ex & 0x80) != 0 && !taskbar) continue;
            IntPtr owner = GetWindow(h, 4);
            if (owner != IntPtr.Zero && !taskbar && Shown(owner)) continue;
            string cls = Class(h);
            if (cls == "Progman" || cls == "WorkerW" || cls == "Windows.UI.Core.CoreWindow" || cls.StartsWith("Shell_")) continue;
            list.Add(Describe(h));
        }
        return list;
    }

    // Out of the taskbar without taking the keyboard from what the person is doing: a minimised window
    // comes back behind the others.
    static object Wake(IntPtr h)
    {
        if (IsIconic(h))
        {
            ShowWindow(h, 4);
            SetWindowPos(h, new IntPtr(1), 0, 0, 0, 0, 0x13);
            Thread.Sleep(250);
        }
        return Describe(h);
    }

    // Wolfpack leaves itself out of its pictures, so what an agent sees at a point may lie under it.
    static object Aside()
    {
        foreach (IntPtr h in TopLevel()) if (Shown(h) && !IsIconic(h) && Own.Contains(PidOf(h)) && (GetWindowLongPtr(h, -20).ToInt64() & 8) == 0) SetWindowPos(h, new IntPtr(1), 0, 0, 0, 0, 0x13);
        return true;
    }

    static object Front(IntPtr h)
    {
        Check(h);
        return Map("front", Raise(h));
    }
    static bool Raise(IntPtr h)
    {
        if (IsIconic(h)) ShowWindow(h, 9);
        for (int i = 0; i < 4 && !InFront(h); i++)
        {
            // Windows keeps programs in the background from taking the front. One that shares its
            // input with the window that has it now may.
            uint pid;
            uint there = GetWindowThreadProcessId(GetForegroundWindow(), out pid), here = GetCurrentThreadId();
            bool joined = i > 0 && there != here && AttachThreadInput(here, there, true);
            try
            {
                if (i == 3) SwitchToThisWindow(h, true);
                BringWindowToTop(h);
                SetForegroundWindow(h);
            }
            finally { if (joined) AttachThreadInput(here, there, false); }
            Thread.Sleep(80);
        }
        return InFront(h);
    }
    // A window counts as in front while one of its own dialogs or menus is.
    static bool InFront(IntPtr h)
    {
        IntPtr f = GetForegroundWindow();
        return f != IntPtr.Zero && (f == h || GetAncestor(f, 3) == GetAncestor(h, 3));
    }

    // ---- Pictures

    // A window with everything it has opened over itself, its dialogs, menus and lists, the lowest first.
    static List<IntPtr> Group(IntPtr h)
    {
        uint pid;
        uint thread = GetWindowThreadProcessId(h, out pid);
        IntPtr root = GetAncestor(h, 3);
        RECT near = Frame(h);
        near.L -= 400; near.T -= 400; near.R += 400; near.B += 400;
        var found = new List<IntPtr>();
        foreach (IntPtr w in TopLevel())
        {
            if (w == h) { found.Add(w); continue; }
            if (!Shown(w) || IsIconic(w)) continue;
            uint other;
            uint t = GetWindowThreadProcessId(w, out other);
            if (other != pid) continue;
            long style = GetWindowLongPtr(w, -16).ToInt64();
            string cls = Class(w);
            // A menu belongs to nobody but its thread, and the list of a dropdown is a child of the desktop.
            bool loose = t == thread && cls != "SysShadow" && (cls == "ComboLBox" || ((style & 0x80000000L) != 0 && (style & 0xC00000L) != 0xC00000L));
            if (GetAncestor(w, 3) != root && !loose) continue;
            RECT r = Frame(w);
            if (r.W > 2 && r.H > 2 && r.L < near.R && r.R > near.L && r.T < near.B && r.B > near.T) found.Add(w);
        }
        found.Reverse();
        return found;
    }

    // Nothing of it can be seen: some programs stop drawing then.
    static bool Covered(List<IntPtr> group)
    {
        RECT r = Frame(group[0]);
        for (int y = 1; y < 8; y++) for (int x = 1; x < 8; x++)
        {
            IntPtr at = GetAncestor(WindowFromPoint(new POINT { X = r.L + r.W * x / 8, Y = r.T + r.H * y / 8 }), 2);
            if (group.Contains(at)) return false;
        }
        return true;
    }

    static RECT Around(List<IntPtr> group)
    {
        RECT all = Frame(group[0]);
        foreach (IntPtr w in group)
        {
            RECT r = Frame(w);
            all.L = Math.Min(all.L, r.L); all.T = Math.Min(all.T, r.T); all.R = Math.Max(all.R, r.R); all.B = Math.Max(all.B, r.B);
        }
        return all;
    }

    // A window draws itself, so it can be looked at while others lie on top of it.
    static Bitmap Draw(List<IntPtr> group, RECT area, out bool blank)
    {
        var all = new Bitmap(Math.Max(1, area.W), Math.Max(1, area.H), PixelFormat.Format32bppRgb);
        blank = false;
        using (Graphics g = Graphics.FromImage(all))
        {
            g.Clear(Color.FromArgb(24, 24, 24));
            foreach (IntPtr w in group)
            {
                RECT outer, r = Frame(w);
                GetWindowRect(w, out outer);
                if (r.W < 1 || r.H < 1 || outer.W < 1 || outer.H < 1) continue;
                bool ok = false;
                using (var one = new Bitmap(outer.W, outer.H, PixelFormat.Format32bppRgb))
                {
                    if (!IsHungAppWindow(w))
                    {
                        using (Graphics o = Graphics.FromImage(one))
                        {
                            IntPtr dc = o.GetHdc();
                            try { ok = PrintWindow(w, dc, 2); } finally { o.ReleaseHdc(dc); }
                        }
                    }
                    if (ok && !Black(one)) { g.DrawImage(one, new Rectangle(r.L - area.L, r.T - area.T, r.W, r.H), new Rectangle(r.L - outer.L, r.T - outer.T, r.W, r.H), GraphicsUnit.Pixel); continue; }
                }
                // Some programs draw only to the screen. What is seen there is theirs while nothing covers it.
                IntPtr over = WindowFromPoint(new POINT { X = (r.L + r.R) / 2, Y = (r.T + r.B) / 2 });
                if (GetAncestor(over, 2) == w) g.CopyFromScreen(r.L, r.T, r.L - area.L, r.T - area.T, new Size(r.W, r.H));
                else if (w == group[0] || group.Count == 1) blank = true;
            }
        }
        return all;
    }

    static bool Black(Bitmap b)
    {
        for (int y = 1; y < 24; y++) for (int x = 1; x < 24; x++) if ((b.GetPixel(b.Width * x / 24, b.Height * y / 24).ToArgb() & 0xFFFFFF) != 0) return false;
        return true;
    }

    // The whole of a screen, with the windows of apps no agent may look into painted over. Wolfpack
    // leaves itself out of it.
    static Bitmap Screen(RECT area)
    {
        var all = new Bitmap(area.W, area.H, PixelFormat.Format32bppRgb);
        using (Graphics g = Graphics.FromImage(all))
        {
            g.CopyFromScreen(area.L, area.T, 0, 0, new Size(area.W, area.H));
            if (Deny.Count == 0) return all;
            using (var above = new Region())
            using (var paint = new SolidBrush(Color.FromArgb(58, 58, 62)))
            {
                above.MakeEmpty();
                foreach (IntPtr w in TopLevel())
                {
                    if (!Shown(w) || IsIconic(w)) continue;
                    App a = AppOf(w);
                    if (Own.Contains(a.Pid)) continue;
                    RECT r = Frame(w);
                    var at = new Rectangle(r.L - area.L, r.T - area.T, r.W, r.H);
                    if (Denied(a)) using (var mine = new Region(at)) { mine.Exclude(above); g.FillRegion(paint, mine); }
                    above.Union(at);
                }
            }
        }
        return all;
    }

    static object Encode(Bitmap b, double scale)
    {
        int w = Math.Max(1, (int)Math.Round(b.Width * scale)), h = Math.Max(1, (int)Math.Round(b.Height * scale));
        using (var small = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (Graphics g = Graphics.FromImage(small))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(b, new Rectangle(0, 0, w, h), new Rectangle(0, 0, b.Width, b.Height), GraphicsUnit.Pixel);
            }
            using (var s = new MemoryStream())
            {
                small.Save(s, ImageFormat.Png);
                string type = "image/png";
                if (s.Length > 700000)
                {
                    s.SetLength(0);
                    using (var p = new EncoderParameters(1))
                    {
                        p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L);
                        foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") small.Save(s, c, p);
                    }
                    type = "image/jpeg";
                }
                return Map("data", Convert.ToBase64String(s.ToArray()), "type", type, "w", w, "h", h);
            }
        }
    }

    // Small enough for a model to read whole, never larger than it is.
    static double Fit(int w, int h, int edge, int area) { return Math.Min(1, Math.Min(edge / (double)Math.Max(w, h), Math.Sqrt(area / ((double)w * h)))); }

    static object Look(Dictionary<string, object> q)
    {
        int edge = Int(q, "edge", 1568), size = Int(q, "size", 1150000);
        if (Get(q, "screen") != null)
        {
            var screens = System.Windows.Forms.Screen.AllScreens;
            Rectangle s = screens[Math.Max(0, Math.Min(screens.Length - 1, Int(q, "screen", 1) - 1))].Bounds;
            var area = new RECT { L = s.Left, T = s.Top, R = s.Right, B = s.Bottom };
            Cut(q, ref area);
            using (Bitmap b = Screen(area))
            {
                double scale = Zoom(q, area, edge, size);
                return Map("picture", Encode(b, scale), "x", area.L, "y", area.T, "w", area.W, "h", area.H, "scale", scale, "screens", screens.Length);
            }
        }
        IntPtr h = Handle(q);
        Check(h);
        if (IsIconic(h)) Wake(h);
        Settle(h, Int(q, "settle", 0));
        var m = Describe(h);
        // A window that waits for its dialog can do nothing itself. Where the dialog came up somewhere
        // else on the screen, it is what there is to see.
        IntPtr asks = GetLastActivePopup(h);
        if (asks != h && asks != IntPtr.Zero && !IsWindowEnabled(h) && Shown(asks) && !Group(h).Contains(asks)) { m["dialog"] = Title(asks); h = asks; }
        List<IntPtr> group = Group(h);
        RECT all = Around(group), part = all;
        Cut(q, ref part);
        bool blank;
        if (Covered(group)) m["covered"] = true;
        if (Get(q, "picture") == null || Bool(q, "picture"))
        {
            using (Bitmap b = Draw(group, all, out blank))
            {
                double scale = Zoom(q, part, edge, size);
                if (part.L != all.L || part.T != all.T || part.W != all.W || part.H != all.H)
                {
                    using (Bitmap c = b.Clone(new Rectangle(part.L - all.L, part.T - all.T, part.W, part.H), b.PixelFormat)) m["picture"] = Encode(c, scale);
                }
                else m["picture"] = Encode(b, scale);
                m["at"] = Map("x", part.L, "y", part.T, "w", part.W, "h", part.H, "scale", scale);
                if (blank) m["blank"] = true;
            }
        }
        if (Bool(q, "controls")) m["controls"] = Controls(h, group, Int(q, "most", 160));
        return m;
    }

    // Part of a picture, looked at closer. A part gets all the pixels it has, and small ones are enlarged.
    static void Cut(Dictionary<string, object> q, ref RECT area)
    {
        var part = Get(q, "part") as Dictionary<string, object>;
        if (part == null) return;
        int l = Math.Max(area.L, Int(part, "x", area.L)), t = Math.Max(area.T, Int(part, "y", area.T));
        int r = Math.Min(area.R, l + Int(part, "w", area.W)), b = Math.Min(area.B, t + Int(part, "h", area.H));
        if (r - l < 8 || b - t < 8) throw new Exception("That part lies outside the picture.");
        area = new RECT { L = l, T = t, R = r, B = b };
    }
    static double Zoom(Dictionary<string, object> q, RECT area, int edge, int size)
    {
        double fit = Fit(area.W, area.H, edge, size);
        return Get(q, "part") != null && fit >= 1 ? Math.Min(2, Math.Min(edge / (double)Math.Max(area.W, area.H), Math.Sqrt(size / ((double)area.W * area.H)))) : fit;
    }

    // Waits until a window has stopped changing, so what comes next is seen the way it ends up.
    static object Still(Dictionary<string, object> q) { Settle(Handle(q), Int(q, "settle", 1500)); return true; }
    static void Settle(IntPtr h, int most)
    {
        if (most <= 0) return;
        var clock = Stopwatch.StartNew();
        byte[] last = null;
        int same = 0;
        while (clock.ElapsedMilliseconds < most)
        {
            byte[] now;
            try { now = Thumb(h); } catch { return; }
            if (last != null && last.Length == now.Length)
            {
                int moved = 0;
                for (int i = 0; i < now.Length; i++) if (Math.Abs(now[i] - last[i]) > 10) moved++;
                same = moved * 250 < now.Length ? same + 1 : 0;
                if (same >= 2) return;
            }
            last = now;
            Thread.Sleep(110);
        }
    }
    static byte[] Thumb(IntPtr h)
    {
        List<IntPtr> group = Group(h);
        bool blank;
        using (Bitmap b = Draw(group, Around(group), out blank))
        using (var s = new Bitmap(96, 64, PixelFormat.Format24bppRgb))
        {
            using (Graphics g = Graphics.FromImage(s)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.DrawImage(b, 0, 0, 96, 64); }
            BitmapData d = s.LockBits(new Rectangle(0, 0, 96, 64), ImageLockMode.ReadOnly, s.PixelFormat);
            try { var px = new byte[d.Stride * 64]; Marshal.Copy(d.Scan0, px, 0, px.Length); return px; } finally { s.UnlockBits(d); }
        }
    }

    // ---- Controls: what a window says is in it, the way a screen reader hears it

    static readonly Dictionary<string, int> Numbers = new Dictionary<string, int>();
    static readonly Dictionary<int, AutomationElement> Elements = new Dictionary<int, AutomationElement>();

    static readonly AutomationProperty[] Wanted = {
        AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty,
        AutomationElement.IsOffscreenProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.IsPasswordProperty, AutomationElement.RuntimeIdProperty,
        AutomationElement.HelpTextProperty, AutomationElement.AutomationIdProperty, AutomationElement.NativeWindowHandleProperty, AutomationElement.IsInvokePatternAvailableProperty,
        AutomationElement.IsTogglePatternAvailableProperty, AutomationElement.IsSelectionItemPatternAvailableProperty,
        AutomationElement.IsExpandCollapsePatternAvailableProperty, AutomationElement.IsValuePatternAvailableProperty,
        ValuePattern.ValueProperty, ValuePattern.IsReadOnlyProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty, ExpandCollapsePattern.ExpandCollapseStateProperty,
    };

    static CacheRequest Cache()
    {
        var c = new CacheRequest { TreeScope = TreeScope.Element, TreeFilter = Automation.ControlViewCondition, AutomationElementMode = AutomationElementMode.Full };
        foreach (AutomationProperty p in Wanted) c.Add(p);
        return c;
    }

    static T Prop<T>(AutomationElement e, AutomationProperty p, T or)
    {
        try { object v = e.GetCachedPropertyValue(p, true); return v is T ? (T)v : or; } catch { return or; }
    }

    static object Controls(IntPtr h, List<IntPtr> group, int most)
    {
        if (Numbers.Count > 6000) { Numbers.Clear(); Elements.Clear(); }
        var list = new List<object>();
        var clock = Stopwatch.StartNew();
        int seen = 0;
        Listed.Clear();
        // What lies on top is what is being worked with: a dialog before the window it belongs to.
        for (int i = group.Count - 1; i >= 0; i--)
        {
            try
            {
                using (Cache().Activate())
                {
                    AutomationElement root = AutomationElement.FromHandle(group[i]);
                    int before = list.Count;
                    Walk(root, "", "", list, clock, ref seen, most, 0);
                    if (group[i] != h && list.Count > before) { list.Insert(before, Map("over", One(Prop(root, AutomationElement.NameProperty, ""), 80))); if (i > 0) list.Add(Map("under", true)); }
                    Listed.Add(group[i].ToInt32());
                }
            }
            catch (ElementNotAvailableException) { }
        }
        return Map("list", list, "more", clock.ElapsedMilliseconds > 3000 || seen > 2500 || list.Count >= most, "ms", clock.ElapsedMilliseconds);
    }

    // Windows read already: a dialog is also found inside the window it belongs to.
    static readonly HashSet<int> Listed = new HashSet<int>();

    static void Walk(AutomationElement parent, string under, string of, List<object> list, Stopwatch clock, ref int seen, int most, int depth)
    {
        if (depth > 40) return;
        AutomationElementCollection kids;
        try { kids = parent.FindAll(TreeScope.Children, Condition.TrueCondition); } catch { return; }
        foreach (AutomationElement e in kids)
        {
            if (clock.ElapsedMilliseconds > 3000 || ++seen > 2500 || list.Count >= most) return;
            int own = Prop(e, AutomationElement.NativeWindowHandleProperty, 0);
            if (own != 0 && Listed.Contains(own)) continue;
            string name = One(Prop(e, AutomationElement.NameProperty, ""), 160);
            var box = Prop(e, AutomationElement.BoundingRectangleProperty, System.Windows.Rect.Empty);
            bool off = Prop(e, AutomationElement.IsOffscreenProperty, false) || box.IsEmpty || box.Width < 1 || box.Height < 1;
            string kind = Prop(e, AutomationElement.ControlTypeProperty, ControlType.Custom).ProgrammaticName.Replace("ControlType.", "");
            // The arrows of a scroll bar, the arrow of a dropdown and the menu behind a window's icon say nothing.
            if (kind == "ScrollBar" || (kind == "Button" && of == "ComboBox") || (kind == "MenuBar" && of == "TitleBar")) continue;
            string inside = under;
            if (!off)
            {
                bool press = Prop(e, AutomationElement.IsInvokePatternAvailableProperty, false), toggle = Prop(e, AutomationElement.IsTogglePatternAvailableProperty, false);
                bool select = Prop(e, AutomationElement.IsSelectionItemPatternAvailableProperty, false), expand = Prop(e, AutomationElement.IsExpandCollapsePatternAvailableProperty, false);
                bool value = Prop(e, AutomationElement.IsValuePatternAvailableProperty, false), secret = Prop(e, AutomationElement.IsPasswordProperty, false);
                bool write = value && !Prop(e, ValuePattern.IsReadOnlyProperty, true);
                bool usable = Usable(kind) || (name != "" && (press || toggle || (select && kind != "Text")) && kind != "Window" && kind != "Pane");
                if (usable && (name != "" || press || toggle || select || expand || write || kind == "Edit" || kind == "Document"))
                {
                    var m = Map("n", Number(e), "kind", Word(kind), "name", name);
                    if (name == "") { string help = One(Prop(e, AutomationElement.HelpTextProperty, ""), 80); m["name"] = help != "" ? help : ""; if (help == "") m["hint"] = One(Prop(e, AutomationElement.AutomationIdProperty, ""), 40); }
                    m["x"] = (int)(box.X + box.Width / 2); m["y"] = (int)(box.Y + box.Height / 2);
                    if (secret) m["secret"] = true;
                    else if (value) { string v = One(Prop(e, ValuePattern.ValueProperty, ""), 200); if (v != "" && v != name) m["value"] = v; }
                    if (write) m["write"] = true;
                    if (kind == "ComboBox" && !m.ContainsKey("value")) { string chosen = Chosen(e); if (chosen != "" && chosen != name) m["value"] = chosen; }
                    if (toggle) m["state"] = Prop(e, TogglePattern.ToggleStateProperty, ToggleState.Off) == ToggleState.On ? "on" : "off";
                    else if (select && Prop(e, SelectionItemPattern.IsSelectedProperty, false)) m["state"] = "selected";
                    else if (expand) { var s = Prop(e, ExpandCollapsePattern.ExpandCollapseStateProperty, ExpandCollapseState.LeafNode); if (s == ExpandCollapseState.Expanded) m["state"] = "open"; else if (s == ExpandCollapseState.Collapsed) m["state"] = "closed"; }
                    if (Prop(e, AutomationElement.HasKeyboardFocusProperty, false)) m["focus"] = true;
                    if (!Prop(e, AutomationElement.IsEnabledProperty, true)) m["off"] = true;
                    if (press || toggle || select || expand) m["press"] = true;
                    list.Add(m);
                    if (name != "") inside = name;
                }
                else if (kind == "Text" && name != "" && !under.Contains(name)) list.Add(Map("text", name));
            }
            // What is scrolled out of sight is not read: a list can hold thousands of such rows.
            else if (box.IsEmpty || Prop(e, AutomationElement.IsOffscreenProperty, false)) { if (kind == "ListItem" || kind == "DataItem" || kind == "TreeItem" || kind == "Text") continue; }
            if (kind != "Button" || name == "") Walk(e, inside, kind, list, clock, ref seen, most, depth + 1);
        }
    }

    static string Chosen(AutomationElement box)
    {
        try { var s = Can<SelectionPattern>(box, SelectionPattern.Pattern); if (s != null) foreach (AutomationElement e in s.Current.GetSelection()) return One(e.Current.Name, 100); } catch { }
        return "";
    }

    static bool Usable(string kind)
    {
        switch (kind)
        {
            case "Button": case "CheckBox": case "ComboBox": case "Edit": case "Hyperlink": case "ListItem": case "MenuItem": case "RadioButton":
            case "Slider": case "Spinner": case "SplitButton": case "TabItem": case "TreeItem": case "DataItem": case "HeaderItem": case "Document": return true;
        }
        return false;
    }
    static string Word(string kind)
    {
        switch (kind)
        {
            case "CheckBox": return "checkbox"; case "ComboBox": return "dropdown"; case "Edit": return "field"; case "Hyperlink": return "link"; case "ListItem": return "list item";
            case "MenuItem": return "menu item"; case "RadioButton": return "option"; case "SplitButton": return "button"; case "TabItem": return "tab"; case "TreeItem": return "tree item";
            case "DataItem": return "row"; case "HeaderItem": return "column"; case "Document": return "document"; case "Custom": case "Group": return "item";
        }
        return kind.ToLowerInvariant();
    }
    static string One(string s, int most)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var o = new StringBuilder();
        foreach (char c in s)
        {
            bool gap = char.IsWhiteSpace(c) || char.IsControl(c);
            if (gap && (o.Length == 0 || o[o.Length - 1] == ' ')) continue;
            // Icons from a symbol font are no words.
            if (c >= '\uE000' && c <= '\uF8FF') continue;
            o.Append(gap ? ' ' : c);
            if (o.Length > most) { o.Append('\u2026'); break; }
        }
        return o.ToString().Trim();
    }

    // The same control keeps its number for as long as it is there.
    static int Number(AutomationElement e)
    {
        string key;
        try { key = string.Join(".", Array.ConvertAll(e.GetRuntimeId(), delegate(int i) { return i.ToString(); })); } catch { key = Guid.NewGuid().ToString(); }
        int n;
        if (!Numbers.TryGetValue(key, out n)) Numbers[key] = n = Numbers.Count + 1;
        Elements[n] = e;
        return n;
    }

    static AutomationElement Element(Dictionary<string, object> q, bool only = false)
    {
        AutomationElement e;
        if (!Elements.TryGetValue(Int(q, "on", 0), out e)) throw new Held("control", null);
        try
        {
            bool there = e.Current.IsEnabled;
            Check(Home(e));
            if (!there && !only) throw new Held("disabled", null);
        }
        catch (ElementNotAvailableException) { throw new Held("control", null); }
        return e;
    }
    static IntPtr Home(AutomationElement e)
    {
        for (AutomationElement at = e; at != null; at = TreeWalker.RawViewWalker.GetParent(at))
        {
            int h = at.Current.NativeWindowHandle;
            if (h != 0) return GetAncestor(new IntPtr(h), 2);
        }
        throw new Held("control", null);
    }
    static T Can<T>(AutomationElement e, AutomationPattern p) where T : class { object o; return e.TryGetCurrentPattern(p, out o) ? o as T : null; }

    // A button that opens a dialog answers only once the dialog is closed, so nobody waits for it.
    static void Soon(ThreadStart job)
    {
        Exception err = null;
        var t = new Thread(delegate() { try { job(); } catch (Exception e) { err = e; } });
        t.SetApartmentState(ApartmentState.MTA);
        t.IsBackground = true;
        t.Start();
        if (t.Join(1800) && err != null) throw new Exception(err.Message);
    }

    // Uses a control the way a screen reader does, without the mouse. What has no such way says where
    // it is, for the mouse to click.
    static object Press(Dictionary<string, object> q)
    {
        AutomationElement e = Element(q);
        string name = One(e.Current.Name, 80);
        if (e.Current.ControlType == ControlType.ComboBox)
        {
            List<object> offers = Offers(e, null);
            if (offers.Count > 0) return Map("done", true, "name", name, "offers", offers);
        }
        var invoke = Can<InvokePattern>(e, InvokePattern.Pattern);
        if (invoke != null) { Soon(delegate { invoke.Invoke(); }); return Map("done", true, "name", name); }
        var pick = Can<SelectionItemPattern>(e, SelectionItemPattern.Pattern);
        if (pick != null) { Soon(delegate { pick.Select(); }); return Map("done", true, "name", name, "how", "selected"); }
        var toggle = Can<TogglePattern>(e, TogglePattern.Pattern);
        if (toggle != null) { Soon(delegate { toggle.Toggle(); }); return Map("done", true, "name", name); }
        var fold = Can<ExpandCollapsePattern>(e, ExpandCollapsePattern.Pattern);
        if (fold != null && fold.Current.ExpandCollapseState != ExpandCollapseState.LeafNode)
        {
            bool open = fold.Current.ExpandCollapseState == ExpandCollapseState.Expanded;
            Soon(delegate { if (open) fold.Collapse(); else fold.Expand(); });
            return Map("done", true, "name", name, "how", open ? "closed" : "opened");
        }
        return Spot(e, name);
    }

    // What a dropdown has to choose from. It is read and closed again, and picking one needs no open list.
    static List<object> Offers(AutomationElement box, string pick)
    {
        var items = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem);
        var fold = Can<ExpandCollapsePattern>(box, ExpandCollapsePattern.Pattern);
        AutomationElementCollection all = box.FindAll(TreeScope.Descendants, items);
        bool opened = false;
        if (all.Count == 0 && fold != null && fold.Current.ExpandCollapseState == ExpandCollapseState.Collapsed)
        {
            Soon(delegate { fold.Expand(); });
            opened = true;
            for (int i = 0; i < 8 && all.Count == 0; i++) { Thread.Sleep(60); all = box.FindAll(TreeScope.Descendants, items); }
        }
        var list = new List<object>();
        foreach (AutomationElement i in all)
        {
            string name = One(i.Current.Name, 100);
            var one = Can<SelectionItemPattern>(i, SelectionItemPattern.Pattern);
            if (name == "" || list.Count >= 60) continue;
            if (pick == null) list.Add(Map("n", Number(i), "kind", "list item", "name", name, "state", one != null && one.Current.IsSelected ? "selected" : null, "x", 0, "y", 0));
            else if (one != null && name.Equals(pick.Trim(), StringComparison.CurrentCultureIgnoreCase)) { Soon(delegate { one.Select(); }); list.Add(name); break; }
        }
        if (opened) try { Soon(delegate { fold.Collapse(); }); } catch { }
        return list;
    }

    // An app may come to the front because something in it was used. What the person had there goes
    // back, so their next key does not land in the wrong window.
    static object Quietly(Dictionary<string, object> q, Func<Dictionary<string, object>, object> act)
    {
        IntPtr had = GetForegroundWindow();
        object done = act(q);
        if (!Bool(q, "quiet") || had == IntPtr.Zero) return done;
        uint worked = 0, before, now;
        try { GetWindowThreadProcessId(Home(Element(q)), out worked); } catch { }
        GetWindowThreadProcessId(had, out before);
        for (int i = 0; i < 6 && before != worked; i++)
        {
            IntPtr f = GetForegroundWindow();
            GetWindowThreadProcessId(f, out now);
            if (f != had && f != IntPtr.Zero && (now == worked || worked == 0)) { Raise(had); break; }
            Thread.Sleep(35);
        }
        return done;
    }
    static Dictionary<string, object> Spot(AutomationElement e, string name)
    {
        System.Windows.Point p;
        try { if (e.TryGetClickablePoint(out p)) return Map("done", false, "name", name, "x", (int)p.X, "y", (int)p.Y); } catch { }
        System.Windows.Rect r = e.Current.BoundingRectangle;
        if (r.IsEmpty) throw new Held("hidden", null);
        return Map("done", false, "name", name, "x", (int)(r.X + r.Width / 2), "y", (int)(r.Y + r.Height / 2));
    }

    // Puts text into a field. A document, or a field with a lot in it, is never overwritten: that is
    // written into with the keyboard, at its end.
    static object Fill(Dictionary<string, object> q)
    {
        AutomationElement e = Element(q);
        string name = One(e.Current.Name, 80);
        if (e.Current.IsPassword) throw new Held("password", null);
        IntPtr home = Home(e);
        if (In(NoType, AppOf(home).Exe)) throw new Held("notype", Facts(home));
        if (e.Current.ControlType == ControlType.ComboBox && Offers(e, Str(q, "text")).Count > 0) return Map("done", true, "name", name, "how", "chosen");
        var value = Can<ValuePattern>(e, ValuePattern.Pattern);
        if (value != null && !value.Current.IsReadOnly)
        {
            string had = value.Current.Value ?? "", text = Str(q, "text");
            bool large = e.Current.ControlType == ControlType.Document || had.Length > 200 || had.Contains("\n") || had.Contains("\r");
            if (!large || had.Trim() == "")
            {
                Soon(delegate { value.SetValue(text); });
                string now = "";
                try { now = value.Current.Value ?? ""; } catch { }
                if (now.Replace("\r", "").TrimEnd('\n') == text.Replace("\r", "").TrimEnd('\n')) return Map("done", true, "name", name, "had", One(had, 80));
            }
        }
        var spot = Spot(e, name);
        spot["document"] = e.Current.ControlType == ControlType.Document;
        return spot;
    }

    static object ReadAll(Dictionary<string, object> q)
    {
        AutomationElement e = Element(q, true);
        if (e.Current.IsPassword) throw new Held("password", null);
        int most = Int(q, "most", 20000);
        string text = "";
        var doc = Can<TextPattern>(e, TextPattern.Pattern);
        if (doc != null) text = doc.DocumentRange.GetText(most + 1);
        if (text == "") { var v = Can<ValuePattern>(e, ValuePattern.Pattern); if (v != null) text = v.Current.Value ?? ""; }
        if (text == "") text = e.Current.Name ?? "";
        return Map("name", One(e.Current.Name, 80), "text", text.Length > most ? text.Substring(0, most) : text, "more", text.Length > most);
    }

    // ---- Mouse and keyboard

    static uint mine;
    static void Send(params INPUT[] list)
    {
        if (SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(INPUT))) != list.Length) throw new Held("input", null);
        mine = GetTickCount();
    }
    static INPUT Move(int x, int y)
    {
        int l = GetSystemMetrics(76), t = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79);
        return new INPUT { type = 0, u = new INPUTS { mi = new MOUSEINPUT { dx = (int)Math.Ceiling((x - l) * 65536.0 / w), dy = (int)Math.Ceiling((y - t) * 65536.0 / h), dwFlags = 0xC001 } } };
    }
    static INPUT Button(uint flags, int data) { return new INPUT { type = 0, u = new INPUTS { mi = new MOUSEINPUT { dwFlags = flags, mouseData = unchecked((uint)data) } } }; }
    static INPUT Key(ushort vk, bool up)
    {
        uint flags = up ? 2u : 0u;
        if (Extended(vk)) flags |= 1;
        return new INPUT { type = 1, u = new INPUTS { ki = new KEYBDINPUT { wVk = vk, wScan = (ushort)MapVirtualKey(vk, 0), dwFlags = flags } } };
    }
    static bool Extended(ushort vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0xA3 || vk == 0xA5 || vk == 0x6F || vk == 0x90; }

    // How long ago the person used the mouse or the keyboard, or -1 when the last to do so was Wolfpack.
    static object Person()
    {
        var i = new LASTINPUT { size = 8 };
        GetLastInputInfo(ref i);
        POINT p;
        GetCursorPos(out p);
        bool ours = mine != 0 && unchecked((int)(i.time - mine)) <= 40;
        return Map("idle", ours ? -1 : unchecked((int)(GetTickCount() - i.time)), "x", p.X, "y", p.Y, "held", AnyDown());
    }

    // Whether a key or a mouse button is down right now. Some mouse and keyboard software keeps the
    // input clock above at zero with nobody at the PC; then a still cursor and no key down say more.
    static bool AnyDown()
    {
        for (int vk = 1; vk < 255; vk++) if ((GetAsyncKeyState(vk) & 0x8000) != 0) return true;
        return false;
    }

    // What lies at a point of the screen.
    static object Point(Dictionary<string, object> q)
    {
        IntPtr h = GetAncestor(WindowFromPoint(new POINT { X = Int(q, "x", 0), Y = Int(q, "y", 0) }), 2);
        return h == IntPtr.Zero ? null : Facts(h);
    }

    // The pointer goes there the way a hand would, so the person can follow it and menus open on the way.
    static void Glide(int x, int y)
    {
        POINT from;
        GetCursorPos(out from);
        double far = Math.Sqrt(Math.Pow(x - from.X, 2) + Math.Pow(y - from.Y, 2));
        int steps = far < 4 ? 1 : (int)Math.Min(22, 6 + far / 60);
        for (int i = 1; i <= steps; i++)
        {
            double t = i / (double)steps, ease = 1 - Math.Pow(1 - t, 3);
            Send(Move((int)Math.Round(from.X + (x - from.X) * ease), (int)Math.Round(from.Y + (y - from.Y) * ease)));
            if (i < steps) Thread.Sleep(9);
        }
    }

    static App Under(int x, int y)
    {
        IntPtr h = WindowFromPoint(new POINT { X = x, Y = y });
        if (h == IntPtr.Zero) throw new Held("outside", null);
        return Check(h);
    }

    static object Mouse(Dictionary<string, object> q)
    {
        int x = Int(q, "x", 0), y = Int(q, "y", 0), clicks = Int(q, "clicks", 1);
        App a = Under(x, y);
        string button = Str(q, "button");
        // A terminal pastes with the other buttons, and takes what is dropped on it as typed.
        bool plain = (button == "" || button == "left") && Get(q, "toX") == null && !List(q, "with").GetEnumerator().MoveNext();
        if (!plain && In(NoType, a.Exe)) throw new Held("notype", Facts(GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2)));
        if (Get(q, "toX") != null) { App to = Under(Int(q, "toX", x), Int(q, "toY", y)); if (In(NoType, to.Exe)) throw new Held("notype", null); }
        uint down = button == "right" ? 8u : button == "middle" ? 0x20u : 2u, up = down * 2;
        var held = new List<ushort>();
        foreach (object k in List(q, "with")) held.Add((ushort)Convert.ToInt32(k));
        Glide(x, y);
        Thread.Sleep(40);
        // It moved while the pointer was on its way: look again at what would be clicked.
        Under(x, y);
        string hit = Hit(x, y);
        foreach (ushort k in held) Send(Key(k, false));
        try
        {
            if (Get(q, "toX") != null)
            {
                int tx = Int(q, "toX", x), ty = Int(q, "toY", y);
                Send(Button(down, 0));
                Thread.Sleep(90);
                Glide(x + Math.Sign(tx - x) * 6, y + Math.Sign(ty - y) * 6);
                Glide(tx, ty);
                Thread.Sleep(90);
                Send(Button(up, 0));
            }
            else for (int i = 0; i < clicks; i++)
            {
                Send(Button(down, 0));
                Thread.Sleep(28);
                Send(Button(up, 0));
                if (i + 1 < clicks) Thread.Sleep(60);
            }
        }
        finally { held.Reverse(); foreach (ushort k in held) Send(Key(k, true)); }
        return Map("app", a.Name, "name", hit);
    }

    // The name of what is at a point, for the line that says what was clicked. Not worth waiting for.
    static string Hit(int x, int y)
    {
        string name = null;
        var t = new Thread(delegate()
        {
            try
            {
                AutomationElement e = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                for (int i = 0; e != null && i < 3; i++, e = TreeWalker.ControlViewWalker.GetParent(e))
                {
                    string kind = e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
                    if (kind == "Window" || kind == "Pane" || kind == "Document") return;
                    string n = One(e.Current.Name, 60);
                    if (n != "") { name = n; return; }
                }
            }
            catch { }
        });
        t.IsBackground = true;
        t.Start();
        t.Join(160);
        return name;
    }

    static object Wheel(Dictionary<string, object> q)
    {
        int x = Int(q, "x", 0), y = Int(q, "y", 0), by = Int(q, "by", -3);
        bool side = Bool(q, "side");
        // Quietly where a control scrolls by itself, with the wheel where the pointer is otherwise.
        if (Get(q, "x") == null)
        {
            AutomationElement from = null;
            if (Get(q, "on") != null) from = Element(q);
            else
            {
                Check(Handle(q));
                from = AutomationElement.FromHandle(Handle(q)).FindFirst(TreeScope.Descendants, new AndCondition(
                    new PropertyCondition(AutomationElement.IsScrollPatternAvailableProperty, true), new PropertyCondition(AutomationElement.IsOffscreenProperty, false),
                    new PropertyCondition(side ? ScrollPattern.HorizontallyScrollableProperty : ScrollPattern.VerticallyScrollableProperty, true)));
            }
            for (AutomationElement e = from; e != null; e = TreeWalker.ControlViewWalker.GetParent(e))
            {
                var s = Can<ScrollPattern>(e, ScrollPattern.Pattern);
                if (s == null || !(side ? s.Current.HorizontallyScrollable : s.Current.VerticallyScrollable)) continue;
                ScrollAmount one = by < 0 ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement;
                for (int i = 0; i < Math.Max(1, Math.Abs(by) / 3); i++) if (side) s.Scroll(one, ScrollAmount.NoAmount); else s.Scroll(ScrollAmount.NoAmount, one);
                return Map("done", true);
            }
            return Map("done", false);
        }
        App a = Under(x, y);
        Glide(x, y);
        for (int i = 0; i < Math.Abs(by); i++) { Send(Button(side ? 0x1000u : 0x800u, (by < 0) == side ? 120 : -120)); Thread.Sleep(22); }
        return Map("done", true, "app", a.Name);
    }

    static App Listening()
    {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) throw new Held("nothing", null);
        return Check(h);
    }
    static App Typing()
    {
        App a = Listening();
        if (In(NoType, a.Exe)) throw new Held("notype", Facts(GetAncestor(GetForegroundWindow(), 2)));
        return a;
    }

    static object Keys(Dictionary<string, object> q)
    {
        App a = Listening();
        var list = new List<ushort>();
        uint pid;
        IntPtr layout = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), out pid));
        foreach (object k in List(q, "keys"))
        {
            // A sign is on different keys on different keyboards, so the one in use is asked.
            if (k is string)
            {
                short found = VkKeyScanEx(((string)k)[0], layout);
                if (found == -1) throw new Exception("There is no key for " + k + " on this keyboard.");
                if ((found & 0x100) != 0 && !list.Contains(0x10)) list.Add(0x10);
                list.Add((ushort)(found & 0xFF));
            }
            else list.Add((ushort)Convert.ToInt32(k));
        }
        if (In(NoType, a.Exe)) foreach (ushort k in list) if (k != 27 && k != 33 && k != 34) throw new Held("notype", Facts(GetAncestor(GetForegroundWindow(), 2)));
        for (int n = 0; n < Math.Max(1, Int(q, "times", 1)); n++)
        {
            foreach (ushort k in list) { Send(Key(k, false)); Thread.Sleep(12); }
            for (int i = list.Count - 1; i >= 0; i--) { Send(Key(list[i], true)); Thread.Sleep(8); }
            Thread.Sleep(25);
        }
        return Map("app", a.Name);
    }

    static object Type(Dictionary<string, object> q)
    {
        App a = Typing();
        IntPtr at = GetForegroundWindow();
        try { if (AutomationElement.FocusedElement.Current.IsPassword) throw new Held("password", null); }
        catch (Held) { throw; }
        catch { }
        string text = Str(q, "text").Replace("\r\n", "\n").Replace('\r', '\n');
        int done = 0;
        foreach (char c in text)
        {
            // Another window came to the front: the rest of the text is not for that one.
            if (done % 12 == 0 && done > 0 && GetForegroundWindow() != at) { at = GetForegroundWindow(); Typing(); }
            if (c == '\n' || c == '\t') { ushort vk = c == '\n' ? (ushort)0x0D : (ushort)0x09; Send(Key(vk, false)); Send(Key(vk, true)); Thread.Sleep(14); }
            else
            {
                var k = new KEYBDINPUT { wScan = c, dwFlags = 4 };
                var u = new KEYBDINPUT { wScan = c, dwFlags = 6 };
                Send(new INPUT { type = 1, u = new INPUTS { ki = k } }, new INPUT { type = 1, u = new INPUTS { ki = u } });
                if (done % 6 == 5) Thread.Sleep(9);
            }
            done++;
        }
        return Map("app", a.Name, "done", done);
    }

    // ---- Opening things

    // Every app in the Start menu, by the name it has there and the id Windows opens it with.
    static object Installed()
    {
        var list = new List<object>();
        System.Type t = System.Type.GetTypeFromProgID("Shell.Application");
        object shell = Activator.CreateInstance(t);
        object folder = t.InvokeMember("NameSpace", BindingFlags.InvokeMethod, null, shell, new object[] { "shell:AppsFolder" });
        object items = folder.GetType().InvokeMember("Items", BindingFlags.InvokeMethod, null, folder, null);
        foreach (object i in (IEnumerable)items)
        {
            var name = i.GetType().InvokeMember("Name", BindingFlags.GetProperty, null, i, null) as string;
            var path = i.GetType().InvokeMember("Path", BindingFlags.GetProperty, null, i, null) as string;
            if (!string.IsNullOrEmpty(name) && !string.IsNullOrEmpty(path)) list.Add(Map("name", name, "id", path));
        }
        return list;
    }

    // app: an id from the list above. Otherwise a link, a folder or a document, opened with whatever
    // the person opens it with.
    static void Launch(string target, bool app)
    {
        if (app) Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + target.Replace("\"", "") + "\"") { UseShellExecute = false });
        else Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
    }

    // The app a link or a document would open in, asked before it is opened.
    static object Opener(string kind)
    {
        var exe = new StringBuilder(1024);
        uint n = 1024;
        if (AssocQueryString(0, 2, kind, "open", exe, ref n) != 0 || exe.Length == 0) return null;
        return Map("exe", Path.GetFileName(exe.ToString()).ToLowerInvariant(), "app", Named(exe.ToString()));
    }

    // ---- Windows itself

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; public int W { get { return R - L; } } public int H { get { return B - T; } } }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size, time; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTS u; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTS { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
    delegate bool Each(IntPtr h, IntPtr p);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr p);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetLastActivePopup(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint which);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint which);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int which);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool alt);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int how);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] list, int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanEx(char c, IntPtr layout);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT i);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr o, int which, StringBuilder s, int size, out int needed);
    [DllImport("kernel32.dll")] static extern uint GetTickCount();
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr p, uint flags, StringBuilder s, ref int n);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int which, out int value, int size, out int needed);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int AssocQueryString(uint flags, int what, string kind, string verb, StringBuilder s, ref uint n);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int which, out RECT r, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int which, out int v, int size);
}
