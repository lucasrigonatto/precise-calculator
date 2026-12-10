# Exact

I wanted a calculator that can add 0.1 and 0.2 and get 0.3.

The page you see is only the keypad and a tape of what you just did. Every time a key needs a result, the browser sends the operands to a Go API as decimal strings and prints the string that comes back. Nothing on the page is calculated with JavaScript numbers, because those are binary floats and they get this wrong.

Operations run as you type them. Pressing the next operator commits the one that is already waiting, so `1 + 2 × 3` is `(1 + 2) × 3`, which is 12. I kept it that way on purpose. An expression parser would hide the moment the request happens, and the interesting part of this project is that each key is one request.

## Run it

You need Go 1.27.5 or newer, and Node.js 22. I use two processes in development so I can restart either one without touching the other.

```bash
cd backend
go run ./cmd/server
```

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The dev server forwards `/api` to http://localhost:8080, so the browser only talks to one origin.

The API listens on port 8080. Override it with `PORT`. `CORS_ORIGIN` defaults to `http://localhost:5173`, which only matters if you open the API from another origin. Set `STATIC_DIR` to a built `frontend/dist` when you want this same process to serve the page.

### One container

The Dockerfile builds the UI, builds the API, and serves both on port 8080:

```bash
docker build -t precise-calculator .
docker run --rm -p 8080:8080 precise-calculator
```

Then open http://localhost:8080. I checked that the base image tags exist. I did not boot the container here, because Docker was not running on my machine.

## Tests

`make test` runs both suites. `make coverage` prints the coverage reports.

If you want one side only:

```bash
cd backend && go test ./... -count=1 -coverprofile=coverage.out
go tool cover -func=coverage.out

cd frontend && npm test
npm run coverage
```

`npm run build` is the production build of the page. I treat a failing build the same as a failing test.

## API

Send `Content-Type: application/json`. `a` and `b` are strings. I reject JSON numbers on purpose: by the time the server sees `0.1` as a JSON number, the exact decimal is already gone.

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
# 400, code invalid_number, asking for strings
```

Square root takes only `a`. A successful square root leaves `b` out of the JSON. The same error shape is used everywhere: `{ "error": { "code", "message" } }`.

| Method and path | Body | What you get |
| --- | --- | --- |
| `GET /api/v1/health` | | `{ "status": "ok" }` |
| `POST /api/v1/add` | `{ "a", "b" }` | Exact sum |
| `POST /api/v1/subtract` | `{ "a", "b" }` | Exact difference |
| `POST /api/v1/multiply` | `{ "a", "b" }` | Exact product |
| `POST /api/v1/divide` | `{ "a", "b" }` | Quotient, rounded to 34 decimal places when it does not end sooner |
| `POST /api/v1/power` | `{ "a", "b" }` | Exact for integer exponents. `0.5` and `-0.5` use the square root. Any other fraction is rejected |
| `POST /api/v1/percent` | `{ "a", "b" }` | `a * b / 100` |
| `POST /api/v1/sqrt` | `{ "a" }` | Square root. Sending `b` as well is `unexpected_operand` |

The bodies are capped at 4 KiB, and a field the endpoint does not know is rejected. The codes you can get back are `invalid_number`, `out_of_range`, `division_by_zero`, `negative_square_root`, `invalid_power`, `unsupported_power`, `zero_to_negative`, `exponent_out_of_range`, `overflow`, `missing_operand`, `unexpected_operand`, `unknown_field`, `invalid_json`, `body_too_large`, and `unsupported_media_type`.

The same routes are written out in `backend/openapi.yaml`.

## What I decided, and why

**Strings on the wire.** `shopspring/decimal` parses the string and the handler writes a string back. Add, subtract, multiply, and integer powers stay exact. I do not pass a value through `float64`.

I tried `cockroachdb/apd` first. On Go 1.27.5 every coefficient came back as zero, so `0.1 + 0.2` was `0` and division by a parsed `4` looked like division by zero. I switched to shopspring/decimal v1.4.0 and locked the results in tests so that regression cannot sneak back.

**Rounding.** When a result does not come out even, I keep 34 digits after the decimal point and round half away from zero. `1/3` is 34 threes. `2/3` ends in 7, because the next digit was 6. Division works one digit past that, so the rounding has something to look at. If the plain digits would run past 48 characters, I print scientific notation instead of a wall of zeros.

**How big a number can be.** An operand can be 128 characters and 34 significant digits, roughly from `1e-40` to `1e41`. An exponent has to sit between -1000 and 1000. Past that I would rather return an error than guess.

**Powers I will and will not do.** `0^0` is 1. I picked that because a calculator key has to do something, and I say so here instead of leaving it undefined. Zero to a negative power is an error. A negative base with a fractional exponent is an error. Fractions other than exactly `±0.5` are rejected. I did not want a logarithm quietly rounding the answer. `9^0.5` is exactly 3, because that path is the square root.

**Square root** is Newton's method in decimal, then the same 34-place rounding. The tests pin the opening digits of `sqrt(2)`.

**The percent key is not the same thing as the percent endpoint.** The endpoint is always `a * b / 100`. The keypad adds a habit people expect from a handheld calculator: after `+` or `−`, the number you typed is a rate of the left side. `200 + 10 %` then `=` is 220, because 10% of 200 is 20 and that 20 replaces what you typed. In every other situation `%` means "divide the number on screen by 100". If an operator is waiting and you have not typed a new number, `%` and `√` change the value already stored. `√` of a number you just typed keeps the operator that was waiting.

**Equals repeats the left side when you have not typed a right side.** `2 + =` is 4. Pressing the same operator again only changes which operator is armed. Pressing a different one evaluates what was waiting, then arms the new one.

**Who remembers what.** The browser owns the digits you are typing, the sign, and the tape. The tape keeps the last 20 lines for this tab and forgets them on refresh. Click a line to drop that result back onto the screen. The server owns the arithmetic. Requests wait in a queue, so mashing keys cannot finish out of order. If something fails, the status line keeps the message until you type a digit or a decimal point. `AC` clears the calculation and leaves the tape alone.

I left out accounts, saved history, and a full expression mode. Those would be a different product, and they would make the arithmetic harder to see.

## Where to look

```
backend/cmd/server          process entrypoint
backend/internal/calc       the arithmetic
backend/internal/httpapi    JSON API, CORS, static files
frontend/src/calculator     what each key does, before any HTTP
frontend/src/api            the client that posts a string and reads a string
frontend/src/components     the keypad and the tape
```

The prompts I used are in [PROMPTS.md](PROMPTS.md).
