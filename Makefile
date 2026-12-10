.PHONY: test test-backend test-frontend build-frontend run-backend run-frontend coverage

test: test-backend test-frontend

test-backend:
	cd backend && go test ./... -count=1

test-frontend:
	cd frontend && npm test

build-frontend:
	cd frontend && npm run build

coverage:
	cd backend && go test ./... -count=1 -coverprofile=coverage.out && go tool cover -func=coverage.out
	cd frontend && npm run coverage

run-backend:
	cd backend && go run ./cmd/server

run-frontend:
	cd frontend && npm run dev
