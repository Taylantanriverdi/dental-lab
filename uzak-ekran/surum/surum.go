// Package surum: tek sürüm numarası; merkez ve ajan birlikte yayınlanır.
package surum

import (
	"strconv"
	"strings"
)

const V = "1.1.0"

// Newer: a, b'den yeniyse true (1.10.0 > 1.9.0).
func Newer(a, b string) bool {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		var m, n int
		if i < len(x) {
			m, _ = strconv.Atoi(x[i])
		}
		if i < len(y) {
			n, _ = strconv.Atoi(y[i])
		}
		if m != n {
			return m > n
		}
	}
	return false
}
