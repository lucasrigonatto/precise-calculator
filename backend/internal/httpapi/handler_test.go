package httpapi

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/lucasrigonatto/precise-calculator/backend/internal/calc"
)

func TestMain(m *testing.M) {
	slog.SetDefault(slog.New(slog.DiscardHandler))
	os.Exit(m.Run())
}

func TestHealthAndRoot(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "http://localhost:5173")

	rec := request(t, h, http.MethodGet, "/api/v1/health", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("health status = %d", rec.Code)
	}
	var health map[string]string
	decode(t, rec, &health)
	if health["status"] != "ok" {
		t.Fatalf("health = %v", health)
	}

	rec = request(t, h, http.MethodPost, "/api/v1/health", "")
	if rec.Code != http.StatusMethodNotAllowed || errorCode(t, rec) != "method_not_allowed" {
		t.Fatalf("health method = %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Allow") != http.MethodGet {
		t.Fatalf("Allow = %q", rec.Header().Get("Allow"))
	}

	rec = request(t, h, http.MethodGet, "/", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("root status = %d body %s", rec.Code, rec.Body.String())
	}

	rec = request(t, h, http.MethodGet, "/api/v1/missing", "")
	if rec.Code != http.StatusNotFound || errorCode(t, rec) != "not_found" {
		t.Fatalf("missing = %d %s", rec.Code, rec.Body.String())
	}
}

func TestOperations(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "")
	tests := []struct {
		path string
		body string
		want string
	}{
		{path: "/api/v1/add", body: `{"a":"0.1","b":"0.2"}`, want: "0.3"},
		{path: "/api/v1/subtract", body: `{"a":"5","b":"2"}`, want: "3"},
		{path: "/api/v1/multiply", body: `{"a":"6","b":"7"}`, want: "42"},
		{path: "/api/v1/divide", body: `{"a":"10","b":"4"}`, want: "2.5"},
		{path: "/api/v1/power", body: `{"a":"2","b":"8"}`, want: "256"},
		{path: "/api/v1/percent", body: `{"a":"200","b":"15"}`, want: "30"},
		{path: "/api/v1/sqrt", body: `{"a":"9"}`, want: "3"},
	}
	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			rec := request(t, h, http.MethodPost, tt.path, tt.body)
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
			}
			var body successBody
			decode(t, rec, &body)
			if body.Result != tt.want {
				t.Fatalf("result %s, want %s", body.Result, tt.want)
			}
			if !strings.Contains(rec.Header().Get("Content-Type"), "application/json") {
				t.Fatalf("content type %s", rec.Header().Get("Content-Type"))
			}
		})
	}
}

func TestRejectsBadRequests(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "http://localhost:5173")
	tests := []struct {
		name   string
		method string
		path   string
		body   string
		ctype  string
		status int
		code   string
	}{
		{name: "division by zero", method: http.MethodPost, path: "/api/v1/divide", body: `{"a":"1","b":"0"}`, status: 400, code: "division_by_zero"},
		{name: "negative root", method: http.MethodPost, path: "/api/v1/sqrt", body: `{"a":"-9"}`, status: 400, code: "negative_square_root"},
		{name: "json numbers", method: http.MethodPost, path: "/api/v1/add", body: `{"a":0.1,"b":0.2}`, status: 400, code: "invalid_number"},
		{name: "unknown field", method: http.MethodPost, path: "/api/v1/add", body: `{"a":"1","b":"2","c":"3"}`, status: 400, code: "unknown_field"},
		{name: "missing b", method: http.MethodPost, path: "/api/v1/add", body: `{"a":"1"}`, status: 400, code: "missing_operand"},
		{name: "null a", method: http.MethodPost, path: "/api/v1/sqrt", body: `{"a":null}`, status: 400, code: "missing_operand"},
		{name: "sqrt rejects b", method: http.MethodPost, path: "/api/v1/sqrt", body: `{"a":"4","b":"2"}`, status: 400, code: "unexpected_operand"},
		{name: "get is not allowed", method: http.MethodGet, path: "/api/v1/add", status: 405, code: "method_not_allowed"},
		{name: "text body", method: http.MethodPost, path: "/api/v1/add", body: `{"a":"1","b":"2"}`, ctype: "text/plain", status: 415, code: "unsupported_media_type"},
		{name: "empty body", method: http.MethodPost, path: "/api/v1/add", body: ``, status: 400, code: "invalid_json"},
		{name: "trailing value", method: http.MethodPost, path: "/api/v1/add", body: `{"a":"1","b":"2"}{"a":"1","b":"1"}`, status: 400, code: "invalid_json"},
		{name: "invalid power", method: http.MethodPost, path: "/api/v1/power", body: `{"a":"-8","b":"0.5"}`, status: 400, code: "invalid_power"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, strings.NewReader(tt.body))
			if tt.ctype != "" {
				req.Header.Set("Content-Type", tt.ctype)
			} else if tt.body != "" || tt.method == http.MethodPost {
				req.Header.Set("Content-Type", "application/json")
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != tt.status || errorCode(t, rec) != tt.code {
				t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), tt.status, tt.code)
			}
		})
	}
}

func TestJSONNumberMessageExplainsWhy(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "")
	rec := request(t, h, http.MethodPost, "/api/v1/add", `{"a":0.1,"b":0.2}`)
	if !strings.Contains(rec.Body.String(), "JSON strings") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestCORSPreflight(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "http://localhost:5173")
	req := httptest.NewRequest(http.MethodOptions, "/api/v1/add", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status %d", rec.Code)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "http://localhost:5173" {
		t.Fatalf("origin %s", rec.Header().Get("Access-Control-Allow-Origin"))
	}
}

func TestBodyTooLarge(t *testing.T) {
	h := NewRouter(calc.NewService(), "", "")
	body := `{"a":"` + strings.Repeat("1", 5000) + `","b":"1"}`
	rec := request(t, h, http.MethodPost, "/api/v1/add", body)
	if rec.Code != http.StatusRequestEntityTooLarge && rec.Code != http.StatusBadRequest {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	code := errorCode(t, rec)
	if code != "body_too_large" && code != "invalid_json" && code != "out_of_range" && code != "invalid_number" {
		t.Fatalf("code %s body %s", code, rec.Body.String())
	}
}

func TestStaticFiles(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "web")
	if err := os.Mkdir(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "index.html"), []byte("INDEX"), 0o644); err != nil {
		t.Fatal(err)
	}
	assets := filepath.Join(root, "assets")
	if err := os.Mkdir(assets, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assets, "app.js"), []byte("APP"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(parent, "secret.txt"), []byte("SECRET"), 0o644); err != nil {
		t.Fatal(err)
	}

	h := NewRouter(calc.NewService(), root, "")

	rec := request(t, h, http.MethodGet, "/assets/app.js", "")
	if rec.Code != http.StatusOK || rec.Body.String() != "APP" {
		t.Fatalf("asset = %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") == "" {
		t.Fatal("expected cache header on hashed assets")
	}

	rec = request(t, h, http.MethodGet, "/unknown", "")
	if rec.Code != http.StatusOK || rec.Body.String() != "INDEX" {
		t.Fatalf("spa fallback = %d %s", rec.Code, rec.Body.String())
	}

	rec = request(t, h, http.MethodGet, "/../secret.txt", "")
	if strings.Contains(rec.Body.String(), "SECRET") {
		t.Fatalf("path traversal served secret: %s", rec.Body.String())
	}

	rec = request(t, h, http.MethodGet, "/api/v1/nope", "")
	if rec.Code != http.StatusNotFound || errorCode(t, rec) != "not_found" {
		t.Fatalf("api miss = %d %s", rec.Code, rec.Body.String())
	}
}

func TestPanicBecomesJSON(t *testing.T) {
	h := recoverMiddleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))
	rec := request(t, h, http.MethodGet, "/", "")
	if rec.Code != http.StatusInternalServerError || errorCode(t, rec) != "internal" {
		t.Fatalf("panic response = %d %s", rec.Code, rec.Body.String())
	}
}

func request(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder, dest any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), dest); err != nil {
		t.Fatalf("decode %s: %v", rec.Body.String(), err)
	}
}

func errorCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body errorBody
	decode(t, rec, &body)
	return body.Error.Code
}
