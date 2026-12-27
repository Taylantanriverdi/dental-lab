// Package tepsi: bildirim alanı simgesi (yalnız Windows API, dış kütüphane yok).
package tepsi

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	user  = syscall.NewLazyDLL("user32.dll")
	shell = syscall.NewLazyDLL("shell32.dll")
	kern  = syscall.NewLazyDLL("kernel32.dll")

	pMsgBox     = user.NewProc("MessageBoxW")
	pRegClass   = user.NewProc("RegisterClassExW")
	pCreateWin  = user.NewProc("CreateWindowExW")
	pDefProc    = user.NewProc("DefWindowProcW")
	pGetMsg     = user.NewProc("GetMessageW")
	pTranslate  = user.NewProc("TranslateMessage")
	pDispatch   = user.NewProc("DispatchMessageW")
	pPost       = user.NewProc("PostMessageW")
	pRegMsg     = user.NewProc("RegisterWindowMessageW")
	pMakeIcon   = user.NewProc("CreateIconFromResourceEx")
	pFreeIcon   = user.NewProc("DestroyIcon")
	pPopup      = user.NewProc("CreatePopupMenu")
	pAppend     = user.NewProc("AppendMenuW")
	pTrack      = user.NewProc("TrackPopupMenu")
	pFreeMenu   = user.NewProc("DestroyMenu")
	pCursor     = user.NewProc("GetCursorPos")
	pForeground = user.NewProc("SetForegroundWindow")
	pNotify     = shell.NewProc("Shell_NotifyIconW")
	pExec       = shell.NewProc("ShellExecuteW")
	pModule     = kern.NewProc("GetModuleHandleW")
)

type Item struct {
	Text    string
	Checked bool
	Off     bool
	Do      func()
}

var (
	Green = color.RGBA{58, 190, 120, 255}
	Red   = color.RGBA{232, 72, 60, 255}
	Grey  = color.RGBA{140, 146, 150, 255}
)

type Tray struct {
	Tip     string
	Color   color.RGBA
	Menu    func() []Item
	OnClick func()

	mu    sync.Mutex
	hwnd  uintptr
	icon  uintptr
	added bool
}

type nid struct {
	Size       uint32
	Wnd        uintptr
	ID         uint32
	Flags      uint32
	Callback   uint32
	Icon       uintptr
	Tip        [128]uint16
	State      uint32
	StateMask  uint32
	Info       [256]uint16
	Version    uint32
	InfoTitle  [64]uint16
	InfoFlags  uint32
	GUID       [16]byte
	BalloonIco uintptr
}

func w(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }
func put(d []uint16, s string) {
	u, _ := syscall.UTF16FromString(s)
	if len(u) > len(d) {
		u = u[:len(d)]
		u[len(u)-1] = 0
	}
	copy(d, u)
}

// Message: 0x24 = Evet/Hayır sorusu (6 = Evet), 0x40 bilgi, 0x10 hata.
func Message(title, text string, flags uintptr) int {
	r, _, _ := pMsgBox.Call(0, uintptr(unsafe.Pointer(w(text))), uintptr(unsafe.Pointer(w(title))), flags|0x10000|0x40000)
	return int(r)
}
func Open(u string) {
	pExec.Call(0, uintptr(unsafe.Pointer(w("open"))), uintptr(unsafe.Pointer(w(u))), 0, 0, 1)
}

// Run programı başlatır; bulunamazsa false döner.
func Run(exe, args string) bool {
	r, _, _ := pExec.Call(0, uintptr(unsafe.Pointer(w("open"))), uintptr(unsafe.Pointer(w(exe))), uintptr(unsafe.Pointer(w(args))), 0, 1)
	return r > 32
}

func makeIcon(c color.RGBA) uintptr {
	m := image.NewNRGBA(image.Rect(0, 0, 32, 32))
	fill := func(x0, y0, x1, y1 int, c color.RGBA) {
		for y := y0; y < y1; y++ {
			for x := x0; x < x1; x++ {
				m.Set(x, y, c)
			}
		}
	}
	white := color.RGBA{240, 243, 241, 255}
	fill(1, 3, 31, 25, white)
	fill(4, 6, 28, 22, c)
	fill(13, 25, 19, 28, white)
	fill(8, 28, 24, 30, white)
	var b bytes.Buffer
	png.Encode(&b, m)
	h, _, _ := pMakeIcon.Call(uintptr(unsafe.Pointer(&b.Bytes()[0])), uintptr(b.Len()), 1, 0x30000, 32, 32, 0)
	return h
}

func (t *Tray) notify(op uintptr, f func(*nid)) bool {
	n := nid{Wnd: t.hwnd, ID: 1, Flags: 1 | 2 | 4, Callback: 0x8001, Icon: t.icon}
	n.Size = uint32(unsafe.Sizeof(n))
	put(n.Tip[:], t.Tip)
	if f != nil {
		f(&n)
	}
	r, _, _ := pNotify.Call(op, uintptr(unsafe.Pointer(&n)))
	return r != 0
}

func (t *Tray) add() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.added = t.notify(0, nil)
	return t.added
}

// Update simge rengini ve ipucunu değiştirir.
func (t *Tray) Update(c color.RGBA, tip string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if c != t.Color && t.hwnd != 0 {
		old := t.icon
		t.icon = makeIcon(c)
		defer pFreeIcon.Call(old)
	}
	t.Color, t.Tip = c, tip
	if t.added {
		t.notify(1, nil)
	}
}

func (t *Tray) Balloon(title, text string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.added {
		t.notify(1, func(n *nid) {
			n.Flags |= 0x10
			put(n.Info[:], text)
			put(n.InfoTitle[:], title)
			n.InfoFlags = 1
		})
	}
}

func (t *Tray) Quit() { t.mu.Lock(); t.notify(2, nil); t.added = false; t.mu.Unlock() }

func (t *Tray) popup() {
	items := t.Menu()
	h, _, _ := pPopup.Call()
	defer pFreeMenu.Call(h)
	for i, it := range items {
		if it.Text == "" {
			pAppend.Call(h, 0x800, 0, 0)
			continue
		}
		fl := uintptr(0)
		if it.Checked {
			fl |= 8
		}
		if it.Off {
			fl |= 1
		}
		pAppend.Call(h, fl, uintptr(i+1), uintptr(unsafe.Pointer(w(it.Text))))
	}
	var p struct{ X, Y int32 }
	pCursor.Call(uintptr(unsafe.Pointer(&p)))
	pForeground.Call(t.hwnd)
	r, _, _ := pTrack.Call(h, 0x100|0x2, uintptr(p.X), uintptr(p.Y), 0, t.hwnd, 0)
	pPost.Call(t.hwnd, 0, 0, 0)
	if i := int(r) - 1; i >= 0 && i < len(items) && items[i].Do != nil {
		go items[i].Do()
	}
}

// Run mesaj döngüsünü çalıştırır, dönmez.
func (t *Tray) Run() {
	runtime.LockOSThread()
	inst, _, _ := pModule.Call(0)
	created, _, _ := pRegMsg.Call(uintptr(unsafe.Pointer(w("TaskbarCreated"))))
	proc := syscall.NewCallback(func(h, m, wp, lp uintptr) uintptr {
		switch {
		case m == 0x8001 && lp&0xffff == 0x205:
			t.popup()
			return 0
		case m == 0x8001 && lp&0xffff == 0x202:
			if t.OnClick != nil {
				go t.OnClick()
			} else {
				t.popup()
			}
			return 0
		case m == created && created != 0:
			t.add()
			return 0
		}
		r, _, _ := pDefProc.Call(h, m, wp, lp)
		return r
	})
	type wc struct {
		Size, Style               uint32
		Proc                      uintptr
		ClsExtra, WndExtra        int32
		Inst, Icon, Cursor, Brush uintptr
		Menu, Class               *uint16
		IconSm                    uintptr
	}
	c := wc{Proc: proc, Inst: inst, Class: w("UzakEkranTepsi")}
	c.Size = uint32(unsafe.Sizeof(c))
	pRegClass.Call(uintptr(unsafe.Pointer(&c)))
	h, _, _ := pCreateWin.Call(0, uintptr(unsafe.Pointer(c.Class)), uintptr(unsafe.Pointer(w("Uzak Ekran"))), 0, 0, 0, 0, 0, 0, 0, inst, 0)
	t.mu.Lock()
	t.hwnd, t.icon = h, makeIcon(t.Color)
	t.mu.Unlock()
	go func() { // oturum açılışında görev çubuğu henüz hazır olmayabilir
		for i := 0; i < 60 && !t.add(); i++ {
			time.Sleep(2 * time.Second)
		}
	}()
	var m struct {
		Wnd     uintptr
		Msg     uint32
		W, L    uintptr
		Time    uint32
		X, Y    int32
		Private uint32
	}
	for {
		r, _, _ := pGetMsg.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		pTranslate.Call(uintptr(unsafe.Pointer(&m)))
		pDispatch.Call(uintptr(unsafe.Pointer(&m)))
	}
}
