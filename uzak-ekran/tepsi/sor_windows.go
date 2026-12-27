package tepsi

import (
	"runtime"
	"syscall"
	"unsafe"
)

var (
	gdi        = syscall.NewLazyDLL("gdi32.dll")
	pFont      = gdi.NewProc("CreateFontW")
	pDelObj    = gdi.NewProc("DeleteObject")
	pSendMsg   = user.NewProc("SendMessageW")
	pGetText   = user.NewProc("GetWindowTextW")
	pIsDlg     = user.NewProc("IsDialogMessageW")
	pSetFocus  = user.NewProc("SetFocus")
	pDestroy   = user.NewProc("DestroyWindow")
	pMetric    = user.NewProc("GetSystemMetrics")
	pLoadCur   = user.NewProc("LoadCursorW")
	pAdjust    = user.NewProc("AdjustWindowRectEx")
	pSysDPI    = user.NewProc("GetDpiForSystem")
	askProc    uintptr
	askResult  int
	askClassOK bool
)

type wndClass struct {
	Size, Style               uint32
	Proc                      uintptr
	ClsExtra, WndExtra        int32
	Inst, Icon, Cursor, Brush uintptr
	Menu, Class               *uint16
	IconSm                    uintptr
}

// Ask ad ve şifre soran küçük pencereyi açar; vazgeçilirse ok=false döner.
func Ask(title, text, errText, name string) (string, string, bool) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	inst, _, _ := pModule.Call(0)
	cls := w("UzakEkranSor")
	if !askClassOK {
		askProc = syscall.NewCallback(func(h, m, wp, lp uintptr) uintptr {
			switch m {
			case 0x111: // WM_COMMAND
				if id := wp & 0xffff; id == 1 || id == 2 {
					askResult = int(id)
					return 0
				}
			case 0x10: // WM_CLOSE
				askResult = 2
				return 0
			}
			r, _, _ := pDefProc.Call(h, m, wp, lp)
			return r
		})
		cur, _, _ := pLoadCur.Call(0, 32512)
		c := wndClass{Proc: askProc, Inst: inst, Class: cls, Brush: 16, Cursor: cur}
		c.Size = uint32(unsafe.Sizeof(c))
		pRegClass.Call(uintptr(unsafe.Pointer(&c)))
		askClassOK = true
	}
	dpi := 96
	if pSysDPI.Find() == nil {
		if d, _, _ := pSysDPI.Call(); d >= 96 {
			dpi = int(d)
		}
	}
	px := func(n int) uintptr { return uintptr(n * dpi / 96) }
	const W, H = 400, 326
	rc := [4]int32{0, 0, int32(px(W)), int32(px(H))}
	const style = 0x00C80000 // başlık + kapat düğmesi
	pAdjust.Call(uintptr(unsafe.Pointer(&rc)), style, 0, 8)
	ww, wh := rc[2]-rc[0], rc[3]-rc[1]
	sw, _, _ := pMetric.Call(0)
	sh, _, _ := pMetric.Call(1)
	win, _, _ := pCreateWin.Call(8, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(w(title))), style,
		uintptr((int32(sw)-ww)/2), uintptr((int32(sh)-wh)/2), uintptr(ww), uintptr(wh), 0, 0, inst, 0)
	font := func(size, weight int) uintptr {
		f, _, _ := pFont.Call(uintptr(-int32(px(size))), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(w("Segoe UI"))))
		return f
	}
	normal, bold := font(15, 400), font(15, 600)
	defer pDelObj.Call(normal)
	defer pDelObj.Call(bold)
	add := func(class, t string, st uintptr, x, y, cw, ch int, id, f uintptr, ex uintptr) uintptr {
		h, _, _ := pCreateWin.Call(ex, uintptr(unsafe.Pointer(w(class))), uintptr(unsafe.Pointer(w(t))), 0x50000000|st, px(x), px(y), px(cw), px(ch), win, id, inst, 0)
		pSendMsg.Call(h, 0x30, f, 1)
		return h
	}
	add("STATIC", text, 0, 20, 16, 360, 64, 0, normal, 0)
	add("STATIC", "Bilgisayarın adı", 0, 20, 88, 360, 20, 0, bold, 0)
	eName := add("EDIT", name, 0x10080, 20, 110, 360, 28, 10, normal, 0x200)
	add("STATIC", "Yönetici şifresi", 0, 20, 150, 360, 20, 0, bold, 0)
	ePass := add("EDIT", "", 0x100A0, 20, 172, 360, 28, 11, normal, 0x200)
	add("STATIC", errText, 0, 20, 208, 360, 58, 0, bold, 0)
	add("BUTTON", "Ekle", 0x10001, 166, 276, 104, 34, 1, bold, 0)
	add("BUTTON", "Vazgeç", 0x10000, 276, 276, 104, 34, 2, normal, 0)
	pSendMsg.Call(eName, 0xC5, 60, 0)
	pSendMsg.Call(ePass, 0xC5, 200, 0)
	show := user.NewProc("ShowWindow")
	show.Call(win, 5)
	pForeground.Call(win)
	if errText != "" {
		pSetFocus.Call(ePass)
	} else {
		pSetFocus.Call(eName)
		pSendMsg.Call(eName, 0xB1, 0, ^uintptr(0))
	}
	askResult = 0
	var m struct {
		Wnd     uintptr
		Msg     uint32
		W, L    uintptr
		Time    uint32
		X, Y    int32
		Private uint32
	}
	for askResult == 0 {
		if r, _, _ := pGetMsg.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0); int32(r) <= 0 {
			break
		}
		if r, _, _ := pIsDlg.Call(win, uintptr(unsafe.Pointer(&m))); r == 0 {
			pTranslate.Call(uintptr(unsafe.Pointer(&m)))
			pDispatch.Call(uintptr(unsafe.Pointer(&m)))
		}
	}
	get := func(h uintptr) string {
		var b [256]uint16
		pGetText.Call(h, uintptr(unsafe.Pointer(&b[0])), 256)
		return syscall.UTF16ToString(b[:])
	}
	n, p := get(eName), get(ePass)
	pDestroy.Call(win)
	return n, p, askResult == 1
}
