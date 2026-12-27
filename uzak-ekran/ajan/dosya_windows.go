package main

import (
	"archive/zip"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	pDrives    = kern.NewProc("GetLogicalDrives")
	pOpenClip  = user32.NewProc("OpenClipboard")
	pCloseClip = user32.NewProc("CloseClipboard")
	pEmptyClip = user32.NewProc("EmptyClipboard")
	pGetClip   = user32.NewProc("GetClipboardData")
	pSetClip   = user32.NewProc("SetClipboardData")
	pAlloc     = kern.NewProc("GlobalAlloc")
	pFree      = kern.NewProc("GlobalFree")
	pLock      = kern.NewProc("GlobalLock")
	pUnlock    = kern.NewProc("GlobalUnlock")
	pLockWS    = user32.NewProc("LockWorkStation")
)

type entry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Dir  bool   `json:"dir"`
	Size int64  `json:"size"`
	Time int64  `json:"time"`
}

func list(p string) (any, error) {
	var out []entry
	if p == "" {
		h, _ := os.UserHomeDir()
		for _, n := range [][2]string{{"Masaüstü", "Desktop"}, {"Belgeler", "Documents"}, {"İndirilenler", "Downloads"}} {
			for _, base := range []string{filepath.Join(h, "OneDrive"), h} {
				d := filepath.Join(base, n[1])
				if st, e := os.Stat(d); e == nil && st.IsDir() {
					out = append(out, entry{Name: n[0], Path: d, Dir: true})
					break
				}
			}
		}
		m, _, _ := pDrives.Call()
		for i := 0; i < 26; i++ {
			if m>>i&1 == 1 {
				d := string(rune('A'+i)) + `:\`
				out = append(out, entry{Name: d, Path: d, Dir: true})
			}
		}
		return map[string]any{"path": "", "items": out}, nil
	}
	p = filepath.Clean(p)
	es, err := os.ReadDir(p)
	if err != nil {
		return nil, trErr(err)
	}
	for _, e := range es {
		x := entry{Name: e.Name(), Path: filepath.Join(p, e.Name()), Dir: e.IsDir()}
		if i, er := e.Info(); er == nil {
			x.Size, x.Time = i.Size(), i.ModTime().Unix()
		}
		out = append(out, x)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Dir != out[j].Dir {
			return out[i].Dir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	total := len(out)
	if total > 5000 {
		out = out[:5000]
	}
	up := filepath.Dir(p)
	if up == p {
		up = ""
	}
	return map[string]any{"path": p, "up": up, "items": out, "total": total}, nil
}

func trErr(err error) error {
	switch {
	case errors.Is(err, os.ErrPermission):
		return errors.New("Bu klasöre erişim izni yok")
	case errors.Is(err, os.ErrNotExist):
		return errors.New("Dosya veya klasör bulunamadı")
	case errors.Is(err, os.ErrExist):
		return errors.New("Bu adda bir öğe zaten var")
	}
	return err
}

func badName(n string) bool {
	return n == "" || n == "." || n == ".." || strings.ContainsAny(n, `\/:*?"<>|`)
}

func (g *app) xferReq(method, id string, body io.Reader) *http.Request {
	r, _ := http.NewRequest(method, g.cfg.URL+"/agent/xfer?id="+url.QueryEscape(id), body)
	r.Header.Set("X-Agent-Id", g.cfg.ID)
	r.Header.Set("Authorization", "Bearer "+g.cfg.Key)
	return r
}

// sendFile dosyayı (klasörse .zip olarak) merkeze akıtır.
func (g *app) sendFile(p, id string) error {
	st, err := os.Stat(p)
	if err != nil {
		return trErr(err)
	}
	if st.IsDir() {
		pr, pw := io.Pipe()
		g.moving.Add(1)
		go func() { pw.CloseWithError(zipDir(p, pw)) }()
		r := g.xferReq("POST", id, pr)
		n := filepath.Base(p)
		if filepath.Dir(p) == p {
			n = "Disk-" + p[:1]
		}
		r.Header.Set("X-Name", url.QueryEscape(n+".zip"))
		go func() {
			defer g.moving.Add(-1)
			if res, e := g.http.Do(r); e == nil {
				res.Body.Close()
			}
			pr.Close()
		}()
		return nil
	}
	f, err := os.Open(p)
	if err != nil {
		return trErr(err)
	}
	r := g.xferReq("POST", id, io.LimitReader(f, st.Size()))
	r.ContentLength = st.Size()
	if st.Size() == 0 {
		r.Body = http.NoBody
	}
	r.Header.Set("X-Name", url.QueryEscape(filepath.Base(p)))
	g.moving.Add(1)
	go func() {
		defer g.moving.Add(-1)
		defer f.Close()
		if res, e := g.http.Do(r); e == nil {
			res.Body.Close()
		}
	}()
	return nil
}

func zipDir(root string, w io.Writer) error {
	z := zip.NewWriter(w)
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return nil // okunamayan klasörler ve bağlantılar atlanır
		}
		f, e := os.Open(p)
		if e != nil {
			return nil
		}
		defer f.Close()
		rel, _ := filepath.Rel(root, p)
		h := &zip.FileHeader{Name: filepath.ToSlash(rel), Method: zip.Deflate}
		if i, e := d.Info(); e == nil {
			h.Modified = i.ModTime()
		}
		o, e := z.CreateHeader(h)
		if e != nil {
			return e
		}
		_, e = io.Copy(o, f)
		return e
	})
	if err != nil {
		return err
	}
	return z.Close()
}

func freeName(dir, n string) string {
	p := filepath.Join(dir, n)
	ext := filepath.Ext(n)
	for i := 2; ; i++ {
		if _, e := os.Lstat(p); e != nil {
			return p
		}
		p = filepath.Join(dir, strings.TrimSuffix(n, ext)+" ("+strconv.Itoa(i)+")"+ext)
	}
}

// recvFile dosyayı önce .yukleniyor olarak yazar; var olan dosyanın üzerine asla yazmaz.
func (g *app) recvFile(dir, name, id string) error {
	if badName(name) {
		return errors.New("Geçersiz dosya adı")
	}
	if st, e := os.Stat(dir); e != nil || !st.IsDir() {
		return errors.New("Önce bir klasör açın")
	}
	f, err := os.CreateTemp(dir, "*.yukleniyor")
	if err != nil {
		return trErr(err)
	}
	g.moving.Add(1)
	go func() {
		defer g.moving.Add(-1)
		err := func() error {
			defer f.Close()
			res, e := g.http.Do(g.xferReq("GET", id, nil))
			if e != nil {
				return e
			}
			defer res.Body.Close()
			if res.StatusCode != 200 {
				return errors.New("aktarım reddedildi")
			}
			n, e := io.Copy(f, res.Body)
			if e == nil && res.ContentLength >= 0 && n != res.ContentLength {
				e = io.ErrUnexpectedEOF
			}
			return e
		}()
		if err == nil {
			err = os.Rename(f.Name(), freeName(dir, name))
		}
		m := map[string]any{"ok": true}
		if err != nil {
			os.Remove(f.Name())
			m = map[string]any{"error": "Kaydedilemedi: " + trErr(err).Error()}
		}
		g.sendJSON(map[string]any{"t": "r", "rid": id, "m": m})
	}()
	return nil
}

func openClip() bool {
	for i := 0; i < 10; i++ {
		if r, _, _ := pOpenClip.Call(0); r != 0 {
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

func clipGet() (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if !openClip() {
		return "", errors.New("Pano şu an meşgul")
	}
	defer pCloseClip.Call()
	h, _, _ := pGetClip.Call(13)
	if h == 0 {
		return "", nil
	}
	p, _, _ := pLock.Call(h)
	if p == 0 {
		return "", nil
	}
	defer pUnlock.Call(h)
	var u []uint16
	for q := *(*unsafe.Pointer)(unsafe.Pointer(&p)); len(u) < 1<<20; q = unsafe.Add(q, 2) {
		c := *(*uint16)(q)
		if c == 0 {
			break
		}
		u = append(u, c)
	}
	return syscall.UTF16ToString(u), nil
}

func clipSet(s string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	u, err := syscall.UTF16FromString(strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\n", "\r\n"))
	if err != nil {
		return err
	}
	if !openClip() {
		return errors.New("Pano şu an meşgul")
	}
	defer pCloseClip.Call()
	pEmptyClip.Call()
	h, _, _ := pAlloc.Call(2, uintptr(len(u)*2))
	p, _, _ := pLock.Call(h)
	if p == 0 {
		return errors.New("Pano yazılamadı")
	}
	copy(unsafe.Slice((*uint16)(*(*unsafe.Pointer)(unsafe.Pointer(&p))), len(u)), u)
	pUnlock.Call(h)
	if r, _, _ := pSetClip.Call(13, h); r == 0 {
		pFree.Call(h)
		return errors.New("Pano yazılamadı")
	}
	return nil
}
