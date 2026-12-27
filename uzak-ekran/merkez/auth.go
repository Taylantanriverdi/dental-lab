package main

import (
	"crypto/rand"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/skip2/go-qrcode"
)

const cookieName = "uzakekran"
const (
	sessionLife = 12 * time.Hour
	longLife    = 30 * 24 * time.Hour // "bu cihazda açık kalsın"
)

type session struct {
	exp   time.Time
	alive chan struct{} // kapatılınca bu oturumun canlı bağlantıları da düşer
}
type attempts struct {
	n     int
	until time.Time
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
	if json.NewDecoder(r.Body).Decode(v) != nil {
		fail(w, 400, "Geçersiz istek")
		return false
	}
	return true
}
func fail(w http.ResponseWriter, code int, msg string) { reply(w, code, map[string]any{"error": msg}) }
func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func clientIP(r *http.Request) string {
	h, _, _ := net.SplitHostPort(r.RemoteAddr)
	if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		// Yalnız yerel vekil (Tailscale vb.) üzerinden gelen başlığa güven; en sondaki değeri o vekil yazmıştır.
		if f := r.Header.Get("X-Forwarded-For"); f != "" {
			p := strings.Split(f, ",")
			return strings.TrimSpace(p[len(p)-1])
		}
	}
	return h
}

func (s *server) session(r *http.Request) *session {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	x := s.sessions[sha(c.Value)]
	if x == nil || time.Now().After(x.exp) {
		return nil
	}
	return x
}

func csrfOK(r *http.Request) bool {
	return sameOrigin(r) && (r.Method == "GET" || r.Header.Get("X-Uzak") == "1")
}

func (s *server) auth(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !csrfOK(r) {
			fail(w, 403, "İzin verilmeyen kaynak")
			return
		}
		if s.session(r) == nil {
			fail(w, 401, "Oturum açın")
			return
		}
		s.learnBase(r)
		h(w, r)
	}
}

// keepSessions açık oturumları diske yazar.
func (s *server) keepSessions() {
	m := map[string]time.Time{}
	s.mu.Lock()
	for k, v := range s.sessions {
		m[k] = v.exp
	}
	s.mu.Unlock()
	s.st.mu.Lock()
	s.st.d.Sessions = m
	s.st.save()
	s.st.mu.Unlock()
}

func (s *server) newSession(w http.ResponseWriter, r *http.Request, long bool) {
	life := sessionLife
	if long {
		life = longLife
	}
	t := randHex(32)
	s.mu.Lock()
	for k, v := range s.sessions {
		if time.Now().After(v.exp) {
			close(v.alive)
			delete(s.sessions, k)
		}
	}
	x := &session{time.Now().Add(life), make(chan struct{})}
	s.sessions[sha(t)] = x
	s.mu.Unlock()
	s.keepSessions()
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: t, Path: "/", HttpOnly: true,
		SameSite: http.SameSiteStrictMode, Secure: r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https",
		MaxAge: int(life.Seconds())})
}

func (s *server) dropSessions(only string) {
	defer s.keepSessions()
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.sessions {
		if only == "" || k == only {
			close(v.alive)
			delete(s.sessions, k)
		}
	}
}

func (s *server) hState(w http.ResponseWriter, r *http.Request) {
	s.st.mu.Lock()
	setup, totp := s.st.d.Pass == "", s.st.d.Totp != ""
	s.st.mu.Unlock()
	reply(w, 200, map[string]any{"setup": setup, "auth": s.session(r) != nil, "totp": totp})
}

func checkNewPass(p string) string {
	if len([]rune(p)) < 10 {
		return "Şifre en az 10 karakter olmalı"
	}
	return ""
}

func (s *server) hSetup(w http.ResponseWriter, r *http.Request) {
	var q struct{ Code, Pass string }
	if !csrfOK(r) {
		fail(w, 403, "İzin verilmeyen kaynak")
		return
	}
	if !readJSON(w, r, &q) {
		return
	}
	if e := checkNewPass(q.Pass); e != "" {
		fail(w, 400, e)
		return
	}
	s.setupMu.Lock()
	defer s.setupMu.Unlock()
	if s.st.hasPassword() || s.setupCode == "" || !eq(q.Code, s.setupCode) {
		fail(w, 403, "Kurulum kodu geçersiz. Paneli merkez bilgisayardaki simgeden açın.")
		return
	}
	if err := s.st.setPassword(q.Pass); err != nil {
		fail(w, 500, "Şifre kaydedilemedi: "+err.Error())
		return
	}
	s.setupCode = ""
	s.onSetup()
	log.Printf("ilk şifre belirlendi")
	s.newSession(w, r, false)
	reply(w, 200, map[string]any{"ok": true})
}

func (s *server) hLogin(w http.ResponseWriter, r *http.Request) {
	if !csrfOK(r) {
		fail(w, 403, "İzin verilmeyen kaynak")
		return
	}
	var q struct {
		Pass, Code string
		Long       bool
	}
	if !readJSON(w, r, &q) {
		return
	}
	s.st.mu.Lock()
	secret := s.st.d.Totp
	s.st.mu.Unlock()
	msg := "Şifre hatalı"
	if secret != "" {
		msg = "Şifre veya doğrulama kodu hatalı"
	}
	if !s.attempt(w, r, msg, func() bool {
		if !s.st.checkPassword(q.Pass) {
			return false
		}
		if secret == "" {
			return true
		}
		step := totpStep(secret, strings.ReplaceAll(q.Code, " ", ""))
		if step <= s.lastTotp { // aynı kod ikinci kez kullanılamaz
			return false
		}
		s.lastTotp = step
		return true
	}) {
		return
	}
	log.Printf("giriş yapıldı: %s", clientIP(r))
	s.newSession(w, r, q.Long)
	reply(w, 200, map[string]any{"ok": true})
}

// attempt şifre denemesini sınırlar: aynı adresten 5 hatadan sonra 15 dakika bekletir.
// Panel girişi ve bilgisayar ekleme aynı sayacı kullanır.
func (s *server) attempt(w http.ResponseWriter, r *http.Request, msg string, check func() bool) bool {
	ip := clientIP(r)
	s.loginMu.Lock() // sırayla: eşzamanlı istekle sınır aşılamaz
	defer s.loginMu.Unlock()
	a := s.tries[ip]
	if a != nil && a.n >= 5 && time.Now().Before(a.until) {
		fail(w, 429, "Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.")
		return false
	}
	if a == nil || time.Now().After(a.until) {
		if len(s.tries) > 10000 {
			s.tries = map[string]*attempts{}
		}
		a = &attempts{}
		s.tries[ip] = a
	}
	if !check() {
		a.n++
		a.until = time.Now().Add(15 * time.Minute)
		log.Printf("hatalı şifre: %s", ip)
		fail(w, 401, msg)
		return false
	}
	delete(s.tries, ip)
	return true
}

func (s *server) hLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		s.dropSessions(sha(c.Value))
	}
	reply(w, 200, map[string]any{"ok": true})
}

// hLogoutAll telefon kaybolursa: bütün cihazlardaki oturumları kapatır, bu cihazı açık bırakır.
func (s *server) hLogoutAll(w http.ResponseWriter, r *http.Request) {
	s.dropSessions("")
	s.newSession(w, r, false)
	reply(w, 200, map[string]any{"ok": true})
}

func (s *server) hQR(w http.ResponseWriter, r *http.Request) {
	base, err := parseBase(r.URL.Query().Get("u"))
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	png, err := qrcode.Encode(base+"/", qrcode.Medium, 240)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Write(png)
}

func (s *server) hPassword(w http.ResponseWriter, r *http.Request) {
	var q struct{ Old, New string }
	if !readJSON(w, r, &q) {
		return
	}
	if !s.st.checkPassword(q.Old) {
		fail(w, 403, "Şu anki şifre hatalı")
		return
	}
	if e := checkNewPass(q.New); e != "" {
		fail(w, 400, e)
		return
	}
	if err := s.st.setPassword(q.New); err != nil {
		fail(w, 500, err.Error())
		return
	}
	s.dropSessions("")
	s.newSession(w, r, false)
	reply(w, 200, map[string]any{"ok": true})
}

func (s *server) hTotpBegin(w http.ResponseWriter, r *http.Request) {
	b := make([]byte, 20)
	rand.Read(b)
	sec := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)
	s.mu.Lock()
	s.pendTotp = sec
	s.mu.Unlock()
	png, _ := qrcode.Encode("otpauth://totp/Uzak%20Ekran?secret="+sec+"&issuer=Uzak%20Ekran", qrcode.Medium, 220)
	reply(w, 200, map[string]any{"secret": sec, "qr": "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)})
}

func (s *server) hTotpEnable(w http.ResponseWriter, r *http.Request) {
	var q struct{ Code string }
	if !readJSON(w, r, &q) {
		return
	}
	s.mu.Lock()
	sec := s.pendTotp
	s.mu.Unlock()
	if sec == "" || totpStep(sec, q.Code) == 0 {
		fail(w, 400, "Kod tutmadı. Telefondaki güncel kodu yazın.")
		return
	}
	s.st.mu.Lock()
	s.st.d.Totp = sec
	err := s.st.save()
	s.st.mu.Unlock()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}

func (s *server) hTotpDisable(w http.ResponseWriter, r *http.Request) {
	var q struct{ Pass string }
	if !readJSON(w, r, &q) {
		return
	}
	if !s.st.checkPassword(q.Pass) {
		fail(w, 403, "Şifre hatalı")
		return
	}
	s.st.mu.Lock()
	s.st.d.Totp = ""
	s.st.save()
	s.st.mu.Unlock()
	reply(w, 200, map[string]any{"ok": true})
}
