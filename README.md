# Exact

Exact is my submission for the Sezzle Junior Software Engineer assignment: a full-stack calculator. React draws the keypad and the tape. A Go service does the arithmetic. The page calls that API and renders the JSON it gets back. It does not calculate the result itself.

The assignment asks for a frontend that consumes a backend, with the basic operations, careful input handling, tests, and a design a reviewer can follow. I kept the arithmetic on the server for that reason, and for a second one: a calculator that uses binary floats cannot add 0.1 and 0.2. Operands and results stay decimal strings from the key to the response, so `0.1 + 0.2` is `0.3`. Addition, subtraction, multiplication, and integer powers stay exact. Division, roots, and percentages are rounded on purpose, and the tests lock those strings.

Each key that needs a result is one request. The next operator commits the operation already on screen, so `1 + 2 × 3` is `(1 + 2) × 3`. There is no expression parser. The tape shows one line per request, which makes the round trip easy to see.

![Exact, showing 0.1 + 0.2 = 0.3](docs/preview.png)

## Requirements

- Go 1.27.5 or newer
- Node.js 22 or newer
- Docker, only for the single-container run

## Run it

Use two terminals from the repository root.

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

The API listens on `:8080`. Set `PORT` to change it. `CORS_ORIGIN` defaults to `http://localhost:5173` and matters only when the page is served from somewhere else.

To serve the built page from the API process, build the frontend first and point `STATIC_DIR` at `dist`. The path is relative to the directory where the server starts:

```bash
cd frontend
npm run build

cd ../backend
STATIC_DIR=../frontend/dist go run ./cmd/server
```

Then open http://localhost:8080.

### Docker

The image builds the UI, builds the API, and serves both on port 8080.

```bash
docker build -t precise-calculator .
docker run --rm -p 8080:8080 precise-calculator
```

Open http://localhost:8080. The container serves the page and the API together, and its health check calls `/api/v1/health`.

## Tests

From the repository root:

```bash
make test
make coverage
```

`make test` runs both suites. `make coverage` prints both reports.

The same commands, one side at a time:

```bash
cd backend
go test ./... -count=1 -coverprofile=coverage.out
go tool cover -func=coverage.out

cd frontend
npm test
npm run coverage
npm run build
```

`npm run build` typechecks the page and produces `frontend/dist`.

## API

`Content-Type: application/json`. Operands are strings.

A JSON number is rejected. Once `0.1` has been parsed as a JSON number, the exact decimal is already gone, and the server cannot recover it.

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

curl -s http://localhost:8080/api/v1/add \
  -H 'Content-Type: application/json' \
  -d '{"a":0.1,"b":0.2}'
# 400 invalid_number — operands must be JSON strings
```

Square root takes only `a`. Its success response omits `b`. Every failure uses the same shape: `{ "error": { "code", "message" } }`.

| Method and path | Body | Result |
| --- | --- | --- |
| `GET /api/v1/health` | | `{ "status": "ok" }` |
| `POST /api/v1/add` | `{ "a", "b" }` | Exact sum |
| `POST /api/v1/subtract` | `{ "a", "b" }` | Exact difference |
| `POST /api/v1/multiply` | `{ "a", "b" }` | Exact product |
| `POST /api/v1/divide` | `{ "a", "b" }` | Quotient. Rounded to 34 decimal places when it does not terminate sooner |
| `POST /api/v1/power` | `{ "a", "b" }` | Exact for an integer exponent. `0.5` and `-0.5` use the square root. Any other fraction is rejected |
| `POST /api/v1/percent` | `{ "a", "b" }` | `a * b / 100` |
| `POST /api/v1/sqrt` | `{ "a" }` | Square root. An extra `b` is `unexpected_operand` |

Request bodies are limited to 4096 bytes. Unknown JSON fields are rejected.

Error codes: `invalid_number`, `out_of_range`, `division_by_zero`, `negative_square_root`, `invalid_power`, `unsupported_power`, `zero_to_negative`, `exponent_out_of_range`, `overflow`, `missing_operand`, `unexpected_operand`, `unknown_field`, `invalid_json`, `body_too_large`, `unsupported_media_type`, `method_not_allowed`, `not_found`, `internal`.

`backend/openapi.yaml` describes the same contract.

## Design decisions

**Decimal strings.** `shopspring/decimal` v1.4.0 parses each operand, and the handler writes the result back as a string. Addition, subtraction, multiplication, and integer powers stay exact. Values do not pass through `float64`.

`cockroachdb/apd` was the first library tried. Under Go 1.27.5 its coefficient came back as zero, so `0.1 + 0.2` returned `0` and a parsed divisor of `4` behaved as division by zero. The implementation moved to shopspring/decimal, and the tests lock the strings that must come back.

**Rounding.** An inexact result keeps 34 digits after the decimal point and rounds half away from zero. `1/3` is 34 threes. `2/3` ends in 7, because the following digit is 6. Division computes one extra digit so that rounding can see it. A result whose plain form would exceed 48 characters is written in scientific notation.

**Limits.** An operand may be at most 128 characters and 34 significant digits, with magnitude roughly between `1e-40` and `1e41`. Exponents must be in `[-1000, 1000]`. Outside those bounds the API returns an error.

**Powers.** `0^0` is defined as 1, which is the usual calculator convention, and it is stated here so the choice is not implicit. Zero to a negative power is an error. A negative base with a fractional exponent is an error. A fractional exponent other than exactly `±0.5` is rejected rather than approximated with a logarithm. `9^0.5` is `3`, because that path is the square root.

**Square root.** Newton's method, in decimal, followed by the same 34-place rounding. The tests pin `sqrt(2)` to the prefix `1.41421356237309504880168872420969`.

**Percent.** The endpoint is always `a * b / 100`. The keypad adds the convention of a handheld calculator. After `+` or `−`, a typed right-hand side is a rate of the left-hand side: `200 + 10 %` then `=` is `220`, because 10% of 200 is 20 and that 20 replaces the typed entry. In every other case `%` divides the number on screen by 100. If an operator is armed and no new digits have been typed, `%` and `√` update the stored value. `√` of a typed right-hand side keeps the pending operator.

**Equals and chained operators.** `2 + =` repeats the left operand, so the result is `4`. Pressing the armed operator again replaces it and does not evaluate. Pressing a different operator evaluates the pending operation, then arms the new one.

**Visual system.** The page uses the colors Sezzle publishes for its brand: deep purple `#382757` for type, purple `#8333D4` for the operators, mint `#29D3A2` for the equals key and the rule under the title, and the soft peach and salmon for the secondary keys. The four-color mark is those same swatches. It is not the Sezzle logo, and the page does not present itself as a Sezzle product.

**Responsibilities.** The browser edits the entry, the sign, and the tape. The tape keeps the last 20 lines for the current tab, and clicking a line recalls that result. The server owns the arithmetic. Requests are queued, so a fast series of keys cannot finish out of order. An error stays on the status line until a digit or a decimal point starts a new entry. `AC` clears the calculation and keeps the tape.

Accounts, persisted history, and an algebraic expression mode are omitted. They would hide the request that each key makes.

## Layout

```
backend/cmd/server          process entrypoint
backend/internal/calc       decimal arithmetic
backend/internal/httpapi    JSON API, CORS, and static files
frontend/src/calculator     keypad state, before any HTTP
frontend/src/api            client: post a string, read a string
frontend/src/components     keypad and tape
```

The prompts used to produce this repository are in [PROMPTS.md](PROMPTS.md).
