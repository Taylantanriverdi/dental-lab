package main

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"

	"uzakekran/surum"
	"uzakekran/tepsi"
)

type app struct {
	cfg  *config
	dir  string
	http *http.Client
	tray *tepsi.Tray

	mu      sync.Mutex
	ws      *websocket.Conn
	wmu     sync.Mutex
	views   map[uint32]*view
	paused  bool
	thumbs  bool
	wake    chan struct{}
	lastBal time.Time
	hold    bool         // güncelleme sürerken bağlanma
	moving  atomic.Int32 // süren dosya aktarımı
	upRun   atomic.Bool
	badSha  string
}

var pExecState = kern.NewProc("SetThreadExecutionState")

func run(c *config, dir string) {
	g := &app{cfg: c, dir: dir, http: &http.Client{}, views: map[uint32]*view{}, wake: make(chan struct{}, 1)}
	g.paused = len(os.Args) > 2 && os.Args[2] == "--duraklat"
	if err := checkURL(c.URL); err != nil {
		tepsi.Message(title, err.Error(), 0x10)
		return
	}
	g.tray = &tepsi.Tray{Tip: title + ": bağlanıyor", Color: tepsi.Grey}
	g.tray.Menu = func() []tepsi.Item {
		g.mu.Lock()
		p := g.paused
		g.mu.Unlock()
		return []tepsi.Item{
			{Text: g.status(), Off: true},
			{},
			{Text: "Uzaktan erişimi duraklat", Checked: p, Do: g.togglePause},
			{Text: "Bu bilgisayardan kaldır", Do: g.remove},
		}
	}
	go g.connectLoop()
	go g.thumbLoop()
	g.tray.Run()
}

func (g *app) status() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	switch {
	case g.paused:
		return "Uzaktan erişim duraklatıldı"
	case g.ws == nil:
		return "Merkeze bağlanıyor"
	case len(g.views) > 0:
		return "Şu anda uzaktan kontrol ediliyor"
	}
	return "Merkeze bağlı"
}

func (g *app) refreshTray() {
	c := tepsi.Green
	g.mu.Lock()
	if g.ws == nil || g.paused {
		c = tepsi.Grey
	} else if len(g.views) > 0 {
		c = tepsi.Red
	}
	g.mu.Unlock()
	g.tray.Update(c, title+": "+g.status())
}

func (g *app) togglePause() {
	g.mu.Lock()
	g.paused = !g.paused
	p := g.paused
	vs := g.views
	if p {
		g.views = map[uint32]*view{}
	}
	g.mu.Unlock()
	if p {
		for id, v := range vs {
			g.toView(id, map[string]any{"t": "err", "msg": "Bu bilgisayarda uzaktan erişim duraklatıldı"})
			v.stop()
		}
	}
	g.sendStatus(locked())
	g.refreshTray()
	g.kick()
}

func (g *app) remove() {
	if tepsi.Message(title, "Uzak Ekran bu bilgisayardan kaldırılsın mı?\n\nBir daha uzaktan bağlanılamaz.", 0x24) != 6 {
		return
	}
	exe, _ := os.Executable()
	if elevated() || !strings.HasPrefix(strings.ToLower(exe), strings.ToLower(os.Getenv("ProgramFiles"))) {
		g.tray.Quit()
		uninstall(filepath.Dir(exe))
	}
	if code, err := runElevated(exe, "--kaldir"); err == nil && code == 0 {
		g.tray.Quit()
		os.Exit(0)
	}
}

func (g *app) kick() {
	select {
	case g.wake <- struct{}{}:
	default:
	}
}

func (g *app) write(kind int, b []byte) error {
	g.mu.Lock()
	ws := g.ws
	g.mu.Unlock()
	if ws == nil {
		return websocket.ErrCloseSent
	}
	g.wmu.Lock()
	defer g.wmu.Unlock()
	ws.SetWriteDeadline(time.Now().Add(30 * time.Second))
	err := ws.WriteMessage(kind, b)
	if err != nil {
		ws.Close()
	}
	return err
}
func (g *app) sendJSON(v any) { b, _ := json.Marshal(v); g.write(websocket.TextMessage, b) }
func (g *app) toView(sid uint32, m any) {
	g.sendJSON(map[string]any{"t": "v", "sid": sid, "m": m})
}
func (g *app) sendStatus(l bool) {
	g.mu.Lock()
	p := g.paused
	g.mu.Unlock()
	g.sendJSON(map[string]any{"t": "status", "locked": l, "paused": p})
}

func (g *app) connectLoop() {
	wait := time.Second
	for {
		g.mu.Lock()
		h := g.hold
		g.mu.Unlock()
		if h {
			time.Sleep(500 * time.Millisecond)
			continue
		}
		start := time.Now()
		gone, err := g.session()
		log.Printf("bağlantı: %v", err)
		g.mu.Lock()
		g.ws = nil
		vs := g.views
		g.views = map[uint32]*view{}
		g.mu.Unlock()
		for _, v := range vs {
			v.stop()
		}
		g.refreshTray()
		if time.Since(start) > time.Minute {
			wait = time.Second
		}
		if gone { // panelden silinmiş: seyrek dene
			wait = 5 * time.Minute
		}
		time.Sleep(wait)
		wait = min(wait*2, 30*time.Second)
	}
}

func (g *app) session() (gone bool, err error) {
	h := http.Header{"X-Agent-Id": {g.cfg.ID}, "Authorization": {"Bearer " + g.cfg.Key}}
	d := websocket.Dialer{HandshakeTimeout: 20 * time.Second, Proxy: http.ProxyFromEnvironment, WriteBufferSize: 65536}
	ws, res, err := d.Dial("ws"+strings.TrimPrefix(g.cfg.URL, "http")+"/ws/agent", h)
	if err != nil {
		return res != nil && res.StatusCode == 401, err
	}
	defer ws.Close()
	ws.SetReadLimit(8 << 20)
	live := func() { ws.SetReadDeadline(time.Now().Add(70 * time.Second)) }
	live()
	ws.SetPingHandler(func(s string) error {
		live()
		ws.WriteControl(websocket.PongMessage, []byte(s), time.Now().Add(10*time.Second))
		return nil
	})
	g.mu.Lock()
	g.ws = ws
	g.mu.Unlock()
	host, _ := os.Hostname()
	g.sendJSON(map[string]any{"t": "hello", "host": host, "os": "Windows", "ver": surum.V})
	g.sendStatus(locked())
	g.refreshTray()
	g.kick()
	healthy()
	for {
		_, b, err := ws.ReadMessage()
		if err != nil {
			return false, err
		}
		live()
		var m struct {
			T    string          `json:"t"`
			On   bool            `json:"on"`
			Sid  uint32          `json:"sid"`
			M    json.RawMessage `json:"m"`
			Rid  string          `json:"rid"`
			Op   string          `json:"op"`
			Path string          `json:"path"`
			Text string          `json:"text"`
			Xfer string          `json:"xfer"`
			Sha  string          `json:"sha"`
		}
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		switch m.T {
		case "update":
			go g.update(m.Sha)
		case "thumb":
			g.mu.Lock()
			g.thumbs = m.On
			g.mu.Unlock()
			g.kick()
		case "v":
			g.viewMsg(m.Sid, m.M)
		case "end":
			g.mu.Lock()
			v := g.views[m.Sid]
			delete(g.views, m.Sid)
			g.mu.Unlock()
			if v != nil {
				v.stop()
			}
			g.refreshTray()
		case "ask":
			go func() {
				r, err := g.do(m.Op, m.Path, m.Text, m.Xfer)
				if err != nil {
					r = map[string]any{"error": err.Error()}
				} else if r == nil {
					r = map[string]any{"ok": true}
				}
				g.sendJSON(map[string]any{"t": "r", "rid": m.Rid, "m": r})
			}()
		}
	}
}

func (g *app) do(op, path, text, xfer string) (any, error) {
	g.mu.Lock()
	p := g.paused
	g.mu.Unlock()
	if p {
		return nil, fmt.Errorf("Bu bilgisayarda uzaktan erişim duraklatıldı")
	}
	switch op {
	case "ls":
		return list(path)
	case "mkdir":
		if badName(text) {
			return nil, fmt.Errorf("Geçersiz klasör adı")
		}
		if err := os.Mkdir(filepath.Join(path, text), 0o755); err != nil {
			return nil, trErr(err)
		}
	case "get":
		return nil, g.sendFile(path, xfer)
	case "put":
		return nil, g.recvFile(path, text, xfer)
	case "clipget":
		s, err := clipGet()
		return map[string]any{"text": s}, err
	case "clipset":
		return nil, clipSet(text)
	case "lock":
		pLockWS.Call()
	case "restart", "shutdown":
		f := map[string]string{"restart": "/r", "shutdown": "/s"}[op]
		if o, err := hidden("shutdown", f, "/t", "5"); err != nil {
			return nil, fmt.Errorf("Komut çalışmadı: %s", o)
		}
	}
	return nil, nil
}

func (g *app) thumbLoop() {
	runtime.LockOSThread()
	var gr grabber
	var last uint64
	wasLocked := false
	t := time.NewTicker(1500 * time.Millisecond)
	for {
		select {
		case <-t.C:
		case <-g.wake:
			last = 0
		}
		g.mu.Lock()
		on := g.thumbs && !g.paused && g.ws != nil
		conn := g.ws != nil
		g.mu.Unlock()
		if conn {
			if l := locked(); l != wasLocked {
				wasLocked = l
				g.sendStatus(l)
			}
		}
		if !on || wasLocked {
			continue
		}
		m := monitors()[0]
		w, h := fit(m, 480)
		if gr.grab(m, w, h) != nil {
			continue
		}
		f := fnv.New64a()
		f.Write(gr.pix)
		if s := f.Sum64(); s != last {
			last = s
			b := append([]byte{1}, encode(gr.pix, w*4, 0, 0, w, h, 60)...)
			for len(b) < 6 {
				b = append(b, 0)
			}
			g.write(websocket.BinaryMessage, b)
		}
	}
}

// ---- kontrol oturumu ----

type view struct {
	g    *app
	id   uint32
	in   input
	quit chan struct{}
	once sync.Once
	ack  chan uint32

	mu     sync.Mutex
	mon    int
	max, q int
	fresh  bool
}

func (v *view) stop() { v.once.Do(func() { close(v.quit); v.in.release() }) }

type viewCmd struct {
	T   string  `json:"t"`
	Mon int     `json:"mon"`
	Max int     `json:"max"`
	Q   int     `json:"q"`
	Seq uint32  `json:"seq"`
	X   float64 `json:"x"`
	Y   float64 `json:"y"`
	B   int     `json:"b"`
	D   bool    `json:"d"`
	C   string  `json:"c"`
	K   string  `json:"k"`
	S   string  `json:"s"`
}

func (g *app) viewMsg(sid uint32, raw json.RawMessage) {
	var c viewCmd
	if json.Unmarshal(raw, &c) != nil {
		return
	}
	g.mu.Lock()
	v, paused := g.views[sid], g.paused
	g.mu.Unlock()
	if paused {
		if c.T == "start" {
			g.toView(sid, map[string]any{"t": "err", "msg": "Bu bilgisayarda uzaktan erişim duraklatıldı"})
		}
		return
	}
	if v == nil {
		if c.T != "start" {
			return
		}
		v = &view{g: g, id: sid, quit: make(chan struct{}), ack: make(chan uint32, 16)}
		v.in.keys = map[string]uint16{}
		v.set(c)
		g.mu.Lock()
		g.views[sid] = v
		bal := time.Since(g.lastBal) > time.Minute
		g.lastBal = time.Now()
		g.mu.Unlock()
		g.refreshTray()
		if bal {
			g.tray.Balloon(title, "Bu bilgisayar şu anda uzaktan kontrol ediliyor.")
		}
		go v.loop()
		return
	}
	switch c.T {
	case "start":
		v.set(c)
	case "ack":
		select {
		case v.ack <- c.Seq:
		default:
		}
	case "m", "b", "w":
		ms := monitors()
		v.mu.Lock()
		i := min(v.mon, len(ms)-1)
		v.mu.Unlock()
		if c.T == "w" {
			v.in.scroll(c.Y, c.X)
			return
		}
		v.in.move(ms[i], c.X, c.Y)
		if c.T == "b" {
			v.in.button(c.B, c.D)
		}
	case "k":
		v.in.key(c.C, c.K, c.D)
	case "x":
		v.in.text(c.S)
	case "up":
		v.in.release()
	}
}

func (v *view) set(c viewCmd) {
	v.mu.Lock()
	v.mon, v.max, v.q, v.fresh = max(c.Mon, 0), max(c.Max, 0), min(max(c.Q, 20), 95), true
	v.mu.Unlock()
}

func (v *view) loop() {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	pExecState.Call(0x80000003) // kontrol sürerken uyku ve ekran kapanması engellenir
	defer pExecState.Call(0x80000000)
	var gr grabber
	defer gr.free()
	var df differ
	var seq, acked uint32
	var nm int
	lastChange := time.Now()
	refined := true
	for {
		// Yolda en çok 2 kare: yavaş hatta gecikme birikmez.
		for seq-acked >= 2 {
			select {
			case acked = <-v.ack:
			case <-v.quit:
				return
			}
		}
	drain:
		for {
			select {
			case acked = <-v.ack:
			case <-v.quit:
				return
			default:
				break drain
			}
		}
		t0 := time.Now()
		ms := monitors()
		v.mu.Lock()
		mon := min(v.mon, len(ms)-1)
		mx, q, fresh := v.max, v.q, v.fresh
		v.fresh = false
		v.mu.Unlock()
		if fresh || nm != len(ms) {
			df.reset()
			nm = len(ms)
			v.g.toView(v.id, map[string]any{"t": "info", "mons": nm, "mon": mon, "w": ms[mon].w(), "h": ms[mon].h()})
		}
		w, h := fit(ms[mon], mx)
		if w < 1 || h < 1 || gr.grab(ms[mon], w, h) != nil {
			time.Sleep(500 * time.Millisecond)
			continue
		}
		ps := df.diff(gr.pix, w, h, q, false)
		if len(ps) > 0 {
			lastChange, refined = t0, q >= 90
		} else if !refined && time.Since(lastChange) > 400*time.Millisecond {
			refined = true
			ps = df.diff(gr.pix, w, h, q, true)
		}
		if len(ps) > 0 {
			seq++
			if v.g.write(websocket.BinaryMessage, packFrame(v.id, seq, w, h, ps)) != nil {
				return
			}
		}
		if d := 40*time.Millisecond - time.Since(t0); d > 0 {
			time.Sleep(d)
		}
	}
}
