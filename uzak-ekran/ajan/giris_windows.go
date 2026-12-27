package main

import (
	"math"
	"strings"
	"sync"
	"unicode"
	"unicode/utf16"
	"unsafe"
)

var (
	pSend     = user32.NewProc("SendInput")
	pScanEx   = user32.NewProc("VkKeyScanExW")
	pMapVK    = user32.NewProc("MapVirtualKeyW")
	pFore     = user32.NewProc("GetForegroundWindow")
	pWinTh    = user32.NewProc("GetWindowThreadProcessId")
	pLayout   = user32.NewProc("GetKeyboardLayout")
	pKeyState = user32.NewProc("GetKeyState")
)

// INPUT yapısının 64 bit yerleşimi (40 bayt).
type mouseIn struct {
	Type   uint32
	_      uint32
	DX, DY int32
	Data   int32
	Flags  uint32
	Time   uint32
	_      uint32
	Extra  uintptr
}
type keyIn struct {
	Type     uint32
	_        uint32
	VK, Scan uint16
	Flags    uint32
	Time     uint32
	_        uint32
	Extra    uintptr
	_        [8]byte
}

func sendMouse(flags uint32, x, y, data int32) {
	i := mouseIn{Flags: flags, DX: x, DY: y, Data: data}
	pSend.Call(1, uintptr(unsafe.Pointer(&i)), unsafe.Sizeof(i))
}
func sendKey(vk, scan uint16, flags uint32) {
	i := keyIn{Type: 1, VK: vk, Scan: scan, Flags: flags}
	pSend.Call(1, uintptr(unsafe.Pointer(&i)), unsafe.Sizeof(i))
}

var codeVK = map[string]uint16{
	"Enter": 13, "Escape": 27, "Backspace": 8, "Tab": 9, "Space": 32,
	"ArrowLeft": 0x125, "ArrowUp": 0x126, "ArrowRight": 0x127, "ArrowDown": 0x128,
	"Insert": 0x12D, "Delete": 0x12E, "Home": 0x124, "End": 0x123, "PageUp": 0x121, "PageDown": 0x122,
	"ShiftLeft": 0xA0, "ShiftRight": 0xA1, "ControlLeft": 0xA2, "ControlRight": 0x1A3, "AltLeft": 0xA4,
	"MetaLeft": 0x15B, "MetaRight": 0x15C, "ContextMenu": 0x15D, "PrintScreen": 0x12C, "Pause": 0x13,
	"NumpadAdd": 0x6B, "NumpadSubtract": 0x6D, "NumpadMultiply": 0x6A, "NumpadDivide": 0x16F, "NumpadDecimal": 0x6E, "NumpadEnter": 0x10D,
	"F1": 0x70, "F2": 0x71, "F3": 0x72, "F4": 0x73, "F5": 0x74, "F6": 0x75, "F7": 0x76, "F8": 0x77, "F9": 0x78, "F10": 0x79, "F11": 0x7A, "F12": 0x7B,
}

func isMod(vk uint16) bool {
	switch vk & 0xff {
	case 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0x5B, 0x5C:
		return vk != 0x5B && vk != 0x5C
	}
	return false
}

// input bir kontrol oturumunun basılı tuttuğu tuşları izler, oturum bitince hepsini bırakır.
type input struct {
	mu      sync.Mutex
	keys    map[string]uint16 // tarayıcı kodu -> VK (0x100 = genişletilmiş tuş)
	buttons [3]bool
	wheel   float64
}

func press(vk uint16, down bool) {
	f := uint32(0)
	if vk&0x100 != 0 {
		f |= 1
	}
	if !down {
		f |= 2
	}
	sc, _, _ := pMapVK.Call(uintptr(vk&0xff), 0)
	sendKey(vk&0xff, uint16(sc), f)
}

func (in *input) has(vks ...uint16) bool {
	for _, v := range in.keys {
		for _, w := range vks {
			if v == w {
				return true
			}
		}
	}
	return false
}

func typeText(s string) {
	for _, r := range s {
		if r == '\r' {
			continue
		}
		if r == '\n' {
			press(13, true)
			press(13, false)
			continue
		}
		for _, u := range utf16.Encode([]rune{r}) {
			sendKey(0, u, 4)
			sendKey(0, u, 6)
		}
	}
}

func scan(r rune) (vk uint16, shift int, ok bool) {
	w, _, _ := pFore.Call()
	th, _, _ := pWinTh.Call(w, 0)
	hkl, _, _ := pLayout.Call(th)
	v, _, _ := pScanEx.Call(uintptr(uint16(r)), hkl)
	if uint16(v) == 0xffff || r > 0xffff {
		return 0, 0, false
	}
	return uint16(v & 0xff), int(v>>8) & 0xff, true
}

func (in *input) key(code, key string, down bool) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if !down {
		if vk, ok := in.keys[code]; ok {
			delete(in.keys, code)
			press(vk, false)
		}
		return
	}
	if vk, ok := in.keys[code]; ok { // basılı tutma tekrarı
		if !isMod(vk) {
			press(vk, true)
		}
		return
	}
	vk := codeVK[code]
	if vk == 0 && strings.HasPrefix(code, "Numpad") && len(code) == 7 {
		vk = 0x60 + uint16(code[6]-'0')
	}
	rs := []rune(key)
	if vk == 0 && len(rs) == 1 {
		r := rs[0]
		cmd := in.has(0xA2, 0x1A3, 0xA4, 0x15B, 0x15C)
		v, sh, ok := scan(r)
		if cmd {
			// Ctrl+C gibi kısayollar: karakter yerine tuşun kendisi basılır.
			if ok && sh&6 == 0 {
				vk = v
			} else if len(code) == 4 && strings.HasPrefix(code, "Key") {
				vk = uint16(code[3])
			} else if len(code) == 6 && strings.HasPrefix(code, "Digit") {
				vk = uint16(code[5])
			}
		} else {
			held := in.has(0xA0, 0xA1)
			caps, _, _ := pKeyState.Call(0x14)
			if ok && sh&6 == 0 && (sh&1 != 0) == held && !(caps&1 != 0 && unicode.IsLetter(r)) {
				vk = v
			} else {
				typeText(key)
				return
			}
		}
	}
	if vk == 0 {
		return
	}
	in.keys[code] = vk
	press(vk, true)
}

// text AltGr ile yazılan (@, €, #...) ve yapıştırılan karakterler içindir.
func (in *input) text(s string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	for c, vk := range in.keys {
		if isMod(vk) {
			press(vk, false)
			delete(in.keys, c)
		}
	}
	typeText(s)
}

func (in *input) move(m rect, x, y float64) {
	if math.IsNaN(x) || math.IsNaN(y) {
		return
	}
	x, y = min(max(x, 0), 1), min(max(y, 0), 1)
	vx, _, _ := pMetrics.Call(76)
	vy, _, _ := pMetrics.Call(77)
	vw, _, _ := pMetrics.Call(78)
	vh, _, _ := pMetrics.Call(79)
	px := float64(m.L) + math.Min(x*float64(m.w()), float64(m.w()-1)) - float64(int32(vx))
	py := float64(m.T) + math.Min(y*float64(m.h()), float64(m.h()-1)) - float64(int32(vy))
	ax := int32((math.Floor(px) + 0.5) * 65536 / float64(int32(vw)))
	ay := int32((math.Floor(py) + 0.5) * 65536 / float64(int32(vh)))
	sendMouse(1|0x8000|0x4000, ax, ay, 0)
}

func (in *input) button(b int, down bool) {
	if b < 0 || b > 2 {
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.buttons[b] == down {
		return
	}
	in.buttons[b] = down
	f := [3][2]uint32{{4, 2}, {0x40, 0x20}, {0x10, 8}}[b] // sol, orta, sağ
	i := 0
	if down {
		i = 1
	}
	sendMouse(f[i], 0, 0, 0)
}

func (in *input) scroll(dy, dx float64) {
	if d := int32(-dy); d != 0 {
		sendMouse(0x800, 0, 0, d)
	}
	if d := int32(dx); d != 0 {
		sendMouse(0x1000, 0, 0, d)
	}
}

func (in *input) release() {
	in.mu.Lock()
	for _, vk := range in.keys {
		press(vk, false)
	}
	in.keys = map[string]uint16{}
	in.mu.Unlock()
	for i := range in.buttons {
		in.button(i, false)
	}
}
