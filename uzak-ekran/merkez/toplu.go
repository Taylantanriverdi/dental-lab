package main

import (
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

//go:embed tektik.bat
var batTpl string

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

func (s *server) hBulk(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Place, URL string
		Days       int
	}
	if !readJSON(w, r, &q) {
		return
	}
	base, err := parseBase(q.URL)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	t, err := s.addInvite(&invite{Place: clean(q.Place, 60), URL: base, Exp: time.Now().Add(time.Duration(min(max(q.Days, 1), 30)) * 24 * time.Hour), Multi: true})
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	reply(w, 200, map[string]any{"token": t})
}

func (s *server) hBulkInfo(w http.ResponseWriter, r *http.Request) {
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	n := 0
	for k, v := range s.st.d.Invites {
		if !v.Multi || time.Now().After(v.Exp) {
			continue
		}
		if r.Method == "POST" {
			delete(s.st.d.Invites, k)
		} else {
			n++
		}
	}
	if r.Method == "POST" {
		s.st.save()
	}
	reply(w, 200, map[string]any{"active": n})
}

func (s *server) hBulkBat(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("token")
	v := s.findInvite(t)
	if v == nil || !v.Multi {
		fail(w, 404, "Dosyanın süresi dolmuş, yeniden oluşturun")
		return
	}
	b := strings.NewReplacer("\r\n", "\r\n", "\n", "\r\n", "__MERKEZ__", v.URL, "__ANAHTAR__", t).Replace(batTpl)
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="UzakEkran-Bilgisayar-Ekle.bat"`)
	w.Write([]byte(b))
}

// hKur .bat dosyasının indirdiği kurulum programı.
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
