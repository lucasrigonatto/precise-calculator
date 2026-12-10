package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/lucasrigonatto/precise-calculator/backend/internal/calc"
)

// Handler serves the calculator API.
type Handler struct {
	svc *calc.Service
}

// NewHandler returns a handler that evaluates operations with svc.
func NewHandler(svc *calc.Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) register(mux *http.ServeMux) {
	mux.HandleFunc("/api/v1/health", h.health)
	for _, route := range []struct {
		path  string
		op    calc.Operation
		unary bool
	}{
		{"/api/v1/add", calc.OpAdd, false},
		{"/api/v1/subtract", calc.OpSubtract, false},
		{"/api/v1/multiply", calc.OpMultiply, false},
		{"/api/v1/divide", calc.OpDivide, false},
		{"/api/v1/power", calc.OpPower, false},
		{"/api/v1/percent", calc.OpPercent, false},
		{"/api/v1/sqrt", calc.OpSqrt, true},
	} {
		mux.HandleFunc(route.path, h.operation(route.op, route.unary))
	}
}

func (h *Handler) health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Use GET.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) operation(op calc.Operation, unary bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Use POST.")
			return
		}

		req, err := decodeRequest(w, r)
		if err != nil {
			writeStatus(w, err)
			return
		}
		if req.A == nil {
			writeError(w, http.StatusBadRequest, "missing_operand", `Operand "a" is required.`)
			return
		}
		if unary {
			if req.B != nil {
				writeError(w, http.StatusBadRequest, "unexpected_operand", `Square root takes only operand "a".`)
				return
			}
			h.respond(w, op, *req.A, "")
			return
		}
		if req.B == nil {
			writeError(w, http.StatusBadRequest, "missing_operand", `Operand "b" is required.`)
			return
		}
		h.respond(w, op, *req.A, *req.B)
	}
}

func (h *Handler) respond(w http.ResponseWriter, op calc.Operation, a, b string) {
	result, err := h.svc.Calculate(op, a, b)
	if err != nil {
		status, code, message := mapCalcError(err)
		writeError(w, status, code, message)
		return
	}
	body := successBody{
		Operation: string(result.Operation),
		A:         result.A,
		Result:    result.Value,
	}
	if result.B != "" {
		b := result.B
		body.B = &b
	}
	writeJSON(w, http.StatusOK, body)
}

type operationRequest struct {
	A *string `json:"a"`
	B *string `json:"b"`
}

type successBody struct {
	Operation string  `json:"operation"`
	A         string  `json:"a"`
	B         *string `json:"b,omitempty"`
	Result    string  `json:"result"`
}

type errorBody struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type statusError struct {
	status  int
	code    string
	message string
}

func (e *statusError) Error() string { return e.message }

func decodeRequest(w http.ResponseWriter, r *http.Request) (operationRequest, error) {
	if ct := r.Header.Get("Content-Type"); ct != "" && !strings.Contains(strings.ToLower(ct), "application/json") {
		return operationRequest{}, &statusError{
			status:  http.StatusUnsupportedMediaType,
			code:    "unsupported_media_type",
			message: "Content-Type must be application/json.",
		}
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()

	var req operationRequest
	if err := dec.Decode(&req); err != nil {
		return operationRequest{}, decodeError(err)
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return operationRequest{}, &statusError{
			status:  http.StatusBadRequest,
			code:    "invalid_json",
			message: "Request body must be a single JSON object.",
		}
	}
	return req, nil
}

func decodeError(err error) error {
	var maxBytes *http.MaxBytesError
	var typeErr *json.UnmarshalTypeError
	switch {
	case errors.As(err, &maxBytes):
		return &statusError{status: http.StatusRequestEntityTooLarge, code: "body_too_large", message: "Request body must be 4KB or smaller."}
	case errors.Is(err, io.EOF):
		return &statusError{status: http.StatusBadRequest, code: "invalid_json", message: "Request body must be a JSON object."}
	case errors.As(err, &typeErr) && typeErr.Value == "number":
		return &statusError{
			status:  http.StatusBadRequest,
			code:    "invalid_number",
			message: `Operands must be JSON strings such as "0.1", not JSON numbers. Strings keep decimal values exact.`,
		}
	case strings.Contains(err.Error(), "unknown field"):
		return &statusError{status: http.StatusBadRequest, code: "unknown_field", message: "The request has a field this endpoint does not accept."}
	default:
		return &statusError{status: http.StatusBadRequest, code: "invalid_json", message: "Request body must be a JSON object of decimal strings."}
	}
}

func mapCalcError(err error) (int, string, string) {
	switch {
	case errors.Is(err, calc.ErrInvalidNumber):
		return http.StatusBadRequest, "invalid_number", "Enter a decimal number, for example 0.1 or 42."
	case errors.Is(err, calc.ErrOutOfRange):
		return http.StatusBadRequest, "out_of_range", "Use at most 34 significant digits, between about 1e-40 and 1e41."
	case errors.Is(err, calc.ErrDivisionByZero):
		return http.StatusBadRequest, "division_by_zero", "Cannot divide by zero."
	case errors.Is(err, calc.ErrNegativeSquareRoot):
		return http.StatusBadRequest, "negative_square_root", "Cannot take the square root of a negative number."
	case errors.Is(err, calc.ErrInvalidPower):
		return http.StatusBadRequest, "invalid_power", "Cannot raise a negative number to a fractional power."
	case errors.Is(err, calc.ErrUnsupportedPower):
		return http.StatusBadRequest, "unsupported_power", "Only integer exponents and halves (0.5) are supported, so the result stays exact."
	case errors.Is(err, calc.ErrZeroToNegative):
		return http.StatusBadRequest, "zero_to_negative", "Cannot raise zero to a negative exponent."
	case errors.Is(err, calc.ErrExponentRange):
		return http.StatusBadRequest, "exponent_out_of_range", "Exponent must be between -1000 and 1000."
	case errors.Is(err, calc.ErrOverflow):
		return http.StatusBadRequest, "overflow", "That result is too large."
	default:
		return http.StatusInternalServerError, "internal", "Something went wrong."
	}
}

func writeStatus(w http.ResponseWriter, err error) {
	var se *statusError
	if errors.As(err, &se) {
		writeError(w, se.status, se.code, se.message)
		return
	}
	writeError(w, http.StatusInternalServerError, "internal", "Something went wrong.")
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	var body errorBody
	body.Error.Code = code
	body.Error.Message = message
	writeJSON(w, status, body)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		return
	}
}
