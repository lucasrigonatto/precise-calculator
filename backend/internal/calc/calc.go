// Package calc evaluates calculator operations with base-10 arithmetic.
//
// Operands and results are decimal strings. Values never pass through
// float64, so 0.1 + 0.2 is 0.3 rather than a binary approximation.
package calc

import (
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/shopspring/decimal"
)

const (
	// resultScale is the number of digits kept after the decimal point when an
	// operation does not divide evenly. Addition, subtraction, multiplication,
	// and integer powers stay exact and are not forced onto this scale.
	resultScale int32 = 34

	maxOperandLength     = 128
	maxSignificantDigits = 34
	// maxMagnitude and minMagnitude bound the adjusted exponent of an operand
	// (roughly its power of ten).
	maxMagnitude     int64 = 42
	minMagnitude     int64 = -40
	maxAbsExponent   int64 = 1000
	plainDigitBudget       = 48
)

func init() {
	// Div stops at this many decimal places. One extra place lets the final
	// Round call see the digit it needs for half-away-from-zero.
	decimal.DivisionPrecision = int(resultScale) + 1
}

var (
	// ErrInvalidNumber means the operand is not a decimal literal.
	ErrInvalidNumber = errors.New("invalid number")
	// ErrOutOfRange means the operand is a decimal, but it has too many
	// significant digits or sits outside the supported magnitude.
	ErrOutOfRange = errors.New("number out of range")
	// ErrDivisionByZero means a divisor was zero.
	ErrDivisionByZero = errors.New("division by zero")
	// ErrNegativeSquareRoot means sqrt was asked for a negative value.
	ErrNegativeSquareRoot = errors.New("square root of a negative number")
	// ErrInvalidPower means a negative base was raised to a fractional exponent.
	ErrInvalidPower = errors.New("invalid power")
	// ErrUnsupportedPower means the exponent is fractional and not exactly 1/2.
	// Those are rejected so a result is never a rounded logarithm in disguise.
	ErrUnsupportedPower = errors.New("unsupported power")
	// ErrZeroToNegative means the base was zero and the exponent was negative.
	ErrZeroToNegative = errors.New("zero raised to a negative exponent")
	// ErrExponentRange means the exponent was outside [-1000, 1000].
	ErrExponentRange = errors.New("exponent out of range")
	// ErrOverflow means the result is too large to represent.
	ErrOverflow = errors.New("overflow")

	errUnknownOperation = errors.New("unknown operation")

	// unsignedPattern matches a decimal literal after a leading sign was removed.
	unsignedPattern = regexp.MustCompile(`^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$`)
	half            = decimal.RequireFromString("0.5")
)

// Operation names the arithmetic the API exposes.
type Operation string

const (
	OpAdd      Operation = "add"
	OpSubtract Operation = "subtract"
	OpMultiply Operation = "multiply"
	OpDivide   Operation = "divide"
	OpPower    Operation = "power"
	OpPercent  Operation = "percent"
	OpSqrt     Operation = "sqrt"
)

// Result is one successful evaluation. A and B are the canonical operands
// that were actually used; B is empty for a unary operation.
type Result struct {
	Operation Operation
	A         string
	B         string
	Value     string
}

// Service evaluates calculator operations. The zero value is ready to use.
type Service struct{}

// NewService returns a calculator. Rounding for inexact results is half away
// from zero, at resultScale digits after the decimal point.
func NewService() *Service {
	return &Service{}
}

// Calculate evaluates op. bRaw is ignored for square root.
func (s *Service) Calculate(op Operation, aRaw, bRaw string) (Result, error) {
	switch op {
	case OpAdd, OpSubtract, OpMultiply, OpDivide, OpPercent, OpPower:
		return s.binary(op, aRaw, bRaw)
	case OpSqrt:
		return s.sqrt(aRaw)
	default:
		return Result{}, errUnknownOperation
	}
}

func (s *Service) binary(op Operation, aRaw, bRaw string) (Result, error) {
	a, err := parse(aRaw)
	if err != nil {
		return Result{}, err
	}
	b, err := parse(bRaw)
	if err != nil {
		return Result{}, err
	}

	var (
		value decimal.Decimal
	)
	switch op {
	case OpAdd:
		value = a.Add(b)
	case OpSubtract:
		value = a.Sub(b)
	case OpMultiply:
		value = a.Mul(b)
	case OpDivide:
		if b.IsZero() {
			return Result{}, ErrDivisionByZero
		}
		value = a.Div(b).Round(resultScale)
	case OpPercent:
		// percent(base, rate) = base * rate / 100.
		value = a.Mul(b).Div(decimal.NewFromInt(100)).Round(resultScale)
	case OpPower:
		return power(a, b)
	default:
		return Result{}, errUnknownOperation
	}
	return finish(op, a, b, value)
}

func (s *Service) sqrt(aRaw string) (Result, error) {
	a, err := parse(aRaw)
	if err != nil {
		return Result{}, err
	}
	value, err := sqrt(a)
	if err != nil {
		return Result{}, err
	}
	return finish(OpSqrt, a, decimal.Decimal{}, value)
}

func power(a, b decimal.Decimal) (Result, error) {
	limit := decimal.NewFromInt(maxAbsExponent)
	if b.Abs().Cmp(limit) > 0 {
		return Result{}, ErrExponentRange
	}
	// Handheld calculators define 0^0 as 1. The choice is explicit because
	// the operation is otherwise undefined.
	if a.IsZero() && b.IsZero() {
		return finish(OpPower, a, b, decimal.NewFromInt(1))
	}
	if a.IsZero() && b.IsNegative() {
		return Result{}, ErrZeroToNegative
	}

	negativeHalf := half.Neg()
	if b.Equal(half) || b.Equal(negativeHalf) {
		if a.IsNegative() {
			return Result{}, ErrInvalidPower
		}
		root, err := sqrt(a)
		if err != nil {
			return Result{}, err
		}
		if b.IsNegative() {
			if root.IsZero() {
				return Result{}, ErrDivisionByZero
			}
			root = decimal.NewFromInt(1).Div(root).Round(resultScale)
		}
		return finish(OpPower, a, b, root)
	}
	if !isInteger(b) {
		return Result{}, ErrUnsupportedPower
	}
	value, err := powInt(a, b.IntPart())
	if err != nil {
		return Result{}, err
	}
	return finish(OpPower, a, b, value)
}

func sqrt(a decimal.Decimal) (decimal.Decimal, error) {
	if a.IsNegative() {
		return decimal.Decimal{}, ErrNegativeSquareRoot
	}
	if a.IsZero() {
		return decimal.Zero, nil
	}

	// Newton's method, entirely in decimal. The guess only needs to be the
	// right order of magnitude; the loop does the real work.
	guess := sqrtGuess(a)
	two := decimal.NewFromInt(2)
	tolerance := decimal.New(1, -(resultScale + 2))
	for i := 0; i < 80; i++ {
		next := a.Div(guess).Add(guess).Div(two)
		if next.Sub(guess).Abs().Cmp(tolerance) <= 0 {
			return next.Round(resultScale), nil
		}
		guess = next
	}
	return guess.Round(resultScale), nil
}

func sqrtGuess(a decimal.Decimal) decimal.Decimal {
	digits := a.Abs().Coefficient().String()
	exp := int64(a.Exponent()) + int64(len(digits)) - 1
	return decimal.New(1, int32(exp/2))
}

func powInt(base decimal.Decimal, exp int64) (decimal.Decimal, error) {
	if exp == 0 {
		return decimal.NewFromInt(1), nil
	}
	negative := exp < 0
	if negative {
		exp = -exp
	}
	result := decimal.NewFromInt(1)
	b := base
	for exp > 0 {
		if exp&1 == 1 {
			result = result.Mul(b)
		}
		exp >>= 1
		if exp > 0 {
			b = b.Mul(b)
		}
		if len(result.Coefficient().String()) > 10000 {
			return decimal.Decimal{}, ErrOverflow
		}
	}
	if negative {
		if result.IsZero() {
			return decimal.Decimal{}, ErrDivisionByZero
		}
		result = decimal.NewFromInt(1).Div(result).Round(resultScale)
	}
	return result, nil
}

func finish(op Operation, a, b, value decimal.Decimal) (Result, error) {
	text, err := format(value)
	if err != nil {
		return Result{}, err
	}
	aText, err := format(a)
	if err != nil {
		return Result{}, err
	}
	res := Result{Operation: op, A: aText, Value: text}
	if op != OpSqrt {
		bText, err := format(b)
		if err != nil {
			return Result{}, err
		}
		res.B = bText
	}
	return res, nil
}

func parse(raw string) (decimal.Decimal, error) {
	raw = strings.TrimSpace(raw)
	raw = strings.TrimPrefix(raw, "+")
	raw = strings.TrimSpace(raw)
	body := strings.TrimPrefix(raw, "-")
	if body == "" || len(raw) > maxOperandLength || !unsignedPattern.MatchString(body) {
		return decimal.Decimal{}, ErrInvalidNumber
	}
	d, err := decimal.NewFromString(raw)
	if err != nil {
		return decimal.Decimal{}, ErrInvalidNumber
	}
	if significantDigits(d) > maxSignificantDigits {
		return decimal.Decimal{}, ErrOutOfRange
	}
	if !d.IsZero() {
		mag := int64(d.Exponent()) + int64(significantDigits(d))
		if mag > maxMagnitude || mag < minMagnitude {
			return decimal.Decimal{}, ErrOutOfRange
		}
	}
	return d, nil
}

func format(d decimal.Decimal) (string, error) {
	if d.IsZero() {
		return "0", nil
	}
	plain := d.String()
	if plain == "" || plain == "-" || plain == "-0" {
		return "0", nil
	}
	if len(plain) <= plainDigitBudget {
		return plain, nil
	}
	return scientific(d), nil
}

func scientific(d decimal.Decimal) string {
	coeff := d.Abs().Coefficient().String()
	exp := int(d.Exponent()) + len(coeff) - 1
	mantissa := d.Abs().Div(decimal.New(1, int32(exp))).Round(resultScale - 1)
	if mantissa.Cmp(decimal.NewFromInt(10)) >= 0 {
		mantissa = mantissa.Div(decimal.NewFromInt(10))
		exp++
	}
	body := mantissa.String()
	if d.IsNegative() {
		return fmt.Sprintf("-%se%+d", body, exp)
	}
	return fmt.Sprintf("%se%+d", body, exp)
}

func significantDigits(d decimal.Decimal) int {
	if d.IsZero() {
		return 1
	}
	return len(d.Coefficient().String())
}

func isInteger(d decimal.Decimal) bool {
	return d.Equal(d.Truncate(0))
}
