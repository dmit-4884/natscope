# Go for the build stage
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS go

# Build stage; the Node version is that of web/.nvmrc
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder

ARG LDFLAGS
ARG COMPILER_FLAGS
ARG APP_VERSION
ARG APP_VERSION_COMMIT
ARG APP_ENV_PREFIX
ARG TARGETOS
ARG TARGETARCH

COPY --from=go /usr/local/go /usr/local/go
ENV PATH=/usr/local/go/bin:/root/go/bin:$PATH

# Install build dependencies
RUN apk add --no-cache bash git make

# Set working directory
WORKDIR /app

# Copy go mod files first for better caching
COPY go.mod go.sum ./
RUN go mod download

# Generated Go and TypeScript code is not tracked in git, so the build makes it
COPY Makefile ./
RUN make install-proto-tools

# Copy the rest of the source code
COPY ./ ./

# Root npm deps provide protoc-gen-es / protoc-gen-connect-es for buf generate
RUN npm ci --no-audit --no-fund

# Generate proto code (Go + TS)
RUN make proto-generate

# Build frontend
RUN cd web && npm ci --no-audit --no-fund && npm run build

# Build backend
RUN GOOS=$TARGETOS GOARCH=$TARGETARCH \
    LDFLAGS=$LDFLAGS \
    COMPILER_FLAGS=$COMPILER_FLAGS \
    APP_VERSION=${APP_VERSION} \
    APP_VERSION_COMMIT=${APP_VERSION_COMMIT} \
    APP_ENV_PREFIX=${APP_ENV_PREFIX} \
    BIN_OUTPUT_DIR=./bin \
    make build-backend

# Final stage
FROM alpine:3.22

ARG APP_NAME=natscope

# Install only necessary runtime dependencies
RUN apk add --no-cache ca-certificates tzdata wget && \
    cp /usr/share/zoneinfo/UTC /etc/localtime && \
    echo "UTC" > /etc/timezone && \
    mkdir -p /opt/bin/

# Copy only the binary
COPY --from=builder /app/bin/${APP_NAME} /opt/bin/
RUN chmod +x /opt/bin/${APP_NAME}

RUN printf '#!/bin/sh\nset -e\nexec /opt/bin/%s "$@"\n' "${APP_NAME}" > /entrypoint.sh && \
    chmod +x /entrypoint.sh

# Run as a non-root user; /data holds the database and file vault and is the
# volume mount point (STORAGE__LOCAL__DATA_DIR pins it independent of $HOME).
RUN addgroup -S natscope && adduser -S -G natscope -h /home/natscope natscope && \
    mkdir -p /data && chown natscope:natscope /data

# -p reaches only a bind to all interfaces. Natscope refuses that without WEB_AUTH__USERNAME and WEB_AUTH__PASSWORD, or
# ALLOW_INSECURE=true next to -p 127.0.0.1:4280:4280, which keeps the port on the host.
ENV GRPC_WEB_ADDRESS=0.0.0.0:4280 \
    ALLOW_REMOTE=true \
    SECRETS__BACKEND=file \
    STORAGE__LOCAL__DATA_DIR=/data \
    LIB_DIR=/data/lib \
    VAR_DIR=/data/var

USER natscope
VOLUME ["/data"]
EXPOSE 4280

# Liveness: any HTTP response (including 401 when WebAuth is on) means the
# listener is up; a refused connection prints no HTTP status line.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -S -q -O /dev/null -T 3 "http://127.0.0.1:4280/" 2>&1 | grep -q "HTTP/" || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["server", "run"]
