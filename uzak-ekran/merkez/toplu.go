package main

import (
	"crypto/rand"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

//go:embed client.bat
var clientBat string

var hostRE = regexp.MustCompile(`^[A-Za-z0-9.\-:\[\]]+$`)

const maxPCs = 300

func parseBase(s string) (string, error) {
	u, err := url.Parse(strings.TrimRight(strings.TrimSpace(s), "/"))
	if err != nil || !hostRE.MatchString(u.Host) || (u.Scheme != "https" && u.Scheme != "http") {
		return "", fmt.Errorf("Merkez adresi https:// ile başlamalı")
	}
	return u.Scheme + "://" + u.Host, nil
}

// addInvite daveti saklar; anahtarın kendisi değil özeti yazılır.
func (s *server) addInvite(v *invite) (string, error) {
	t := randHex(24)
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	for k, o := range s.st.d.Invites {
		if time.Now().After(o.Exp) {
			delete(s.st.d.Invites, k)
		}
	}
	s.st.d.Invites[sha(t)] = v
	return t, s.st.save()
}

func (s *server) findInvite(t string) *invite {
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	if v := s.st.d.Invites[sha(t)]; v != nil && time.Now().Before(v.Exp) {
		return v
	}
	return nil
}

const joinLife = 7 * 24 * time.Hour

// joinCode paylaşılan kısa linkin kodu (yaklaşık 59 bit, tahmin edilemez).
func joinCode() string {
	const abc = "abcdefghjkmnpqrstuvwxyz23456789"
	o := make([]byte, 12)
	for i := range o {
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(abc))))
		o[i] = abc[n.Int64()]
	}
	return string(o)
}

// learnBase: panel internet linkinden açıldığında merkezin adresini kendiliğinden öğrenir.
func (s *server) learnBase(r *http.Request) {
	h, _, _ := net.SplitHostPort(r.RemoteAddr)
	if ip := net.ParseIP(h); ip == nil || !ip.IsLoopback() || r.Header.Get("X-Forwarded-Proto") != "https" {
		return
	}
	s.setBase("https://" + r.Host)
}

func (s *server) setBase(u string) {
	b, err := parseBase(u)
	if err != nil {
		return
	}
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	if s.st.d.Base != b {
		s.st.d.Base = b
		s.st.save()
	}
}

func (s *server) base() string {
	s.st.mu.Lock()
	b := s.st.d.Base
	s.st.mu.Unlock()
	if b == "" {
		if b = publicURL(s.port); b != "" {
			s.setBase(b)
		}
	}
	return b
}

// hSetupExe herkese açık genel kurulum programı: anahtar içermez, eklemek için şifre sorar.
func (s *server) hSetupExe(w http.ResponseWriter, r *http.Request) {
	b := s.base()
	if b == "" {
		fail(w, 404, "Merkezin internet adresi yok")
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="UzakEkran-Kur.exe"`)
	writeInstaller(w, &invite{URL: b}, "")
}

func (s *server) hClientBat(w http.ResponseWriter, r *http.Request) {
	b := s.base()
	if b == "" {
		fail(w, 404, "Merkezin internet adresi yok")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="UzakEkran-Client-Kur.bat"`)
	w.Write([]byte(strings.NewReplacer("\r", "", "\n", "\r\n", "__MERKEZ__", b).Replace(clientBat)))
}

// hAddPass kurulum şifresini belirler; boş gönderilirse kaldırır.
func (s *server) hAddPass(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		s.st.mu.Lock()
		on := s.st.d.AddPass != ""
		s.st.mu.Unlock()
		reply(w, 200, map[string]any{"on": on})
		return
	}
	var q struct{ Pass string }
	if !readJSON(w, r, &q) {
		return
	}
	salt, h := "", ""
	if q.Pass != "" {
		if e := checkNewPass(q.Pass); e != "" {
			fail(w, 400, e)
			return
		}
		salt = randHex(16)
		h = hashPass(q.Pass, salt)
	}
	s.st.mu.Lock()
	s.st.d.AddSalt, s.st.d.AddPass = salt, h
	err := s.st.save()
	s.st.mu.Unlock()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}

// hJoin geçerli ekleme linkini verir; POST eski linkleri iptal edip yenisini üretir.
func (s *server) hJoin(w http.ResponseWriter, r *http.Request) {
	base := s.base()
	if base == "" {
		reply(w, 200, map[string]any{"link": ""})
		return
	}
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	code := s.st.d.Join
	v := s.st.d.Invites[sha(code)]
	if r.Method == "POST" {
		for k, o := range s.st.d.Invites {
			if o.Multi {
				delete(s.st.d.Invites, k)
			}
		}
		v = nil
	}
	if v == nil || v.URL != base || time.Until(v.Exp) < 24*time.Hour {
		code = joinCode()
		s.st.d.Join = code
		s.st.d.Invites[sha(code)] = &invite{URL: base, Exp: time.Now().Add(joinLife), Multi: true}
		if err := s.st.save(); err != nil {
			fail(w, 500, err.Error())
			return
		}
	}
	reply(w, 200, map[string]any{"link": base + "/k/" + code, "exp": s.st.d.Invites[sha(code)].Exp.Unix()})
}

// hJoinPage eklenecek bilgisayarda açılan sayfa; giriş istemez, yalnız kurulum programını verir.
func (s *server) hJoinPage(w http.ResponseWriter, r *http.Request) {
	name := "web/ekle.html"
	if v := s.findInvite(r.PathValue("code")); v == nil || !v.Multi {
		name = "web/gecersiz.html"
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(404)
	}
	b, _ := webFS.ReadFile(name)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(b)
}

func (s *server) hJoinExe(w http.ResponseWriter, r *http.Request) {
	t := r.PathValue("code")
	v := s.findInvite(t)
	if v == nil || !v.Multi {
		s.hJoinPage(w, r)
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="UzakEkran-Kur.exe"`)
	writeInstaller(w, v, t)
}

// hKur 1.2-1.3 sürümlerinde indirilmiş .bat dosyaları süreleri dolana dek çalışsın diye durur.
func (s *server) hKur(w http.ResponseWriter, r *http.Request) {
	t := r.Header.Get("X-Davet")
	v := s.findInvite(t)
	if v == nil || !v.Multi {
		fail(w, 403, "gecersiz")
		return
	}
	writeInstaller(w, v, t)
}

func writeInstaller(w http.ResponseWriter, v *invite, t string) {
	cfg, _ := json.Marshal(map[string]string{"url": v.URL, "token": t, "name": v.Name})
	var n [4]byte
	binary.BigEndian.PutUint32(n[:], uint32(len(cfg)))
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", fmt.Sprint(len(agentExe)+len(cfg)+12))
	w.Write(agentExe)
	w.Write(cfg)
	w.Write(n[:])
	w.Write([]byte("UZEKRAN1"))
}

// freePCName: st.mu tutulurken çağrılır; aynı adlı bilgisayarları ayırır.
func (s *store) freePCName(n string) string {
	if n == "" {
		n = "Bilgisayar"
	}
	used := map[string]bool{}
	for _, p := range s.d.PCs {
		used[strings.ToLower(p.Name)] = true
	}
	for i, c := 2, n; ; i++ {
		if !used[strings.ToLower(c)] {
			return c
		}
		c = fmt.Sprintf("%s (%d)", n, i)
	}
}
