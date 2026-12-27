// Uzak Ekran Merkez: panel + ajanlar arası aktarıcı sunucu.
package main

import (
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"uzakekran/surum"
)

//go:embed web
var webFS embed.FS

//go:embed gomulu/ajan.exe
var agentExe []byte

func main() {
	addr := flag.String("adres", "127.0.0.1:8480", "dinlenecek adres (yerel ağ için :8480)")
	dir := flag.String("veri", defaultDir(), "veri klasörü")
	quiet := flag.Bool("sessiz", false, "başlangıçta tarayıcı açma")
	wait := flag.Bool("bekle", false, "güncelleme sonrası: eski sürümün kapanmasını bekle")
	upd := flag.String("guncelleme", updateURL, "sürüm dosyasının adresi (kapatmak için boş)")
	flag.Parse()

	if err := os.MkdirAll(*dir, 0o700); err != nil {
		fatal("Veri klasörü açılamadı: " + err.Error())
	}
	_, port, _ := net.SplitHostPort(*addr)
	local := "http://127.0.0.1:" + port + "/"

	ln, err := net.Listen("tcp", *addr)
	for i := 0; i < 60 && err != nil && *wait; i++ {
		time.Sleep(500 * time.Millisecond)
		ln, err = net.Listen("tcp", *addr)
	}
	if err != nil {
		// Büyük olasılıkla zaten çalışıyor: paneli açıp çık.
		if c, e := net.DialTimeout("tcp", "127.0.0.1:"+port, time.Second); e == nil {
			c.Close()
			openBrowser(local)
			return
		}
		fatal("Sunucu başlatılamadı: " + err.Error())
	}
	if f, e := os.OpenFile(filepath.Join(*dir, "kayit.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); e == nil {
		log.SetOutput(f)
	}
	st, err := loadStore(filepath.Join(*dir, "veri.json"))
	if err != nil {
		fatal("Veri dosyası okunamadı: " + err.Error())
	}
	s := newServer(st)
	s.port = port
	start := local
	if !st.hasPassword() {
		// İlk şifreyi yalnız bu bilgisayarın başındaki kişi belirleyebilir.
		s.setupCode = randHex(16)
		start = local + "#kur=" + s.setupCode
		_ = os.WriteFile(filepath.Join(*dir, "kurulum-kodu.txt"), []byte(s.setupCode), 0o600)
	}
	s.onSetup = func() { os.Remove(filepath.Join(*dir, "kurulum-kodu.txt")) }

	u := &updater{s: s, url: *upd, dir: *dir, addr: local, args: []string{"-adres", *addr, "-veri", *dir, "-guncelleme", *upd}}
	u.cl.Timeout = 5 * time.Minute
	s.up = u
	serve := func(ln net.Listener) {
		u.srv = &http.Server{Handler: s.routes(), ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 2 * time.Minute}
		go func(h *http.Server) {
			if e := h.Serve(ln); e != nil && !errors.Is(e, http.ErrServerClosed) {
				fatal(e.Error())
			}
		}(u.srv)
	}
	u.relist = func() error {
		l, e := net.Listen("tcp", *addr)
		if e == nil {
			serve(l)
		}
		return e
	}
	serve(ln)
	log.Printf("merkez %s açıldı: %s", surum.V, *addr)
	if *upd != "" {
		go u.loop()
	}
	go s.offerLoop()
	go func() { // önceki sürümün artığı
		time.Sleep(time.Minute)
		if exe, e := os.Executable(); e == nil {
			os.Remove(exe + ".eski")
		}
	}()
	if !*quiet {
		openBrowser(start)
	}
	runUI(s, func() string {
		if s.setupCode != "" {
			return local + "#kur=" + s.setupCode
		}
		return local
	})
}

func (s *server) routes() http.Handler {
	sub, _ := fs.Sub(webFS, "web")
	m := http.NewServeMux()
	m.Handle("GET /", http.FileServer(http.FS(sub)))
	m.HandleFunc("GET /api/state", s.hState)
	m.HandleFunc("POST /api/setup", s.hSetup)
	m.HandleFunc("POST /api/login", s.hLogin)
	a := func(p string, h http.HandlerFunc) { m.HandleFunc(p, s.auth(h)) }
	a("POST /api/logout", s.hLogout)
	a("POST /api/logout-all", s.hLogoutAll)
	a("GET /api/qr", s.hQR)
	a("POST /api/password", s.hPassword)
	a("POST /api/totp/begin", s.hTotpBegin)
	a("POST /api/totp/enable", s.hTotpEnable)
	a("POST /api/totp/disable", s.hTotpDisable)
	a("POST /api/pc/add", s.hAdd)
	a("GET /api/pc/installer", s.hInstaller)
	a("POST /api/pc/edit", s.hEdit)
	a("GET /api/join", s.hJoin)
	a("GET /api/join/bat", s.hClientBat)
	a("GET /api/addpass", s.hAddPass)
	a("POST /api/addpass", s.hAddPass)
	a("POST /api/join", s.hJoin)
	a("POST /api/pc/delete", s.hDelete)
	a("POST /api/ask", s.hAsk)
	a("GET /api/fs/get", s.hDownload)
	a("POST /api/fs/put", s.hUpload)
	a("GET /api/update", s.hUpdate)
	a("POST /api/update", s.hUpdate)
	a("GET /ws/panel", s.wsPanel)
	a("GET /ws/view", s.wsView)
	m.HandleFunc("POST /agent/pair", s.hPair)
	m.HandleFunc("GET /ws/agent", s.wsAgent)
	m.HandleFunc("GET /agent/kur", s.hKur)
	m.HandleFunc("GET /k/{code}", s.hJoinPage)
	m.HandleFunc("GET /kur/UzakEkran-Kur.exe", s.hSetupExe)
	m.HandleFunc("GET /k/{code}/UzakEkran-Kur.exe", s.hJoinExe)
	m.HandleFunc("GET /agent/program", s.hAgentExe)
	m.HandleFunc("GET /api/version", func(w http.ResponseWriter, r *http.Request) {
		if h, _, _ := net.SplitHostPort(r.RemoteAddr); r.Header.Get("X-Forwarded-For") != "" || !net.ParseIP(h).IsLoopback() {
			fail(w, 404, "yok") // sürüm yalnız bu bilgisayardan sorulabilir
			return
		}
		reply(w, 200, map[string]any{"version": surum.V})
	})
	m.HandleFunc("GET /agent/xfer", s.hXferGet)
	m.HandleFunc("POST /agent/xfer", s.hXferPut)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Frame-Options", "DENY")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		m.ServeHTTP(w, r)
	})
}

func sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, err := url.Parse(o)
	return err == nil && strings.EqualFold(u.Host, r.Host)
}
