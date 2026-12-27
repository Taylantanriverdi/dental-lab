package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"uzakekran/tepsi"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func defaultDir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "UzakEkranMerkez") }
func fatal(m string)     { tepsi.Message("Uzak Ekran Merkez", m, 0x10); os.Exit(1) }

// openBrowser paneli sekme yerine kendi penceresinde açar; Edge yoksa varsayılan tarayıcıyı kullanır.
func openBrowser(u string) {
	if !tepsi.Run("msedge.exe", "--app="+u) {
		tepsi.Open(u)
	}
}

// publicURL Tailscale'in bu merkeze verdiği internet adresini sorar.
func publicURL(port string) string {
	c := exec.Command(filepath.Join(os.Getenv("ProgramFiles"), "Tailscale", "tailscale.exe"), "funnel", "status", "--json")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	b, err := c.Output()
	var v struct{ AllowFunnel map[string]bool }
	if err != nil || json.Unmarshal(b, &v) != nil || !strings.Contains(string(b), ":"+port) {
		return ""
	}
	for h, on := range v.AllowFunnel {
		if n, ok := strings.CutSuffix(h, ":443"); on && ok {
			return "https://" + n
		}
	}
	return ""
}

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
