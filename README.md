# Exact

A calculator whose results are decimal strings, not binary floating point. `0.1 + 0.2` is `0.3`.

The React app is the keypad and the tape. The Go service owns the arithmetic. Each key that needs math is one `POST`. There is no expression parser and no operator precedence: `1 + 2 × 3` is `(1 + 2) × 3`.

## Requirements

- Go 1.27.5+
- Node.js 22+
- Docker, only if you want the single-container run

## Run it

From this directory, in two terminals:

```bash
cd backend
go run ./cmd/server
```

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` to http://localhost:8080, so the browser talks to one origin.

The API listens on `:8080` (`PORT`). `CORS_ORIGIN` defaults to `http://localhost:5173`. `STATIC_DIR`, when set, serves the built frontend from that directory.

### Docker

The image builds the UI, builds the API, and serves both on port 8080:

```bash
docker build -t precise-calculator .
docker run --rm -p 8080:8080 precise-calculator
```

Open http://localhost:8080. The image was not executed in the author's environment because the Docker daemon was not running. The Dockerfile is the build that CI does not replace.

## Tests and coverage

```bash
cd backend && go test ./... -count=1 -coverprofile=coverage.out
go tool cover -func=coverage.out

cd frontend && npm test
npm run coverage
npm run build
```

`make test` runs both suites. `make coverage` prints both reports.

## API

`Content-Type: application/json`. Operands are strings.

```bash
curl -s http://localhost:8080/api/v1/health

curl -s http://localhost:8080/api/v1/add \
  -H 'Content-Type: application/json' \
  -d '{"a":"0.1","b":"0.2"}'
# {"operation":"add","a":"0.1","b":"0.2","result":"0.3"}

curl -s http://localhost:8080/api/v1/divide \
  -H 'Content-Type: application/json' \
  -d '{"a":"10","b":"4"}'
# {"operation":"divide","a":"10","b":"4","result":"2.5"}

curl -s http://localhost:8080/api/v1/divide \
  -H 'Content-Type: application/json' \
  -d '{"a":"1","b":"0"}'
# {"error":{"code":"division_by_zero","message":"Cannot divide by zero."}}
```

A JSON number is rejected. The body must use strings, because a JSON number is already a binary float before the server can see it:

```bash
curl -s http://localhost:8080/api/v1/add \
  -H 'Content-Type: application/json' \
  -d '{"a":0.1,"b":0.2}'
```

| Method and path | Body | Notes |
| --- | --- | --- |
| `GET /api/v1/health` | | `{ "status": "ok" }` |
| `POST /api/v1/add` | `{ "a", "b" }` | Exact |
| `POST /api/v1/subtract` | `{ "a", "b" }` | Exact |
| `POST /api/v1/multiply` | `{ "a", "b" }` | Exact |
| `POST /api/v1/divide` | `{ "a", "b" }` | Rounded when the result is not finite in decimal |
| `POST /api/v1/power` | `{ "a", "b" }` | Integer powers are exact. `b` of `0.5` or `-0.5` is a square root. Other fractional powers are rejected. |
| `POST /api/v1/percent` | `{ "a", "b" }` | `a * b / 100` |
| `POST /api/v1/sqrt` | `{ "a" }` | Extra `b` is `unexpected_operand` |

Success:

```json
{ "operation": "add", "a": "0.1", "b": "0.2", "result": "0.3" }
```

Square root omits `b`. Failure:

```json
{ "error": { "code": "division_by_zero", "message": "Cannot divide by zero." } }
```

Error codes: `invalid_number`, `out_of_range`, `division_by_zero`, `negative_square_root`, `invalid_power`, `unsupported_power`, `zero_to_negative`, `exponent_out_of_range`, `overflow`, `missing_operand`, `unexpected_operand`, `unknown_field`, `invalid_json`, `body_too_large`, `unsupported_media_type`. Bodies are limited to 4 KiB. Unknown JSON fields are rejected.

`backend/openapi.yaml` is the same contract.

## Design decisions

**Decimal strings.** The wire format never uses JSON numbers. The server parses with `shopspring/decimal` and returns a string. Addition, subtraction, multiplication, and integer powers stay exact. `float64` is not used for values.

**Why not `cockroachdb/apd`.** That library's coefficient came back as zero under Go 1.27.5, so `0.1 + 0.2` became `0`. `shopspring/decimal` v1.4.0 is what the tests lock.

**Rounding.** Inexact results (division, percent, negative powers, square roots) are rounded to 34 decimal places, half away from zero. `1/3` is 34 threes. `2/3` ends in 7. `DivisionPrecision` is 35 so the extra digit is available before that rounding. Results wider than 48 characters are written in scientific notation.

**Limits.** An operand is at most 128 characters and 34 significant digits, with magnitude roughly between `1e-40` and `1e41`. Exponents must be in `[-1000, 1000]`.

**`0^0` is 1.** `0` to a negative power is an error. A negative base with a fractional exponent is an error. Fractional exponents other than exactly `±0.5` are rejected rather than approximated with a logarithm. `9^0.5` is `3`.

**Square root** is Newton's method in decimal, then the same 34-place rounding. `sqrt(2)` is locked in the tests.

**Percent on the keypad.** After `+` or `−`, a typed right-hand side is a rate of the left-hand side: `200 + 10 %` then `=` is `220`. In every other case `%` means `n / 100`. If an operator is armed and no new digits have been typed, `%` and `√` update the accumulator. `√` of a typed right-hand side keeps the pending operator.

**Repeated equals.** `2 + =` repeats the left operand, so the result is `4`. Pressing an operator twice replaces the pending operator. Pressing a different operator evaluates the pending one, then arms the new one.

**Who owns what.** The browser edits the entry, the sign, and the tape (last 20 lines, this tab only). The server does the arithmetic. Requests are queued so a fast series of keys cannot finish out of order. An error stays on the display until a digit starts a new entry. `AC` clears the calculation and keeps the tape.

**Left out on purpose.** No accounts, no saved history, no algebraic mode, no general fractional powers.

## Layout

```
backend/cmd/server          process entrypoint
backend/internal/calc       decimal arithmetic
backend/internal/httpapi    JSON API, CORS, static files
frontend/src/calculator     keypad state machine
frontend/src/api            HTTP client
frontend/src/components     calculator UI
```

The prompts used to produce this repository are in [PROMPTS.md](PROMPTS.md).
