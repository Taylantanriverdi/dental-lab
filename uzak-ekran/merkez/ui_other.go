//go:build !windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
)

func defaultDir() string {
	h, _ := os.UserHomeDir()
	return filepath.Join(h, ".uzakekran-merkez")
}
func fatal(m string)               { fmt.Fprintln(os.Stderr, m); os.Exit(1) }
func openBrowser(u string)         { fmt.Println("Panel:", u) }
func runUI(*server, func() string) { select {} }
