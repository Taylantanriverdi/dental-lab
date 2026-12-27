// Uzak Ekran Ajan: izlenen bilgisayarda çalışır, merkeze dışarı doğru bağlanır.
package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"

	"uzakekran/tepsi"
)

const mutexName = "UzakEkranAjanTek"
const title = "Uzak Ekran"
const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

type config struct {
	URL   string `json:"url"`
	Token string `json:"token,omitempty"`
	Name  string `json:"name"`
	ID    string `json:"id,omitempty"`
	Key   string `json:"key,omitempty"`
}

func main() {
	setDPI()
	arg := ""
	if len(os.Args) > 1 {
		arg = os.Args[1]
	}
	exe, _ := os.Executable()
	switch arg {
	case "--kur": // yönetici olarak yeniden başlatılmış kurulum
		if len(os.Args) < 3 {
			return
		}
		finish(install(exe, os.Args[2], true))
		return
	case "--kaldir":
		uninstall(filepath.Dir(exe))
		return
	}
	if t, _, err := readTrailer(exe); err == nil && t != nil {
		firstRun(exe, t, arg == "--tek-tik")
		return
	}
	cfg, err := loadConfig(filepath.Dir(exe))
	if err != nil {
		tepsi.Message(title, "Bu program tek başına çalışmaz. Kurulum dosyasını panelinizdeki \"Bilgisayar ekle\" düğmesinden indirin.", 0x40)
		return
	}
	if !single(arg == "--guncellendi") {
		return
	}
	if f, e := os.OpenFile(filepath.Join(os.TempDir(), "uzakekran-ajan.log"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600); e == nil {
		log.SetOutput(f)
	}
	run(cfg, filepath.Dir(exe))
}

// Kurulum dosyasının sonuna panel tarafından eklenen ayarı okur.
func readTrailer(exe string) (*config, int64, error) {
	f, err := os.Open(exe)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	st, _ := f.Stat()
	b := make([]byte, 12)
	if _, err = f.ReadAt(b, st.Size()-12); err != nil || string(b[4:]) != "UZEKRAN1" {
		return nil, st.Size(), err
	}
	n := int64(binary.BigEndian.Uint32(b))
	if n > 4096 {
		return nil, st.Size(), errors.New("bozuk dosya")
	}
	c := make([]byte, n)
	if _, err = f.ReadAt(c, st.Size()-12-n); err != nil {
		return nil, 0, err
	}
	var cfg config
	return &cfg, st.Size() - 12 - n, json.Unmarshal(c, &cfg)
}

func loadConfig(dir string) (*config, error) {
	b, err := os.ReadFile(filepath.Join(dir, "ayar.json"))
	if err != nil {
		return nil, err
	}
	var c config
	if err = json.Unmarshal(b, &c); err == nil && c.Key == "" {
		err = errors.New("eksik ayar")
	}
	return &c, err
}

func firstRun(exe string, c *config, oneClick bool) {
	u, _ := url.Parse(c.URL)
	q := fmt.Sprintf("Bu bilgisayar Uzak Ekran'a eklensin mi?\n\n"+
		"%s merkezinin sahibi bu ekranı istediği an görebilir, fareyi ve klavyeyi kullanabilir, dosyalara erişebilir.\n\n"+
		"Saatin yanındaki simgeden istediğiniz zaman duraklatabilir veya kaldırabilirsiniz.", u.Host)
	// .bat ile gelindiğinde bilgilendirme orada yapıldı; Windows yönetici onayı yine sorulur.
	if !oneClick && c.Token != "" && tepsi.Message(title+" kurulumu", q, 0x24) != 6 {
		return
	}
	who := ""
	if me, err := user.Current(); err == nil {
		who = me.Username
	}
	if elevated() {
		finish(install(exe, who, true))
		return
	}
	code, err := runElevated(exe, "--kur "+syscall.EscapeArg(who))
	if err == nil && code == 0 {
		return
	}
	if err == nil { // kurulum hatası zaten gösterildi
		os.Exit(1)
	}
	if tepsi.Message(title, "Yönetici izni verilmedi.\n\nYine de yalnız bu kullanıcı için kurulabilir; ancak yönetici olarak açılmış pencereler uzaktan kontrol edilemez. Devam edilsin mi?", 0x24) == 6 {
		finish(install(exe, who, false))
		return
	}
	os.Exit(1)
}

func finish(err error) {
	if errors.Is(err, errCancel) {
		os.Exit(1)
	}
	if err != nil {
		tepsi.Message(title, "Kurulamadı: "+err.Error(), 0x10)
		os.Exit(1)
	}
	tepsi.Message(title, "Kuruldu. Bu bilgisayar birkaç saniye içinde panelde görünecek ve uzaktan kontrol edilebilecek.\n\nSaatin yanındaki simgeden duraklatabilir veya kaldırabilirsiniz.", 0x40)
}

func privateHost(h string) bool {
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate())
}

func isLoop(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost")
}

func checkURL(s string) error {
	u, err := url.Parse(s)
	if err != nil {
		return err
	}
	if u.Scheme != "https" && !privateHost(u.Hostname()) {
		return errors.New("internet üzerinden yalnız https:// adresleri kullanılabilir")
	}
	return nil
}

func hidden(name string, a ...string) ([]byte, error) {
	c := exec.Command(name, a...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.CombinedOutput()
}

func install(exe, who string, admin bool) error {
	c, size, err := readTrailer(exe)
	if err != nil || c == nil {
		return errors.New("kurulum dosyası bozuk, yeniden indirin")
	}
	if err = checkURL(c.URL); err != nil {
		return err
	}
	dir := filepath.Join(os.Getenv("LOCALAPPDATA"), "UzakEkran")
	if admin {
		dir = filepath.Join(os.Getenv("ProgramFiles"), "UzakEkran")
	}
	if c.Token == "" {
		if err = askAndPair(c, dir); err != nil {
			return err
		}
	}
	stopOld()
	if err = os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	dst := filepath.Join(dir, "UzakEkranAjan.exe")
	src, err := os.Open(exe)
	if err != nil {
		return err
	}
	defer src.Close()
	// Eski sürüm kapanırken dosya kısa süre kilitli kalabilir.
	var out *os.File
	for i := 0; i < 20; i++ {
		if out, err = os.Create(dst); err == nil {
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	if err != nil {
		return err
	}
	_, err = io.CopyN(out, src, size) // sondaki tek kullanımlık ayar kopyalanmaz
	if e := out.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}

	if c.Token != "" {
		if err = pair(c, dir, "", ""); err != nil {
			hidden("schtasks", "/Run", "/TN", "UzakEkran") // önceki kurulum varsa çalışmayı sürdürsün
			return err
		}
	}
	b, _ := json.MarshalIndent(c, "", " ")
	cf := filepath.Join(dir, "ayar.json")
	os.Remove(cf)
	if err = os.WriteFile(cf, b, 0o600); err != nil {
		return err
	}
	if admin && who != "" {
		// Anahtarı yalnız sistem, yöneticiler ve bu kullanıcı okuyabilsin; kullanıcı değiştiremesin.
		if o, e := hidden("icacls", cf, "/inheritance:r", "/grant:r", "*S-1-5-18:F", "*S-1-5-32-544:F", who+":R"); e != nil {
			log.Printf("icacls: %s", o)
		}
	}
	if admin && who != "" && makeTask(dst, who) == nil {
		hidden("schtasks", "/Run", "/TN", "UzakEkran")
		for i := 0; i < 20; i++ { // görev gerçekten başladı mı?
			if h, _, _ := pOpenMutex.Call(0x100000, 0, uintptr(unsafe.Pointer(u16(mutexName)))); h != 0 {
				syscall.CloseHandle(syscall.Handle(h))
				return nil
			}
			time.Sleep(400 * time.Millisecond)
		}
	}
	if o, e := hidden("reg", "add", runKey, "/v", "UzakEkran", "/t", "REG_SZ", "/d", `"`+dst+`"`, "/f"); e != nil {
		return fmt.Errorf("otomatik başlatma ayarlanamadı: %s", o)
	}
	return exec.Command(dst).Start()
}

var errCancel = errors.New("vazgeçildi")

// askAndPair genel kurulum dosyasında ad ve yönetici şifresini sorar; şifre hiçbir yere yazılmaz.
func askAndPair(c *config, dir string) error {
	host, _ := os.Hostname()
	u, _ := url.Parse(c.URL)
	name, msg := host, ""
	for {
		n, pass, ok := tepsi.Ask(title+" kurulumu", "Bu bilgisayar "+u.Host+" merkezine eklenecek. Merkez sahibi ekranı görebilir, bilgisayarı kontrol edebilir ve dosyalara erişebilir.", msg, name)
		if !ok {
			return errCancel
		}
		if n = strings.TrimSpace(n); n != "" {
			name = n
		}
		if pass == "" {
			msg = "Yönetici şifresini yazın."
			continue
		}
		err := pair(c, dir, name, pass)
		if err == nil {
			return nil
		}
		msg = err.Error()
	}
}

// pair bilgisayarı merkeze kaydeder: davet belirteciyle ya da ad ve şifreyle.
func pair(c *config, dir, name, pass string) error {
	host, _ := os.Hostname()
	if name != "" {
		c.Name = name
	} else if c.Name == "" {
		c.Name = host
	}
	q := map[string]string{"token": c.Token, "host": host, "name": name, "pass": pass}
	if old, e := loadConfig(dir); e == nil && (old.URL == c.URL || isLoop(old.URL)) { // yeniden kurulum: panelde eski kayıt kalmasın
		q["oldId"], q["oldKey"] = old.ID, old.Key
	}
	b, _ := json.Marshal(q)
	cl := http.Client{Timeout: 30 * time.Second}
	r, err := cl.Post(c.URL+"/agent/pair", "application/json", bytes.NewReader(b))
	if err != nil {
		return errors.New("Merkeze ulaşılamadı. İnterneti ve merkez bilgisayarın açık olduğunu kontrol edin.")
	}
	defer r.Body.Close()
	var p struct{ ID, Key, Error string }
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&p) != nil || (p.Key == "" && p.Error == "") {
		return fmt.Errorf("Merkez beklenmeyen yanıt verdi (%s)", r.Status)
	}
	if p.Error != "" {
		return errors.New(p.Error)
	}
	c.Token, c.ID, c.Key = "", p.ID, p.Key
	return nil
}

func xmlEsc(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}

func makeTask(exe, who string) error {
	x := `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>` + xmlEsc(who) + `</UserId></LogonTrigger></Triggers>
<Principals><Principal id="A"><UserId>` + xmlEsc(who) + `</UserId><LogonType>InteractiveToken</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>true</StartWhenAvailable><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>5</Priority><RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure></Settings>
<Actions Context="A"><Exec><Command>` + xmlEsc(exe) + `</Command></Exec></Actions>
</Task>`
	b := []byte{0xff, 0xfe}
	for _, u := range utf16.Encode([]rune(x)) {
		b = append(b, byte(u), byte(u>>8))
	}
	f := filepath.Join(filepath.Dir(exe), "gorev.xml")
	if err := os.WriteFile(f, b, 0o600); err != nil {
		return err
	}
	defer os.Remove(f)
	o, err := hidden("schtasks", "/Create", "/TN", "UzakEkran", "/XML", f, "/F")
	if err != nil {
		return fmt.Errorf("%s", o)
	}
	return nil
}

func stopOld() {
	hidden("schtasks", "/End", "/TN", "UzakEkran")
	hidden("taskkill", "/F", "/IM", "UzakEkranAjan.exe")
}

func uninstall(dir string) {
	hidden("schtasks", "/Delete", "/TN", "UzakEkran", "/F")
	hidden("reg", "delete", runKey, "/v", "UzakEkran", "/f")
	os.Remove(filepath.Join(dir, "ayar.json"))
	tepsi.Message(title, "Kaldırıldı. Bu bilgisayar artık uzaktan görülemez.", 0x40)
	// Çalışan dosya kendini silemez: kapanınca silinsin.
	c := exec.Command("cmd")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CmdLine: `cmd /C ping -n 4 127.0.0.1 >nul & taskkill /F /IM UzakEkranAjan.exe >nul 2>&1 & ping -n 2 127.0.0.1 >nul & rmdir /S /Q "` + dir + `"`}
	c.Dir = os.TempDir()
	c.Start()
	os.Exit(0)
}

// ---- küçük Windows yardımcıları ----

var (
	kern       = syscall.NewLazyDLL("kernel32.dll")
	user32     = syscall.NewLazyDLL("user32.dll")
	gdi        = syscall.NewLazyDLL("gdi32.dll")
	shell32    = syscall.NewLazyDLL("shell32.dll")
	advapi     = syscall.NewLazyDLL("advapi32.dll")
	pMutex     = kern.NewProc("CreateMutexW")
	pOpenMutex = kern.NewProc("OpenMutexW")
	pExecEx    = shell32.NewProc("ShellExecuteExW")
	pTokInfo   = advapi.NewProc("GetTokenInformation")
)

func u16(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }

var mutex uintptr

func single(wait bool) bool {
	for i := 0; ; i++ {
		h, _, e := pMutex.Call(0, 0, uintptr(unsafe.Pointer(u16(mutexName))))
		if e != syscall.ERROR_ALREADY_EXISTS {
			mutex = h
			return true
		}
		syscall.CloseHandle(syscall.Handle(h))
		if !wait || i > 60 {
			return false
		}
		time.Sleep(250 * time.Millisecond)
	}
}

func elevated() bool {
	t, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return false
	}
	defer t.Close()
	var v, n uint32
	r, _, _ := pTokInfo.Call(uintptr(t), 20, uintptr(unsafe.Pointer(&v)), 4, uintptr(unsafe.Pointer(&n)))
	return r != 0 && v != 0
}

func setDPI() {
	if p := user32.NewProc("SetProcessDpiAwarenessContext"); p.Find() == nil {
		p.Call(^uintptr(3)) // PER_MONITOR_AWARE_V2 (-4)
	} else if p := user32.NewProc("SetProcessDPIAware"); p.Find() == nil {
		p.Call()
	}
}

func runElevated(exe, args string) (uint32, error) {
	var x struct {
		Size, Mask             uint32
		Wnd                    uintptr
		Verb, File, Param, Dir *uint16
		Show                   int32
		Inst                   uintptr
		IDList                 uintptr
		Class                  *uint16
		KeyClass               uintptr
		HotKey                 uint32
		Icon                   uintptr
		Proc                   syscall.Handle
	}
	x.Size, x.Mask, x.Show = uint32(unsafe.Sizeof(x)), 0x40, 1
	x.Verb, x.File, x.Param = u16("runas"), u16(exe), u16(args)
	if r, _, e := pExecEx.Call(uintptr(unsafe.Pointer(&x))); r == 0 {
		return 1, e
	}
	defer syscall.CloseHandle(x.Proc)
	syscall.WaitForSingleObject(x.Proc, syscall.INFINITE)
	var code uint32
	syscall.GetExitCodeProcess(x.Proc, &code)
	return code, nil
}
