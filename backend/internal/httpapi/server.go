package httpapi

import (
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/lucasrigonatto/precise-calculator/backend/internal/calc"
)

// NewRouter serves the JSON API. When staticDir is non-empty it also serves
// a built frontend, with index.html as the fallback for client-side routes.
// corsOrigin is sent on Access-Control-Allow-Origin when non-empty.
func NewRouter(service *calc.Service, staticDir, corsOrigin string) http.Handler {
	mux := http.NewServeMux()
	NewHandler(service).register(mux)
	if staticDir != "" {
		mux.Handle("/", spaHandler(staticDir))
	} else {
		mux.HandleFunc("/", root)
	}
	return recoverMiddleware(logMiddleware(corsMiddleware(corsOrigin, mux)))
}

func root(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "not_found", "That endpoint does not exist.")
		return
	}
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Use GET.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"service": "precise-calculator",
		"health":  "/api/v1/health",
	})
}

func spaHandler(dir string) http.Handler {
	rootDir, err := filepath.Abs(dir)
	if err != nil {
		slog.Error("static directory", "err", err, "dir", dir)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeError(w, http.StatusInternalServerError, "internal", "Static files are unavailable.")
		})
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "not_found", "That endpoint does not exist.")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		cleaned := path.Clean("/" + r.URL.Path)
		if cleaned == "/" {
			http.ServeFile(w, r, filepath.Join(rootDir, "index.html"))
			return
		}

		rel := filepath.FromSlash(strings.TrimPrefix(cleaned, "/"))
		full := filepath.Join(rootDir, rel)
		if !inside(rootDir, full) {
			http.NotFound(w, r)
			return
		}
		info, statErr := os.Stat(full)
		if statErr != nil || info.IsDir() {
			http.ServeFile(w, r, filepath.Join(rootDir, "index.html"))
			return
		}
		if strings.HasPrefix(rel, "assets"+string(filepath.Separator)) {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		http.ServeFile(w, r, full)
	})
}

func inside(root, full string) bool {
	rel, err := filepath.Rel(root, full)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
