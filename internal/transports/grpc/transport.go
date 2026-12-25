// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package grpc owns the unified Connect-RPC transport: one HTTP/2+h2c listener
// serving Connect, gRPC, and gRPC-Web natively off the same mux as the embedded
// SPA.
package grpc

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas/transport/http/server/middlewares/securityheaders"

	"github.com/dmit-4884/natscope/internal/transports/hostcheck"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

// Handler registers a Connect handler onto the shared mux, returning its route
// prefix and http.Handler.
type Handler interface {
	HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler)
}

// Transport owns the long-lived HTTP listener and mux; lifecycle managed by fx
// Start/Stop hooks.
type Transport struct {
	server       *http.Server
	listener     net.Listener
	mux          *http.ServeMux
	logger       *slog.Logger
	address      string
	frontendFS   fs.FS
	csrf         *http.CrossOriginProtection
	connectOpt   []connect.HandlerOption
	authUser     string
	authPass     string
	loopback     bool
	allowedHosts []string
	baseCtx      context.Context //nolint:containedctx // canceled by GracefulStop
	cancelBase   context.CancelFunc
	// drainTimeout is how long GracefulStop waits for the requests that run.
	drainTimeout time.Duration
}

// Server hardening limits. Read/Write timeouts are deliberately absent — live
// subscriptions hold the response open indefinitely — so only the header phase
// and idle keep-alives are bounded.
const (
	readHeaderTimeout = 10 * time.Second
	idleTimeout       = 120 * time.Second
	maxHeaderBytes    = 1 << 20 // 1 MiB

	// defaultDrainTimeout is a part of the time the whole program has to stop, so that the database still closes in order.
	defaultDrainTimeout = 10 * time.Second
)

// devTrustedOrigins allow cross-origin state-changing requests; cover the Vite
// dev server (production is same-origin).
var devTrustedOrigins = []string{
	"http://localhost:5173",
	"http://127.0.0.1:5173",
}

// New creates a Connect transport; frontendFS may be nil when built without an
// embedded UI. Host must be localhost, an IP literal or in allowedHosts; behind basic auth
// any name passes while allowedHosts is empty.
func New(
	address string,
	frontendFS fs.FS,
	logger *slog.Logger,
	loopback bool,
	allowedHosts []string,
	connectOpts ...connect.HandlerOption,
) (*Transport, error) {
	csrf := http.NewCrossOriginProtection()
	// The Vite dev server (:5173) is only relevant to a loopback dev setup; a
	// remote deployment must not trust it for cross-origin state changes.
	if loopback {
		for _, o := range devTrustedOrigins {
			if err := csrf.AddTrustedOrigin(o); err != nil {
				logger.Warn("invalid trusted origin for CSRF protection",
					slog.String("origin", o), slogx.Error(err))
			}
		}
	}

	t := &Transport{
		mux:          http.NewServeMux(),
		logger:       logger,
		address:      address,
		frontendFS:   frontendFS,
		csrf:         csrf,
		connectOpt:   connectOpts,
		loopback:     loopback,
		allowedHosts: allowedHosts,
		drainTimeout: defaultDrainTimeout,
	}
	return t, nil
}

// RegisterHandlers mounts every Connect handler then installs the SPA fallback
// last. Must be called before Start.
func (t *Transport) RegisterHandlers(handlers []Handler) {
	for _, h := range handlers {
		path, handler := h.HTTPHandler(t.connectOpt...)
		t.mux.Handle(path, handler)
	}
	t.mux.HandleFunc("/", t.serveSPA)
}

// Mount serves h at pattern behind the same Host check, auth and CSRF guards. Must be called before Start.
func (t *Transport) Mount(pattern string, h http.Handler) {
	t.mux.Handle(pattern, h)
}

// assetsPrefix holds Vite's hashed build output; a miss under it is a 404, not index.html.
const assetsPrefix = "/assets/"

// serveSPA serves embedded files for GET/HEAD; unknown paths fall through to index.html (404 if no dist).
func (t *Transport) serveSPA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	if t.frontendFS == nil {
		http.NotFound(w, r)
		return
	}

	path := r.URL.Path
	if path == "/" {
		path = "index.html"
	} else if len(path) > 0 && path[0] == '/' {
		path = path[1:]
	}

	isAsset := strings.HasPrefix(r.URL.Path, assetsPrefix)

	if f, err := t.frontendFS.Open(path); err == nil {
		_ = f.Close()
		// Vite emits content-hashed filenames under /assets, so they can be
		// cached indefinitely; everything else is revalidated.
		if isAsset {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.FileServer(http.FS(t.frontendFS)).ServeHTTP(w, r)
		return
	}

	if isAsset {
		http.NotFound(w, r)
		return
	}

	indexFile, err := fs.ReadFile(t.frontendFS, "index.html")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// The SPA shell must never be cached stale across an upgrade.
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(indexFile) //nolint:errcheck // SPA fallback; client disconnect mid-write is benign
}

// contentPolicy lets a page load only what this server serves. CodeMirror puts its styles into the page itself.
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
	"font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// secured adds the headers that keep other sites from framing, embedding or scripting a page of this server.
var secured = securityheaders.Middleware(append(securityheaders.StrictOptions(),
	securityheaders.WithNoDefaultIgnores(),
	securityheaders.WithContentSecurityPolicy(contentPolicy),
	securityheaders.WithReferrerPolicy(securityheaders.ReferrerPolicySameOrigin),
)...)

// Listen binds the TCP socket and builds the http.Server; split from Serve so a
// port-in-use error fails fx startup synchronously instead of on a goroutine.
//
//nolint:contextcheck // baseCtx outlives ctx
func (t *Transport) Listen(ctx context.Context) error {
	if t.listener != nil {
		return nil // already listening (idempotent)
	}
	lis, err := (&net.ListenConfig{}).Listen(ctx, "tcp", t.address)
	if err != nil {
		return coreerrs.WrapOperationWithContext(err, "listen", t.address)
	}
	t.listener = lis

	var protocols http.Protocols
	protocols.SetHTTP1(true)
	protocols.SetHTTP2(true)
	protocols.SetUnencryptedHTTP2(true)

	handler := t.csrf.Handler(t.mux)
	if t.authUser != "" {
		handler = t.basicAuth(handler)
	}
	// Behind basic auth, a page that rebinds a name to this server has no credentials to send. That holds on loopback too,
	// where the requests of a reverse proxy arrive under its public name.
	handler = hostcheck.New(t.allowedHosts, t.authUser != "", t.logger)(handler)
	handler = secured(handler)

	// baseCtx parents every request context and is canceled by GracefulStop, not by Listen's caller.
	t.baseCtx, t.cancelBase = context.WithCancel(context.Background())
	baseCtx := t.baseCtx
	t.server = &http.Server{
		Handler:   handler,
		Protocols: &protocols,
		BaseContext: func(net.Listener) context.Context {
			return baseCtx
		},
		// Read/Write timeouts stay zero on purpose: live subscriptions are
		// long-lived streams. Header limits still bound slow-header clients.
		ReadHeaderTimeout: readHeaderTimeout,
		IdleTimeout:       idleTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
	}
	return nil
}

// SetBasicAuth guards every route (SPA, RPC, streaming) behind HTTP basic
// auth. Must be called before Listen.
func (t *Transport) SetBasicAuth(username, password string) {
	t.authUser, t.authPass = username, password
}

// authFailureDelay slows online password guessing without per-client state.
const authFailureDelay = 300 * time.Millisecond

// basicAuth enforces credentials with constant-time comparison; hashing first
// hides length differences from the timing side channel. Failed attempts are
// logged and briefly delayed to blunt brute-force attempts.
func (t *Transport) basicAuth(next http.Handler) http.Handler {
	wantUser := sha256.Sum256([]byte(t.authUser))
	wantPass := sha256.Sum256([]byte(t.authPass))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if ok {
			gotUser := sha256.Sum256([]byte(user))
			gotPass := sha256.Sum256([]byte(pass))
			userOK := subtle.ConstantTimeCompare(gotUser[:], wantUser[:]) == 1
			passOK := subtle.ConstantTimeCompare(gotPass[:], wantPass[:]) == 1
			if userOK && passOK {
				next.ServeHTTP(w, r)
				return
			}
		}
		t.logger.Warn("rejected unauthenticated request",
			slog.String("remote", r.RemoteAddr),
			slog.String("path", r.URL.Path))
		time.Sleep(authFailureDelay)
		w.Header().Set("WWW-Authenticate", `Basic realm="natscope", charset="UTF-8"`)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	})
}

// Serve blocks running http.Server.Serve until graceful stop; calls Listen
// first (which loses the synchronous-fail property — fine for tests).
func (t *Transport) Serve() error {
	if err := t.Listen(context.Background()); err != nil {
		return err
	}
	t.logger.Info("connect transport started", slog.String("address", t.address))
	if err := t.server.Serve(t.listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// GracefulStop ends the requests: it cancels their contexts, which also ends the streams, and waits for them no longer than
// drainTimeout. One that does not come to its end by then loses its connection, which is no error.
func (t *Transport) GracefulStop(ctx context.Context) error {
	if t.server == nil {
		return nil
	}
	if t.cancelBase != nil {
		t.cancelBase()
	}
	ctx, cancel := context.WithTimeout(ctx, t.drainTimeout)
	defer cancel()
	err := t.server.Shutdown(ctx)
	if !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	t.logger.WarnContext(ctx, "some requests did not end in time, stopping without them", slog.Duration("waited", t.drainTimeout))
	return t.server.Close()
}
