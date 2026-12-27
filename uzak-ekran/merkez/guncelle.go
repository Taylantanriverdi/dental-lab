package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"uzakekran/surum"
)

const updateURL = "https://raw.githubusercontent.com/Taylantanriverdi/dental-lab/main/uzak-ekran/yayin/surum.json"

var fileRE = regexp.MustCompile(`^[A-Za-z0-9._-]+\.zip$`)

type release struct {
	Version string   `json:"version"`
	File    string   `json:"file"`
	SHA256  string   `json:"sha256"` // zip içindeki exe'nin özeti
	Notes   []string `json:"notes"`
}

type updater struct {
	s      *server
	url    string
	dir    string // veri klasörü
	addr   string // yeni sürümün sınanacağı yerel adres
	srv    *http.Server
	args   []string
	relist func() error // geri dönüşte sunucuyu yeniden açar
	cl     http.Client

	run     sync.Mutex
	mu      sync.Mutex
	latest  release
	checked int64
	err     string
}

func (u *updater) get(link string, max int64) ([]byte, error) {
	r, err := u.cl.Get(link)
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("sunucu yanıtı %s", r.Status)
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, max+1))
	if err == nil && int64(len(b)) > max {
		err = errors.New("dosya beklenenden büyük")
	}
	return b, err
}

func (u *updater) loop() {
	time.Sleep(20 * time.Second)
	for {
		u.check()
		time.Sleep(30 * time.Minute)
	}
}

// check GitHub'daki sürüme bakar, yeniyse kurar.
func (u *updater) check() error {
	u.run.Lock()
	defer u.run.Unlock()
	err := u.try()
	u.mu.Lock()
	u.checked, u.err = time.Now().Unix(), ""
	if err != nil {
		u.err = err.Error()
		log.Printf("güncelleme: %v", err)
	}
	u.mu.Unlock()
	return err
}

func (u *updater) try() error {
	b, err := u.get(u.url+"?t="+fmt.Sprint(time.Now().Unix()), 1<<16)
	if err != nil {
		return fmt.Errorf("GitHub'a ulaşılamadı: %w", err)
	}
	var r release
	if json.Unmarshal(b, &r) != nil || r.Version == "" || !fileRE.MatchString(r.File) || len(r.SHA256) != 64 {
		return errors.New("sürüm bilgisi okunamadı")
	}
	u.mu.Lock()
	u.latest = r
	u.mu.Unlock()
	if !surum.Newer(r.Version, surum.V) {
		return nil
	}
	skip := filepath.Join(u.dir, "acilmayan-surum.txt")
	if b, _ := os.ReadFile(skip); string(b) == r.SHA256 {
		return fmt.Errorf("%s sürümü bu bilgisayarda açılmadı, düzeltilmiş sürüm bekleniyor", r.Version)
	}
	base, err := url.Parse(u.url)
	if err != nil {
		return err
	}
	z, err := u.get(base.ResolveReference(&url.URL{Path: r.File}).String(), 100<<20)
	if err != nil {
		return fmt.Errorf("yeni sürüm indirilemedi: %w", err)
	}
	exe, err := unzipExe(z)
	if err != nil {
		return err
	}
	if h := sha256.Sum256(exe); !strings.EqualFold(hex.EncodeToString(h[:]), r.SHA256) {
		return errors.New("indirilen dosya doğrulanamadı")
	}
	for u.s.busy() { // kontrol veya dosya aktarımı bitmeden yeniden başlama
		time.Sleep(10 * time.Second)
	}
	return u.swap(exe, r, skip)
}

func unzipExe(z []byte) ([]byte, error) {
	a, err := zip.NewReader(bytes.NewReader(z), int64(len(z)))
	if err != nil {
		return nil, err
	}
	for _, f := range a.File {
		if f.Name == "UzakEkran-Merkez.exe" {
			r, err := f.Open()
			if err != nil {
				return nil, err
			}
			defer r.Close()
			return io.ReadAll(io.LimitReader(r, 200<<20))
		}
	}
	return nil, errors.New("pakette program yok")
}

// swap: eski süreç, yenisi yanıt verene kadar yaşar; yanıt gelmezse her şeyi geri alır.
func (u *updater) swap(data []byte, r release, skip string) error {
	me, err := os.Executable()
	if err != nil {
		return err
	}
	fresh, old := me+".yeni", me+".eski"
	if err = os.WriteFile(fresh, data, 0o755); err != nil {
		return err
	}
	os.Remove(old)
	if err = os.Rename(me, old); err != nil {
		os.Remove(fresh)
		return err
	}
	if err = os.Rename(fresh, me); err != nil {
		os.Rename(old, me)
		return err
	}
	log.Printf("güncelleme: %s -> %s", surum.V, r.Version)
	ctx, stop := context.WithTimeout(context.Background(), 2*time.Second)
	u.srv.Shutdown(ctx)
	stop()
	u.srv.Close()
	c := exec.Command(me, append([]string{"-sessiz", "-bekle"}, u.args...)...)
	if err = c.Start(); err == nil {
		dead := make(chan struct{})
		go func() { c.Wait(); close(dead) }()
		for end := time.Now().Add(40 * time.Second); time.Now().Before(end); {
			if b, e := u.get(u.addr+"api/version", 1<<12); e == nil && strings.Contains(string(b), `"`+r.Version+`"`) {
				u.s.quit()
				os.Exit(0)
			}
			select {
			case <-dead:
				end = time.Now()
			case <-time.After(500 * time.Millisecond):
			}
		}
		c.Process.Kill()
		<-dead
	}
	os.Remove(me)
	if e := os.Rename(old, me); e != nil {
		log.Printf("geri alma: %v", e)
	}
	os.WriteFile(skip, []byte(r.SHA256), 0o600)
	if e := u.relist(); e != nil {
		fatal("Merkez yeniden açılamadı: " + e.Error())
	}
	return fmt.Errorf("%s sürümü açılmadı, %s ile devam ediliyor", r.Version, surum.V)
}

func (s *server) busy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.xfers) > 0 {
		return true
	}
	for _, a := range s.agents {
		a.mu.Lock()
		n := len(a.views)
		a.mu.Unlock()
		if n > 0 {
			return true
		}
	}
	return false
}

func (s *server) hUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		s.up.mu.Lock()
		recent := time.Now().Unix()-s.up.checked < 10
		s.up.mu.Unlock()
		if !recent {
			go s.up.check()
			for i := 0; i < 20; i++ { // kısa süre bekle, kurulum uzarsa panel zaten yeniden bağlanır
				time.Sleep(500 * time.Millisecond)
				s.up.mu.Lock()
				done := time.Now().Unix()-s.up.checked < 10
				s.up.mu.Unlock()
				if done {
					break
				}
			}
		}
	}
	s.up.mu.Lock()
	defer s.up.mu.Unlock()
	reply(w, 200, map[string]any{"version": surum.V, "latest": s.up.latest.Version, "notes": s.up.latest.Notes, "checked": s.up.checked, "msg": s.up.err})
}

// ---- ajanların güncellenmesi: yalnız kendi merkezlerinden ----

var agentSum = sync.OnceValue(func() string { h := sha256.Sum256(agentExe); return hex.EncodeToString(h[:]) })

func (s *server) hAgentExe(w http.ResponseWriter, r *http.Request) {
	if s.agentAuth(r) == "" {
		fail(w, 401, "Tanınmayan bilgisayar")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", fmt.Sprint(len(agentExe)))
	w.Write(agentExe)
}

func (a *agent) offer() {
	a.mu.Lock()
	v := a.ver
	a.mu.Unlock()
	if v != "" && v != surum.V {
		a.json(map[string]any{"t": "update", "v": surum.V, "sha": agentSum()})
	}
}

func (s *server) offerLoop() {
	for range time.Tick(5 * time.Minute) {
		s.mu.Lock()
		for _, a := range s.agents {
			a.offer()
		}
		s.mu.Unlock()
	}
}
