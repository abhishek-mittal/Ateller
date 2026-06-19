# syntax=docker/dockerfile:1

# ---- Builder ----
FROM golang:1.23-alpine AS builder
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -trimpath -ldflags="-s -w" -o /out/event-ingress ./cmd/event-ingress

# ---- Runtime ----
FROM scratch
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=builder /out/event-ingress /event-ingress

EXPOSE 8003
ENTRYPOINT ["/event-ingress"]
