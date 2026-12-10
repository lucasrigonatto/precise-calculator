package calc

import (
	"errors"
	"strings"
	"testing"
)

func TestAddKeepsTenthsExact(t *testing.T) {
	got := mustCalc(t, OpAdd, "0.1", "0.2")
	if got.Value != "0.3" {
		t.Fatalf("0.1 + 0.2 = %s, want 0.3", got.Value)
	}
	if got.A != "0.1" || got.B != "0.2" || got.Operation != OpAdd {
		t.Fatalf("result metadata = %+v", got)
	}
}

func TestCalculate(t *testing.T) {
	tests := []struct {
		name string
		op   Operation
		a, b string
		want string
	}{
		{name: "add", op: OpAdd, a: "2", b: "3", want: "5"},
		{name: "add negatives", op: OpAdd, a: "-8", b: "3", want: "-5"},
		{name: "subtract", op: OpSubtract, a: "10", b: "3.5", want: "6.5"},
		{name: "multiply", op: OpMultiply, a: "-4", b: "2.5", want: "-10"},
		{name: "divide exact", op: OpDivide, a: "10", b: "4", want: "2.5"},
		{name: "divide repeating rounds half up", op: OpDivide, a: "1", b: "3", want: "0." + strings.Repeat("3", 34)},
		{name: "two thirds rounds the final digit up", op: OpDivide, a: "2", b: "3", want: "0." + strings.Repeat("6", 33) + "7"},
		{name: "percent of a base", op: OpPercent, a: "200", b: "10", want: "20"},
		{name: "percent of one", op: OpPercent, a: "1", b: "50", want: "0.5"},
		{name: "integer power", op: OpPower, a: "2", b: "10", want: "1024"},
		{name: "negative integer power", op: OpPower, a: "2", b: "-1", want: "0.5"},
		{name: "negative base to odd power", op: OpPower, a: "-2", b: "3", want: "-8"},
		{name: "negative base to even power", op: OpPower, a: "-2", b: "2", want: "4"},
		{name: "zero to the zero is one", op: OpPower, a: "0", b: "0", want: "1"},
		{name: "square root of a perfect square", op: OpSqrt, a: "9", b: "", want: "3"},
		{name: "square root of zero", op: OpSqrt, a: "0", b: "", want: "0"},
		{name: "half power uses square root", op: OpPower, a: "9", b: "0.5", want: "3"},
		{name: "canonical operands", op: OpAdd, a: " 01.50 ", b: "+2.500", want: "4"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := mustCalc(t, tt.op, tt.a, tt.b)
			if got.Value != tt.want {
				t.Fatalf("got %s, want %s", got.Value, tt.want)
			}
		})
	}
}

func TestSquareRootOfTwo(t *testing.T) {
	got := mustCalc(t, OpSqrt, "2", "")
	const prefix = "1.41421356237309504880168872420969"
	if !strings.HasPrefix(got.Value, prefix) || len(got.Value) < len(prefix) {
		t.Fatalf("sqrt(2) = %s, want a prefix of %s", got.Value, prefix)
	}
}

func TestCanonicalFormatting(t *testing.T) {
	got := mustCalc(t, OpAdd, "1.50", "0")
	if got.A != "1.5" || got.B != "0" || got.Value != "1.5" {
		t.Fatalf("canonical form = %+v", got)
	}
}

func TestErrors(t *testing.T) {
	svc := NewService()
	tests := []struct {
		name    string
		op      Operation
		a, b    string
		wantErr error
	}{
		{name: "divide by zero", op: OpDivide, a: "1", b: "0", wantErr: ErrDivisionByZero},
		{name: "zero divided by zero", op: OpDivide, a: "0", b: "0", wantErr: ErrDivisionByZero},
		{name: "negative square root", op: OpSqrt, a: "-4", wantErr: ErrNegativeSquareRoot},
		{name: "negative base fractional power", op: OpPower, a: "-4", b: "0.5", wantErr: ErrInvalidPower},
		{name: "other fractional powers are rejected", op: OpPower, a: "2", b: "0.3", wantErr: ErrUnsupportedPower},
		{name: "zero to a negative power", op: OpPower, a: "0", b: "-1", wantErr: ErrZeroToNegative},
		{name: "exponent too large", op: OpPower, a: "2", b: "1001", wantErr: ErrExponentRange},
		{name: "exponent too small", op: OpPower, a: "2", b: "-1001", wantErr: ErrExponentRange},
		{name: "words", op: OpAdd, a: "nope", b: "1", wantErr: ErrInvalidNumber},
		{name: "blank", op: OpAdd, a: "   ", b: "1", wantErr: ErrInvalidNumber},
		{name: "second operand blank", op: OpSubtract, a: "1", b: "", wantErr: ErrInvalidNumber},
		{name: "infinity", op: OpAdd, a: "Infinity", b: "1", wantErr: ErrInvalidNumber},
		{name: "nan", op: OpAdd, a: "NaN", b: "1", wantErr: ErrInvalidNumber},
		{name: "two dots", op: OpAdd, a: "1.2.3", b: "1", wantErr: ErrInvalidNumber},
		{name: "too many significant digits", op: OpAdd, a: strings.Repeat("9", 35), b: "1", wantErr: ErrOutOfRange},
		{name: "magnitude too large", op: OpAdd, a: "1e50", b: "1", wantErr: ErrOutOfRange},
		{name: "unknown operation", op: Operation("mod"), a: "1", b: "1", wantErr: errUnknownOperation},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := svc.Calculate(tt.op, tt.a, tt.b)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("err = %v, want %v", err, tt.wantErr)
			}
		})
	}
}

func TestLargePowerUsesScientificNotation(t *testing.T) {
	got := mustCalc(t, OpPower, "2", "200")
	if !strings.ContainsAny(got.Value, "eE") {
		t.Fatalf("expected scientific notation, got %s", got.Value)
	}
	if !strings.HasPrefix(strings.ToLower(got.Value), "1.606938044258990") {
		t.Fatalf("2^200 = %s", got.Value)
	}
}

func TestUnaryResultOmitsSecondOperand(t *testing.T) {
	got := mustCalc(t, OpSqrt, "4", "")
	if got.B != "" || got.Value != "2" {
		t.Fatalf("sqrt result = %+v", got)
	}
}

func mustCalc(t *testing.T, op Operation, a, b string) Result {
	t.Helper()
	got, err := NewService().Calculate(op, a, b)
	if err != nil {
		t.Fatalf("Calculate(%s, %q, %q) error = %v", op, a, b, err)
	}
	return got
}
