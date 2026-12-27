package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type server struct {
	st        *store
	mu        sync.Mutex
	setupMu   sync.Mutex
	loginMu   sync.Mutex
	setupCode string
	onSetup   func()
	sessions  map[string]*session
	tries     map[string]*attempts
	lastTotp  int64
	pendTotp  string
	agents    map[string]*agent
	panels    map[*client]bool
	xfers     map[string]*xfer
	nextSid   uint32
	port      string
	up        *updater
	quit      func()
}
type invite struct {
	Name  string    `json:"name"`
	Place string    `json:"place"`
	URL   string    `json:"url"`
	Exp   time.Time `json:"exp"`
	Multi bool      `json:"multi,omitempty"` // .bat: süresi dolana dek birçok bilgisayarda geçerli
}

// client: tek yazıcı goroutine'li websocket.
type client struct {
	ws   *websocket.Conn
	out  chan msg
	done chan struct{}
	once sync.Once
}
type msg struct {
	kind int
	b    []byte
}

func newClient(ws *websocket.Conn, buf int) *client {
	c := &client{ws: ws, out: make(chan msg, buf), done: make(chan struct{})}
	ws.SetReadDeadline(time.Now().Add(70 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(70 * time.Second)) })
	go func() {
		defer c.close()
		t := time.NewTicker(25 * time.Second)
		defer t.Stop()
		for {
			select {
			case m := <-c.out:
				ws.SetWriteDeadline(time.Now().Add(20 * time.Second))
				if ws.WriteMessage(m.kind, m.b) != nil {
					return
				}
			case <-t.C:
				if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second)) != nil {
					return
				}
			case <-c.done:
				return
			}
		}
	}()
	return c
}
func (c *client) close() { c.once.Do(func() { close(c.done); c.ws.Close() }) }

// send yer yoksa beklemez, false döner.
func (c *client) send(kind int, b []byte) bool {
	select {
	case c.out <- msg{kind, b}:
		return true
	case <-c.done:
		return false
	default:
		return false
	}
}
func (c *client) json(v any) bool { b, _ := json.Marshal(v); return c.send(websocket.TextMessage, b) }

type agent struct {
	*client
	id     string
	ver    string
	mu     sync.Mutex
	views  map[uint32]*client
	waits  map[string]chan json.RawMessage
	thumb  []byte
	locked bool
	paused bool
}

type xfer struct {
	agentID string
	w       http.ResponseWriter // indirme: tarayıcıya yazılır
	body    io.Reader           // yükleme: tarayıcıdan okunur
	size    int64
	started bool
	begin   chan struct{}
	done    chan error
	saved   chan json.RawMessage // yükleme: ajan diske yazdığını buradan bildirir
}

func newServer(st *store) *server {
	s := &server{st: st, onSetup: func() {}, quit: func() {}, sessions: map[string]*session{}, tries: map[string]*attempts{},
		agents: map[string]*agent{}, panels: map[*client]bool{}, xfers: map[string]*xfer{}}
	for k, exp := range st.d.Sessions {
		if time.Now().Before(exp) {
			s.sessions[k] = &session{exp, make(chan struct{})}
		}
	}
	return s
}

var up = websocket.Upgrader{ReadBufferSize: 8192, WriteBufferSize: 65536, CheckOrigin: sameOrigin}

// ---- bilgisayar listesi ----

func (s *server) listMsg() []byte {
	type row struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Place  string `json:"place"`
		Host   string `json:"host"`
		OS     string `json:"os"`
		Seen   int64  `json:"seen"`
		Online bool   `json:"online"`
		Locked bool   `json:"locked"`
		Paused bool   `json:"paused"`
		Ver    string `json:"ver"`
	}
	rows := []row{}
	s.mu.Lock()
	ag := map[string]*agent{}
	for k, v := range s.agents {
		ag[k] = v
	}
	s.mu.Unlock()
	s.st.mu.Lock()
	for _, p := range s.st.d.PCs {
		r := row{ID: p.ID, Name: p.Name, Place: p.Place, Host: p.Host, OS: p.OS, Seen: p.Seen}
		if a := ag[p.ID]; a != nil {
			a.mu.Lock()
			r.Online, r.Locked, r.Paused, r.Ver = true, a.locked, a.paused, a.ver
			a.mu.Unlock()
		}
		rows = append(rows, r)
	}
	s.st.mu.Unlock()
	b, _ := json.Marshal(map[string]any{"t": "list", "pcs": rows})
	return b
}

func (s *server) broadcastList() {
	b := s.listMsg()
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.panels {
		if !c.send(websocket.TextMessage, b) {
			c.close() // sıkışan panel yeniden bağlanıp güncel listeyi alır
		}
	}
}

func (s *server) thumbCmd() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return []byte(fmt.Sprintf(`{"t":"thumb","on":%t}`, len(s.panels) > 0))
}
func (s *server) tellThumbs() {
	b := s.thumbCmd()
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.agents {
		a.send(websocket.TextMessage, b)
	}
}

func (s *server) wsPanel(w http.ResponseWriter, r *http.Request) {
	ses := s.session(r)
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ws.SetReadLimit(4096)
	c := newClient(ws, 256)
	go c.closeWith(ses)
	c.send(websocket.TextMessage, s.listMsg())
	s.mu.Lock()
	s.panels[c] = true
	for _, a := range s.agents {
		a.mu.Lock()
		if a.thumb != nil {
			c.send(websocket.BinaryMessage, a.thumb)
		}
		a.mu.Unlock()
	}
	s.mu.Unlock()
	s.tellThumbs()
	for {
		if _, _, err := ws.ReadMessage(); err != nil {
			break
		}
	}
	c.close()
	s.mu.Lock()
	delete(s.panels, c)
	s.mu.Unlock()
	s.tellThumbs()
}

// closeWith: oturum kapanınca veya süresi dolunca bağlantıyı düşürür.
func (c *client) closeWith(ses *session) {
	t := time.NewTimer(time.Until(ses.exp))
	defer t.Stop()
	select {
	case <-ses.alive:
	case <-t.C:
	case <-c.done:
	}
	c.close()
}

func (s *server) agent(id string) *agent { s.mu.Lock(); defer s.mu.Unlock(); return s.agents[id] }

// ---- canlı kontrol ----

func (s *server) wsView(w http.ResponseWriter, r *http.Request) {
	ses := s.session(r)
	a := s.agent(r.URL.Query().Get("pc"))
	if a == nil {
		fail(w, 404, "Bilgisayar çevrimdışı")
		return
	}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ws.SetReadLimit(1 << 20)
	c := newClient(ws, 64)
	go c.closeWith(ses)
	s.mu.Lock()
	s.nextSid++
	sid := s.nextSid
	s.mu.Unlock()
	a.mu.Lock()
	a.views[sid] = c
	a.mu.Unlock()
	log.Printf("kontrol başladı: %s <- %s", a.id, clientIP(r))
	go func() {
		select {
		case <-a.done:
			c.close()
		case <-c.done:
		}
	}()
	for {
		k, b, err := ws.ReadMessage()
		if err != nil {
			break
		}
		if k != websocket.TextMessage || !json.Valid(b) {
			continue
		}
		e, _ := json.Marshal(map[string]any{"t": "v", "sid": sid, "m": json.RawMessage(b)})
		// Tuş/fare olayları kaybolmamalı: gerekirse ajanı bekle.
		select {
		case a.out <- msg{websocket.TextMessage, e}:
		case <-a.done:
		}
	}
	c.close()
	a.mu.Lock()
	delete(a.views, sid)
	a.mu.Unlock()
	select {
	case a.out <- msg{websocket.TextMessage, []byte(fmt.Sprintf(`{"t":"end","sid":%d}`, sid))}:
	case <-a.done:
	}
	log.Printf("kontrol bitti: %s", a.id)
}

// ---- ajan bağlantısı ----

func (s *server) agentAuth(r *http.Request) string {
	id := r.Header.Get("X-Agent-Id")
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	p := s.st.d.PCs[id]
	if p == nil || key == "" || !eq(p.KeyHash, sha(key)) {
		return ""
	}
	return id
}

func (s *server) wsAgent(w http.ResponseWriter, r *http.Request) {
	id := s.agentAuth(r)
	if id == "" {
		fail(w, 401, "Tanınmayan bilgisayar")
		return
	}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ws.SetReadLimit(32 << 20)
	a := &agent{client: newClient(ws, 256), id: id, views: map[uint32]*client{}, waits: map[string]chan json.RawMessage{}}
	s.mu.Lock()
	if old := s.agents[id]; old != nil {
		old.close()
	}
	s.agents[id] = a
	s.mu.Unlock()
	a.send(websocket.TextMessage, s.thumbCmd())
	s.broadcastList()
	for {
		k, b, err := ws.ReadMessage()
		if err != nil {
			break
		}
		ws.SetReadDeadline(time.Now().Add(70 * time.Second))
		if k == websocket.BinaryMessage && len(b) > 5 {
			switch b[0] {
			case 1: // küçük ekran
				t := append([]byte{byte(len(id))}, id...)
				t = append(t, b[1:]...)
				a.mu.Lock()
				a.thumb = t
				a.mu.Unlock()
				s.mu.Lock()
				for c := range s.panels {
					c.send(websocket.BinaryMessage, t)
				}
				s.mu.Unlock()
			case 2: // kontrol görüntüsü
				a.toView(binary.BigEndian.Uint32(b[1:]), websocket.BinaryMessage, b[5:])
			}
			continue
		}
		var m struct {
			T      string          `json:"t"`
			Sid    uint32          `json:"sid"`
			Rid    string          `json:"rid"`
			M      json.RawMessage `json:"m"`
			Locked bool            `json:"locked"`
			Paused bool            `json:"paused"`
			Host   string          `json:"host"`
			OS     string          `json:"os"`
			Ver    string          `json:"ver"`
		}
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		switch m.T {
		case "hello":
			s.st.mu.Lock()
			if p := s.st.d.PCs[id]; p != nil {
				p.Host, p.OS = m.Host, m.OS
			}
			s.st.mu.Unlock()
			s.touch(id)
			a.mu.Lock()
			a.ver = m.Ver
			a.mu.Unlock()
			a.offer()
			s.broadcastList()
		case "status":
			a.mu.Lock()
			a.locked, a.paused = m.Locked, m.Paused
			if m.Paused {
				a.thumb = nil
			}
			a.mu.Unlock()
			s.broadcastList()
		case "v":
			a.toView(m.Sid, websocket.TextMessage, m.M)
		case "r":
			a.mu.Lock()
			ch := a.waits[m.Rid]
			delete(a.waits, m.Rid)
			a.mu.Unlock()
			if ch != nil {
				ch <- m.M
			}
		}
	}
	a.close()
	s.mu.Lock()
	if s.agents[id] == a {
		delete(s.agents, id)
	}
	s.mu.Unlock()
	s.touch(id)
	s.broadcastList()
}

func (a *agent) toView(sid uint32, kind int, b []byte) {
	a.mu.Lock()
	c := a.views[sid]
	a.mu.Unlock()
	if c != nil && !c.send(kind, b) {
		c.close()
	}
}

func (s *server) touch(id string) {
	s.st.mu.Lock()
	defer s.st.mu.Unlock()
	if p := s.st.d.PCs[id]; p != nil {
		p.Seen = time.Now().Unix()
		s.st.save()
	}
}

func clean(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > n {
		r = r[:n]
	}
	return string(r)
}

// ---- bilgisayar ekleme ----

func (s *server) hAdd(w http.ResponseWriter, r *http.Request) {
	var q struct{ Name, Place, URL string }
	if !readJSON(w, r, &q) {
		return
	}
	base, err := parseBase(q.URL)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	q.Name = clean(q.Name, 60)
	if q.Name == "" {
		fail(w, 400, "Bilgisayara bir ad verin")
		return
	}
	t, err := s.addInvite(&invite{Name: q.Name, Place: clean(q.Place, 60), URL: base, Exp: time.Now().Add(24 * time.Hour)})
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	reply(w, 200, map[string]any{"token": t})
}

func (s *server) hInstaller(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("token")
	v := s.findInvite(t)
	if v == nil || v.Multi {
		fail(w, 404, "Kurulum dosyasının süresi dolmuş, yeniden ekleyin")
		return
	}
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "UzakEkran-Kur-" + slug(v.Name) + ".exe"}))
	writeInstaller(w, v, t)
}

func slug(s string) string {
	tr := strings.NewReplacer("ı", "i", "İ", "I", "ş", "s", "Ş", "S", "ğ", "g", "Ğ", "G", "ü", "u", "Ü", "U", "ö", "o", "Ö", "O", "ç", "c", "Ç", "C", " ", "-")
	o := ""
	for _, c := range tr.Replace(s) {
		if c == '-' || c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' {
			o += string(c)
		}
	}
	return o
}

func (s *server) hPair(w http.ResponseWriter, r *http.Request) {
	var q struct{ Token, Host, OldID, OldKey, Name, Pass string }
	if !readJSON(w, r, &q) {
		return
	}
	var typed *invite
	if q.Token == "" {
		if !s.attempt(w, r, "Şifre hatalı", func() bool { return s.st.checkAdd(q.Pass) }) {
			return
		}
		typed = &invite{Exp: time.Now().Add(time.Minute), Multi: true}
	}
	s.st.mu.Lock()
	v := s.st.d.Invites[sha(q.Token)]
	if typed != nil {
		v = typed
	}
	if v != nil && !v.Multi { // .exe tek kullanımlık
		delete(s.st.d.Invites, sha(q.Token))
		s.st.save()
	}
	s.st.mu.Unlock()
	if v == nil || time.Now().After(v.Exp) {
		fail(w, 403, "Bu kurulum dosyası kullanılmış veya süresi dolmuş. Panelden yenisini indirin.")
		return
	}
	id, key := randHex(6), randHex(32)
	s.st.mu.Lock()
	name, place := v.Name, v.Place
	if old := s.st.d.PCs[q.OldID]; old != nil && eq(old.KeyHash, sha(q.OldKey)) {
		delete(s.st.d.PCs, q.OldID)
		if v.Multi { // yeniden kurulumda panelde verilen ad ve yer korunur
			name, place = old.Name, old.Place
		}
	}
	if typed != nil && clean(q.Name, 50) != "" {
		name = s.st.freePCName(clean(q.Name, 50))
	} else if name == "" {
		name = s.st.freePCName(clean(q.Host, 50))
	}
	if len(s.st.d.PCs) >= maxPCs {
		s.st.mu.Unlock()
		fail(w, 403, "Bilgisayar sayısı sınırına ulaşıldı")
		return
	}
	s.st.d.PCs[id] = &PC{ID: id, KeyHash: sha(key), Name: name, Place: place, Host: clean(q.Host, 60), Seen: time.Now().Unix()}
	err := s.st.save()
	s.st.mu.Unlock()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	log.Printf("bilgisayar eklendi: %s (%s)", name, id)
	s.broadcastList()
	reply(w, 200, map[string]any{"id": id, "key": key})
}

func (s *server) hEdit(w http.ResponseWriter, r *http.Request) {
	var q struct{ ID, Name, Place string }
	if !readJSON(w, r, &q) {
		return
	}
	s.st.mu.Lock()
	p := s.st.d.PCs[q.ID]
	if p != nil && clean(q.Name, 60) != "" {
		p.Name, p.Place = clean(q.Name, 60), clean(q.Place, 60)
		s.st.save()
	}
	s.st.mu.Unlock()
	s.broadcastList()
	reply(w, 200, map[string]any{"ok": true})
}

func (s *server) hDelete(w http.ResponseWriter, r *http.Request) {
	var q struct{ ID string }
	if !readJSON(w, r, &q) {
		return
	}
	s.st.mu.Lock()
	delete(s.st.d.PCs, q.ID)
	s.st.save()
	s.st.mu.Unlock()
	if a := s.agent(q.ID); a != nil {
		a.close()
	}
	s.broadcastList()
	reply(w, 200, map[string]any{"ok": true})
}

// ---- dosya, pano, komut ----

func (a *agent) ask(q map[string]any, wait time.Duration) (json.RawMessage, error) {
	rid := randHex(8)
	ch := make(chan json.RawMessage, 1)
	a.mu.Lock()
	a.waits[rid] = ch
	a.mu.Unlock()
	defer func() { a.mu.Lock(); delete(a.waits, rid); a.mu.Unlock() }()
	q["t"], q["rid"] = "ask", rid
	b, _ := json.Marshal(q)
	select {
	case a.out <- msg{websocket.TextMessage, b}:
	case <-a.done:
		return nil, fmt.Errorf("Bilgisayarın bağlantısı koptu")
	}
	select {
	case m := <-ch:
		return m, nil
	case <-a.done:
		return nil, fmt.Errorf("Bilgisayarın bağlantısı koptu")
	case <-time.After(wait):
		return nil, fmt.Errorf("Bilgisayar yanıt vermedi")
	}
}

var askOps = map[string]bool{"ls": true, "mkdir": true, "clipget": true, "clipset": true, "lock": true, "restart": true, "shutdown": true}

func (s *server) hAsk(w http.ResponseWriter, r *http.Request) {
	var q struct{ PC, Op, Path, Text string }
	if !readJSON(w, r, &q) {
		return
	}
	a := s.agent(q.PC)
	if a == nil || !askOps[q.Op] {
		fail(w, 404, "Bilgisayar çevrimdışı")
		return
	}
	if q.Op == "restart" || q.Op == "shutdown" {
		log.Printf("%s: %s", q.Op, a.id)
	}
	m, err := a.ask(map[string]any{"op": q.Op, "path": q.Path, "text": q.Text}, 20*time.Second)
	if err != nil {
		fail(w, 502, err.Error())
		return
	}
	reply(w, 200, m)
}

func (s *server) startXfer(a *agent, x *xfer, q map[string]any) (string, error) {
	id := randHex(16)
	x.agentID, x.begin, x.done = a.id, make(chan struct{}), make(chan error, 1)
	s.mu.Lock()
	s.xfers[id] = x
	s.mu.Unlock()
	if x.body != nil {
		x.saved = make(chan json.RawMessage, 1)
		a.mu.Lock()
		a.waits[id] = x.saved
		a.mu.Unlock()
	}
	q["xfer"] = id
	m, err := a.ask(q, 20*time.Second)
	if err == nil {
		var e struct{ Error string }
		if json.Unmarshal(m, &e); e.Error != "" {
			err = fmt.Errorf("%s", e.Error)
		}
	}
	return id, err
}

func (s *server) takeXfer(r *http.Request) *xfer {
	aid := s.agentAuth(r)
	id := r.URL.Query().Get("id")
	s.mu.Lock()
	defer s.mu.Unlock()
	x := s.xfers[id]
	if x == nil || aid == "" || x.agentID != aid || x.started {
		return nil
	}
	x.started = true
	close(x.begin)
	return x
}

func (s *server) waitXfer(r *http.Request, id string, x *xfer, a *agent) error {
	select {
	case <-x.begin:
		// Aktarım başladı: tarayıcı gitse bile ajan tarafı w/body'yi bırakana dek dönme.
		return <-x.done
	case <-time.After(30 * time.Second):
	case <-r.Context().Done():
	case <-a.done:
	}
	s.mu.Lock()
	started := x.started
	delete(s.xfers, id)
	s.mu.Unlock()
	if started {
		return <-x.done
	}
	return fmt.Errorf("Dosya aktarımı başlamadı")
}

func (s *server) endXfer(id string) { s.mu.Lock(); delete(s.xfers, id); s.mu.Unlock() }

func (s *server) hDownload(w http.ResponseWriter, r *http.Request) {
	a := s.agent(r.URL.Query().Get("pc"))
	if a == nil {
		fail(w, 404, "Bilgisayar çevrimdışı")
		return
	}
	x := &xfer{w: w}
	id, err := s.startXfer(a, x, map[string]any{"op": "get", "path": r.URL.Query().Get("path")})
	defer s.endXfer(id)
	if err == nil {
		log.Printf("dosya alındı: %s %q", a.id, r.URL.Query().Get("path"))
		err = s.waitXfer(r, id, x, a)
	}
	if err != nil {
		if !x.started {
			fail(w, 502, err.Error())
			return
		}
		panic(http.ErrAbortHandler) // yarım dosya tamamlanmış görünmesin
	}
}

func (s *server) hUpload(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	a := s.agent(q.Get("pc"))
	if a == nil {
		fail(w, 404, "Bilgisayar çevrimdışı")
		return
	}
	x := &xfer{body: r.Body, size: r.ContentLength}
	id, err := s.startXfer(a, x, map[string]any{"op": "put", "path": q.Get("dir"), "text": q.Get("name")})
	defer s.endXfer(id)
	if err == nil {
		log.Printf("dosya gönderildi: %s %q", a.id, q.Get("name"))
		err = s.waitXfer(r, id, x, a)
	}
	if err == nil {
		select {
		case m := <-x.saved:
			var e struct{ Error string }
			if json.Unmarshal(m, &e); e.Error != "" {
				err = fmt.Errorf("%s", e.Error)
			}
		case <-time.After(60 * time.Second):
			err = fmt.Errorf("Dosyanın kaydedildiği doğrulanamadı")
		case <-a.done:
			err = fmt.Errorf("Bilgisayarın bağlantısı koptu")
		}
	}
	a.mu.Lock()
	delete(a.waits, id)
	a.mu.Unlock()
	if err != nil {
		fail(w, 502, err.Error())
		return
	}
	reply(w, 200, map[string]any{"ok": true})
}

// Ajan dosyayı buraya yollar -> tarayıcıya akar.
func (s *server) hXferPut(w http.ResponseWriter, r *http.Request) {
	x := s.takeXfer(r)
	if x == nil || x.w == nil {
		fail(w, 404, "yok")
		return
	}
	x.w.Header().Set("Content-Type", "application/octet-stream")
	name, _ := url.QueryUnescape(r.Header.Get("X-Name"))
	x.w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	if r.ContentLength > 0 {
		x.w.Header().Set("Content-Length", fmt.Sprint(r.ContentLength))
	}
	_, err := io.Copy(x.w, r.Body)
	x.done <- err
	reply(w, 200, map[string]any{"ok": err == nil})
}

// Ajan yüklenen dosyayı buradan çeker, diske yazınca sonucu ayrıca bildirir.
func (s *server) hXferGet(w http.ResponseWriter, r *http.Request) {
	x := s.takeXfer(r)
	if x == nil || x.body == nil {
		fail(w, 404, "yok")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	if x.size >= 0 {
		w.Header().Set("Content-Length", fmt.Sprint(x.size))
	}
	n, err := io.Copy(w, x.body)
	if err == nil && x.size >= 0 && n != x.size {
		err = io.ErrUnexpectedEOF
	}
	x.done <- err
	if err != nil {
		panic(http.ErrAbortHandler)
	}
}
