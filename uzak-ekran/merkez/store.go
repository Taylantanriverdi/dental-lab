package main

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"sync"
	"time"
)

type PC struct {
	ID      string `json:"id"`
	KeyHash string `json:"key_hash"`
	Name    string `json:"name"`
	Place   string `json:"place"`
	Host    string `json:"host"`
	OS      string `json:"os"`
	Seen    int64  `json:"seen"`
}

type store struct {
	mu   sync.Mutex
	path string
	d    struct {
		Salt string         `json:"salt"`
		Pass string         `json:"pass"`
		Totp string         `json:"totp"`
		PCs  map[string]*PC `json:"pcs"`
		// Yalnız bilgisayar eklemeye yarayan isteğe bağlı şifre; paneli açmaz.
		AddSalt string `json:"add_salt,omitempty"`
		AddPass string `json:"add_pass,omitempty"`
		Base    string `json:"base,omitempty"` // merkezin internet adresi
		Join    string `json:"join,omitempty"` // geçerli ekleme linkinin kodu
		// Açık oturumlar (çerezin özeti -> bitiş); merkez güncellenince yeniden giriş istenmesin.
		Sessions map[string]time.Time `json:"sessions,omitempty"`
		// Kurulum davetleri; anahtar, belirtecin özetidir. Merkez yeniden başlasa da geçerli kalır.
		Invites map[string]*invite `json:"invites,omitempty"`
	}
}

const pbkIter = 600000

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}
func sha(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }
func eq(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func loadStore(p string) (*store, error) {
	s := &store{path: p}
	b, err := os.ReadFile(p)
	if err == nil {
		err = json.Unmarshal(b, &s.d)
	} else if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if s.d.PCs == nil {
		s.d.PCs = map[string]*PC{}
	}
	if s.d.Invites == nil {
		s.d.Invites = map[string]*invite{}
	}
	return s, err
}

// save: s.mu tutulurken çağrılır.
func (s *store) save() error {
	b, _ := json.MarshalIndent(&s.d, "", " ")
	t := s.path + ".yeni"
	if err := os.WriteFile(t, b, 0o600); err != nil {
		return err
	}
	return os.Rename(t, s.path)
}

func (s *store) hasPassword() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.d.Pass != "" }

func hashPass(p, salt string) string {
	k, _ := pbkdf2.Key(sha256.New, p, []byte(salt), pbkIter, 32)
	return hex.EncodeToString(k)
}
func (s *store) setPassword(p string) error {
	salt := randHex(16)
	h := hashPass(p, salt)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Salt, s.d.Pass = salt, h
	return s.save()
}
func (s *store) checkPassword(p string) bool {
	s.mu.Lock()
	salt, want := s.d.Salt, s.d.Pass
	s.mu.Unlock()
	return want != "" && eq(hashPass(p, salt), want)
}

// checkAdd bilgisayar eklerken yönetici şifresini veya kurulum şifresini kabul eder.
func (s *store) checkAdd(p string) bool {
	s.mu.Lock()
	salt, want := s.d.AddSalt, s.d.AddPass
	s.mu.Unlock()
	return want != "" && eq(hashPass(p, salt), want) || s.checkPassword(p)
}

// Google Authenticator uyumlu 6 haneli kod (RFC 6238).
func totpAt(secret string, step int64) string {
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(secret)
	if err != nil {
		return ""
	}
	var c [8]byte
	binary.BigEndian.PutUint64(c[:], uint64(step))
	m := hmac.New(sha1.New, key)
	m.Write(c[:])
	h := m.Sum(nil)
	o := h[19] & 15
	v := (binary.BigEndian.Uint32(h[o:]) & 0x7fffffff) % 1000000
	return strconv.Itoa(int(v) + 1000000)[1:]
}

// totpStep eşleşen zaman adımını, yoksa 0 döner.
func totpStep(secret, code string) int64 {
	now := time.Now().Unix() / 30
	for d := int64(-1); d <= 1; d++ {
		if len(code) == 6 && eq(totpAt(secret, now+d), code) {
			return now + d
		}
	}
	return 0
}
