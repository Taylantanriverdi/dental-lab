package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	pMakeEvent = kern.NewProc("CreateEventW")
	pSetEvent  = kern.NewProc("SetEvent")
	pReset     = kern.NewProc("ResetEvent")
)

func okEvent() uintptr {
	h, _, _ := pMakeEvent.Call(0, 1, 0, uintptr(unsafe.Pointer(u16("UzakEkranAjanSaglam"))))
	return h
}

// healthy: merkeze bağlanabildiğini, güncellemeyi başlatan eski sürece bildirir.
func healthy() {
	h := okEvent()
	pSetEvent.Call(h)
	syscall.CloseHandle(syscall.Handle(h))
}

func (g *app) update(sha string) {
	if !g.upRun.CompareAndSwap(false, true) {
		return
	}
	defer g.upRun.Store(false)
	if sha == g.badSha || len(sha) != 64 {
		return
	}
	if err := g.doUpdate(sha); err != nil {
		log.Printf("güncelleme: %v", err)
	}
}

func (g *app) idle() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.views) == 0 && g.moving.Load() == 0
}

func (g *app) doUpdate(sha string) error {
	r, _ := http.NewRequest("GET", g.cfg.URL+"/agent/program", nil)
	r.Header.Set("X-Agent-Id", g.cfg.ID)
	r.Header.Set("Authorization", "Bearer "+g.cfg.Key)
	res, err := (&http.Client{Timeout: 10 * time.Minute}).Do(r)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New(res.Status)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, 100<<20))
	if err != nil {
		return err
	}
	if h := sha256.Sum256(b); !strings.EqualFold(hex.EncodeToString(h[:]), sha) {
		return errors.New("indirilen program doğrulanamadı")
	}
	me, err := os.Executable()
	if err != nil {
		return err
	}
	fresh, old := me+".yeni", me+".eski"
	if err = os.WriteFile(fresh, b, 0o755); err != nil {
		return err
	}
	for !g.idle() { // kontrol veya aktarım sürüyorsa bitmesini bekle
		time.Sleep(5 * time.Second)
	}
	os.Remove(old)
	if err = os.Rename(me, old); err != nil {
		return err
	}
	if err = os.Rename(fresh, me); err != nil {
		os.Rename(old, me)
		return err
	}
	ev := okEvent()
	defer syscall.CloseHandle(syscall.Handle(ev))
	g.mu.Lock()
	g.hold = true
	ws := g.ws
	paused := g.paused
	g.mu.Unlock()
	if ws != nil {
		ws.Close()
	}
	for i := 0; i < 20; i++ { // eski bağlantı döngüsü dursun ki olayı yalnız yeni süreç kursun
		g.mu.Lock()
		n := g.ws
		g.mu.Unlock()
		if n == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	pReset.Call(ev)
	syscall.CloseHandle(syscall.Handle(mutex))
	args := []string{"--guncellendi"}
	if paused {
		args = append(args, "--duraklat")
	}
	c := exec.Command(me, args...)
	if err = c.Start(); err == nil {
		// Yeni sürüm 90 saniyede merkeze bağlanamazsa eskisine dönülür.
		if w, _ := syscall.WaitForSingleObject(syscall.Handle(ev), 90000); w == 0 {
			g.tray.Quit()
			os.Exit(0)
		}
		c.Process.Kill()
		c.Wait()
		err = errors.New("yeni sürüm bağlanamadı, eskisiyle devam ediliyor")
	}
	os.Remove(me)
	if e := os.Rename(old, me); e != nil {
		log.Printf("geri alma: %v", e)
	}
	single(true)
	g.badSha = sha
	time.AfterFunc(6*time.Hour, func() { g.badSha = "" })
	g.mu.Lock()
	g.hold = false
	g.mu.Unlock()
	return err
}
