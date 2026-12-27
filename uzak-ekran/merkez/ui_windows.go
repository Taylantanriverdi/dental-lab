package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"uzakekran/tepsi"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func defaultDir() string   { return filepath.Join(os.Getenv("LOCALAPPDATA"), "UzakEkranMerkez") }
func fatal(m string)       { tepsi.Message("Uzak Ekran Merkez", m, 0x10); os.Exit(1) }
func openBrowser(u string) { tepsi.Open(u) }

func reg(a ...string) ([]byte, error) {
	c := exec.Command("reg", a...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.CombinedOutput()
}
func autostart() bool {
	b, err := reg("query", runKey, "/v", "UzakEkranMerkez")
	return err == nil && strings.Contains(string(b), "UzakEkranMerkez")
}

func runUI(s *server, link func() string) {
	t := &tepsi.Tray{Tip: "Uzak Ekran Merkez", Color: tepsi.Green}
	s.quit = t.Quit
	t.OnClick = func() { openBrowser(link()) }
	t.Menu = func() []tepsi.Item {
		on := autostart()
		return []tepsi.Item{
			{Text: "Paneli aç", Do: t.OnClick},
			{Text: "Windows ile birlikte başlat", Checked: on, Do: func() {
				if on {
					reg("delete", runKey, "/v", "UzakEkranMerkez", "/f")
				} else {
					exe, _ := os.Executable()
					reg("add", runKey, "/v", "UzakEkranMerkez", "/t", "REG_SZ", "/d", `"`+exe+`" -sessiz`, "/f")
				}
			}},
			{},
			{Text: "Kapat", Do: func() { t.Quit(); os.Exit(0) }},
		}
	}
	t.Run()
}
