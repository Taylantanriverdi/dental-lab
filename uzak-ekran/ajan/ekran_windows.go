package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

var (
	pGetDC      = user32.NewProc("GetDC")
	pRelDC      = user32.NewProc("ReleaseDC")
	pEnumMon    = user32.NewProc("EnumDisplayMonitors")
	pOpenDesk   = user32.NewProc("OpenInputDesktop")
	pCloseDesk  = user32.NewProc("CloseDesktop")
	pObjInfo    = user32.NewProc("GetUserObjectInformationW")
	pMetrics    = user32.NewProc("GetSystemMetrics")
	pCompatDC   = gdi.NewProc("CreateCompatibleDC")
	pDIB        = gdi.NewProc("CreateDIBSection")
	pSelect     = gdi.NewProc("SelectObject")
	pDelObj     = gdi.NewProc("DeleteObject")
	pDelDC      = gdi.NewProc("DeleteDC")
	pBlt        = gdi.NewProc("BitBlt")
	pStretch    = gdi.NewProc("StretchBlt")
	pStretchMod = gdi.NewProc("SetStretchBltMode")
	pGdiFlush   = gdi.NewProc("GdiFlush")
)

type rect struct{ L, T, R, B int32 }

func (r rect) w() int { return int(r.R - r.L) }
func (r rect) h() int { return int(r.B - r.T) }

var (
	monMu   sync.Mutex
	monList []rect
	monCB   = syscall.NewCallback(func(h, dc uintptr, r *rect, l uintptr) uintptr {
		monList = append(monList, *r)
		return 1
	})
)

// monitors: ana ekran (0,0 noktasını içeren) her zaman ilk sıradadır.
func monitors() []rect {
	monMu.Lock()
	defer monMu.Unlock()
	monList = nil
	pEnumMon.Call(0, 0, monCB, 0)
	for i, m := range monList {
		if m.L == 0 && m.T == 0 {
			monList[0], monList[i] = monList[i], monList[0]
			break
		}
	}
	if len(monList) == 0 {
		w, _, _ := pMetrics.Call(0)
		h, _, _ := pMetrics.Call(1)
		return []rect{{0, 0, int32(w), int32(h)}}
	}
	return monList
}

// locked: kilit/oturum açma/UAC ekranı öndeyse true.
func locked() bool {
	h, _, _ := pOpenDesk.Call(0, 0, 1)
	if h == 0 {
		return true
	}
	defer pCloseDesk.Call(h)
	var b [128]uint16
	var n uint32
	r, _, _ := pObjInfo.Call(h, 2, uintptr(unsafe.Pointer(&b[0])), 256, uintptr(unsafe.Pointer(&n)))
	return r != 0 && syscall.UTF16ToString(b[:]) == "Winlogon"
}

// grabber tek goroutine'den kullanılır; BGRA kareyi istenen boyuta küçültür.
type grabber struct {
	dc, bmp, old uintptr
	pix          []byte
	w, h         int
}

func (g *grabber) free() {
	if g.dc != 0 {
		pSelect.Call(g.dc, g.old)
		pDelObj.Call(g.bmp)
		pDelDC.Call(g.dc)
	}
	*g = grabber{}
}

func (g *grabber) grab(m rect, w, h int) error {
	scr, _, _ := pGetDC.Call(0)
	if scr == 0 {
		return errors.New("ekran okunamadı")
	}
	defer pRelDC.Call(0, scr)
	if g.w != w || g.h != h {
		g.free()
		bi := struct {
			Size         uint32
			W, H         int32
			Planes, Bits uint16
			Rest         [6]uint32
		}{40, int32(w), -int32(h), 1, 32, [6]uint32{}}
		var p unsafe.Pointer
		dc, _, _ := pCompatDC.Call(scr)
		bmp, _, _ := pDIB.Call(scr, uintptr(unsafe.Pointer(&bi)), 0, uintptr(unsafe.Pointer(&p)), 0, 0)
		if bmp == 0 || p == nil {
			pDelDC.Call(dc)
			return errors.New("bellek ayrılamadı")
		}
		g.old, _, _ = pSelect.Call(dc, bmp)
		g.dc, g.bmp, g.w, g.h = dc, bmp, w, h
		g.pix = unsafe.Slice((*byte)(p), w*h*4)
		pStretchMod.Call(dc, 4) // HALFTONE
	}
	var r uintptr
	if m.w() == w && m.h() == h {
		r, _, _ = pBlt.Call(g.dc, 0, 0, uintptr(w), uintptr(h), scr, uintptr(m.L), uintptr(m.T), 0xCC0020)
	} else {
		r, _, _ = pStretch.Call(g.dc, 0, 0, uintptr(w), uintptr(h), scr, uintptr(m.L), uintptr(m.T), uintptr(m.w()), uintptr(m.h()), 0xCC0020)
	}
	pGdiFlush.Call()
	if r == 0 {
		return errors.New("ekran okunamadı")
	}
	return nil
}

func fit(m rect, max int) (int, int) {
	w, h := m.w(), m.h()
	if max > 0 && w > max {
		h = h * max / w
		w = max
	}
	return w, h
}

func encode(pix []byte, stride, x, y, w, h, q int) []byte {
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for j := 0; j < h; j++ {
		s := pix[(y+j)*stride+x*4:][:w*4]
		d := im.Pix[j*im.Stride:][:w*4]
		for i := 0; i+3 < len(s); i += 4 {
			d[i], d[i+1], d[i+2], d[i+3] = s[i+2], s[i+1], s[i], 255
		}
	}
	var b bytes.Buffer
	jpeg.Encode(&b, im, &jpeg.Options{Quality: q})
	return b.Bytes()
}

const tile = 128

// differ yalnız değişen parçaları yollar; hareket durunca onları yüksek kalitede yeniler.
type differ struct {
	prev  []byte
	w, h  int
	rough []bool
}

type part struct {
	x, y, w, h int
	jpg        []byte
}

func (d *differ) reset() { d.prev = nil }

func (d *differ) diff(pix []byte, w, h, q int, refine bool) []part {
	cols, rows := (w+tile-1)/tile, (h+tile-1)/tile
	full := d.prev == nil || d.w != w || d.h != h
	if full {
		d.prev, d.w, d.h, d.rough = make([]byte, len(pix)), w, h, make([]bool, cols*rows)
	}
	st := w * 4
	var parts []part
	for r := 0; r < rows; r++ {
		y0, th := r*tile, min(tile, h-r*tile)
		run := -1
		for c := 0; c <= cols; c++ {
			ch := false
			if c < cols {
				i := r*cols + c
				if refine {
					ch, d.rough[i] = d.rough[i], false
				} else {
					ch = full
					x0, n := c*tile*4, min(tile, w-c*tile)*4
					for y := y0; y < y0+th && !ch; y++ {
						o := y*st + x0
						ch = !bytes.Equal(pix[o:o+n], d.prev[o:o+n])
					}
					if ch {
						d.rough[i] = true
						for y := y0; y < y0+th; y++ {
							o := y*st + x0
							copy(d.prev[o:o+n], pix[o:o+n])
						}
					}
				}
			}
			if ch && run < 0 {
				run = c
			} else if !ch && run >= 0 {
				parts = append(parts, part{x: run * tile, y: y0, w: min(c*tile, w) - run*tile, h: th})
				run = -1
			}
		}
	}
	if refine {
		q = 92
	}
	src := d.prev
	sem := make(chan struct{}, max(1, runtime.NumCPU()/2))
	var wg sync.WaitGroup
	for i := range parts {
		wg.Add(1)
		sem <- struct{}{}
		go func(p *part) {
			p.jpg = encode(src, st, p.x, p.y, p.w, p.h, q)
			<-sem
			wg.Done()
		}(&parts[i])
	}
	wg.Wait()
	return parts
}

// Kare: [2][sid][seq][genişlik u16][yükseklik u16][parça sayısı u16] + parçalar.
func packFrame(sid, seq uint32, w, h int, ps []part) []byte {
	b := []byte{2}
	b = binary.BigEndian.AppendUint32(b, sid)
	b = binary.BigEndian.AppendUint32(b, seq)
	b = binary.BigEndian.AppendUint16(b, uint16(w))
	b = binary.BigEndian.AppendUint16(b, uint16(h))
	b = binary.BigEndian.AppendUint16(b, uint16(len(ps)))
	for _, p := range ps {
		b = binary.BigEndian.AppendUint16(b, uint16(p.x))
		b = binary.BigEndian.AppendUint16(b, uint16(p.y))
		b = binary.BigEndian.AppendUint32(b, uint32(len(p.jpg)))
		b = append(b, p.jpg...)
	}
	return b
}
