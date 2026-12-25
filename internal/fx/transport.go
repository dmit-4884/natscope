// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"go.uber.org/fx"

	"github.com/altessa-s/go-atlas-core/errors"
	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/bookmarks"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/codec"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/connections"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/discovery"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/history"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/live"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/management"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/mappings"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/messages"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/publish"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/registry"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/settings"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/sources"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/stats"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/streams"
	"github.com/dmit-4884/natscope/internal/transports/grpc/handlers/templates"
	"github.com/dmit-4884/natscope/internal/transports/grpc/importrules"
	"github.com/dmit-4884/natscope/internal/transports/hostcheck"

	httpfactory "github.com/altessa-s/go-atlas/factory/transport/http/server"
	httpserver "github.com/altessa-s/go-atlas/transport/http/server"
	slogx "github.com/altessa-s/go-slogx"
	livesvc "github.com/dmit-4884/natscope/internal/services/live"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	protoService "github.com/dmit-4884/natscope/internal/services/proto/proto"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	grpctransport "github.com/dmit-4884/natscope/internal/transports/grpc"
	workspaceHandler "github.com/dmit-4884/natscope/internal/transports/grpc/handlers/workspace"
	grpchelpers "github.com/dmit-4884/natscope/internal/transports/grpc/helpers"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
	connectionsTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/connections"
	kvTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/kv"
	messagesTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/messages"
	publishTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/publish"
	schemaTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/schema"
	streamsTools "github.com/dmit-4884/natscope/internal/transports/mcp/tools/streams"
	objectstransport "github.com/dmit-4884/natscope/internal/transports/objects"
)

// maxRequestBytes caps a single decoded request message to protect the process
// from memory exhaustion. The workspace handler sets its own cap for imports.
const maxRequestBytes = 32 << 20 // 32 MiB

// gzipCompression is the name Connect registers its default gzip compression under.
const gzipCompression = "gzip"

// compressMinBytes is the smallest response a listener beyond loopback compresses.
const compressMinBytes = 1 << 10

// TransportsModule provides the unified Connect-RPC transport plus the
// optional HTTP server for internal endpoints (health, metrics, pprof).
func TransportsModule() fx.Option {
	return fx.Module("transports",
		// Connect transport (single port, all three RPC protocols + SPA).
		fx.Provide(newConnectTransport),

		// HTTP server for internal endpoints (health, metrics, pprof).
		fx.Provide(newHTTPServer),
		fx.Invoke(func(_ *httpserver.Server) {}),

		// Connect handlers, collected via the connect-handlers group.
		fx.Provide(AsConnectHandler(bookmarks.New)),
		fx.Provide(AsConnectHandler(connections.New)),
		fx.Provide(AsConnectHandler(streams.New)),
		fx.Provide(AsConnectHandler(messages.New)),
		fx.Provide(AsConnectHandler(publish.New)),
		fx.Provide(AsConnectHandler(management.New)),
		fx.Provide(AsConnectHandler(stats.New)),
		fx.Provide(AsConnectHandler(discovery.New)),
		fx.Provide(AsConnectHandler(live.New)),
		fx.Provide(AsConnectHandler(registry.New)),
		fx.Provide(AsConnectHandler(codec.New)),
		fx.Provide(AsConnectHandler(sources.New)),
		fx.Provide(AsConnectHandler(mappings.New)),
		fx.Provide(AsConnectHandler(history.New)),
		fx.Provide(AsConnectHandler(settings.New)),
		fx.Provide(AsConnectHandler(templates.New)),
		fx.Provide(AsConnectHandler(workspaceHandler.New)),
		fx.Provide(fx.Annotate(importrules.New, fx.As(new(workspacesvc.Rules)))),

		// Wire grouped handlers into the transport before Start runs.
		fx.Invoke(fx.Annotate(func(handlers []grpctransport.Handler, t *grpctransport.Transport) {
			t.RegisterHandlers(handlers)
		}, fx.ParamTags(`group:"connect-handlers"`))),

		// MCP endpoint at /mcp — toolsets collected via the mcp-toolsets group.
		fx.Provide(mcptransport.NewConnections),
		fx.Provide(mcptransport.NewSchemas),
		fx.Provide(AsMCPToolset(connectionsTools.New)),
		fx.Provide(AsMCPToolset(streamsTools.New)),
		fx.Provide(AsMCPToolset(messagesTools.New)),
		fx.Provide(AsMCPToolset(schemaTools.New)),
		fx.Provide(AsMCPToolset(kvTools.New)),
		fx.Provide(AsMCPToolset(publishTools.New)),
		fx.Provide(fx.Annotate(mcptransport.New, fx.ParamTags(``, `group:"mcp-toolsets"`))),
		fx.Invoke(func(t *grpctransport.Transport, e *mcptransport.Endpoint) {
			if e != nil {
				t.Mount(mcptransport.Path, e)
			}
		}),

		// Object Store downloads and uploads stream over plain HTTP at /api/objects.
		fx.Provide(objectstransport.New),
		fx.Invoke(func(t *grpctransport.Transport, h *objectstransport.Handler) {
			t.Mount(objectstransport.Path, h)
		}),

		// New schemas make the live sessions decode anew; also restores local-source watchers.
		fx.Invoke(func(lc fx.Lifecycle, protoSvc protosvc.Codec, liveSvc livesvc.Service) error {
			ps, ok := protoSvc.(*protoService.Service)
			if !ok {
				// Fail loudly: a silent skip would leave live sessions without
				// proto-reload broadcasts and never restore local-source watchers.
				return fmt.Errorf("proto reload wiring: Codec is %T, want *proto.Service", protoSvc)
			}
			ps.SetOnReloadCallback(func(_ int) {
				liveSvc.BroadcastReload(entities.LiveReloadSchemas)
			})
			// Appended after the transport, so it stops first: requests that wait for a build end with it.
			lc.Append(fx.StartStopHook(ps.Start, ps.Stop))
			return nil
		}),
	)
}

// AsConnectHandler annotates a handler constructor so its result lands in the
// connect-handlers group consumed by the transport.
func AsConnectHandler(f any) any {
	return fx.Annotate(f, fx.As(new(grpctransport.Handler)), fx.ResultTags(`group:"connect-handlers"`))
}

// AsMCPToolset annotates a toolset constructor so its result lands in the
// mcp-toolsets group consumed by the MCP endpoint.
func AsMCPToolset(f any) any {
	return fx.Annotate(f, fx.As(new(mcptransport.Toolset)), fx.ResultTags(`group:"mcp-toolsets"`))
}

// remoteRisk is what an open listener lets anyone do; the API never returns stored credentials.
const remoteRisk = "anyone who can reach it can act through your saved connections: read and publish messages, " +
	"delete streams, purge buckets"

// dockerAdvice is for a container, which binds every interface so that its port can be published.
const dockerAdvice = "In Docker, for this machine alone:  docker run -p 127.0.0.1:4280:4280 -e ALLOW_INSECURE=true ...\n" +
	"In Docker, for a network:  docker run -p 4280:4280 -e WEB_AUTH__USERNAME=<name> -e WEB_AUTH__PASSWORD=<password> ..."

// newConnectTransport builds the unified Connect transport and wires lifecycle hooks.
func newConnectTransport(cfg *appconfig.Config, lc fx.Lifecycle) (*grpctransport.Transport, error) {
	lgr := slog.Default().With(slogx.Module("transport:connect"))

	// Fail-closed: a non-loopback bind without auth aborts startup unless the
	// risk is explicitly accepted (allowInsecure).
	if !cfg.BindsLoopback() {
		if !cfg.AllowRemote {
			return nil, fmt.Errorf(
				"refusing to bind %s, an address beyond this machine: %s. To allow it, set allowRemote: true "+
					"(env ALLOW_REMOTE=true) and webAuth (WEB_AUTH__USERNAME, WEB_AUTH__PASSWORD)",
				cfg.GRPCWebAddress, remoteRisk)
		}
		if !cfg.WebAuth.Enabled() && !cfg.AllowInsecure {
			return nil, fmt.Errorf(
				"refusing to bind %s without authentication: %s. Set webAuth (WEB_AUTH__USERNAME, WEB_AUTH__PASSWORD), "+
					"or allowInsecure: true (env ALLOW_INSECURE=true) to accept the risk. The listener has no TLS: "+
					"put a reverse proxy that terminates it in front.\n%s",
				cfg.GRPCWebAddress, remoteRisk, dockerAdvice)
		}
		if !cfg.WebAuth.Enabled() {
			lgr.Warn("listener is exposed beyond loopback WITHOUT authentication (allowInsecure=true): "+remoteRisk,
				slog.String("address", cfg.GRPCWebAddress))
		}
	}

	frontendFS, fsErr := fs.Sub(grpctransport.FrontendFS, "dist")
	if fsErr != nil {
		// Embedded build did not include the dist tree (dev or partial build).
		// Transport still serves RPC; the SPA fallback degrades to 404s.
		lgr.Warn("frontend dist not embedded; SPA fallback will 404",
			slogx.Error(fsErr))
		frontendFS = nil
	}

	connectOpts := []connect.HandlerOption{
		// vtprotobuf-aware codec: skips reflection for all codegen'd types
		// except google.rpc.Status (Connect's internal error type).
		connect.WithCodec(grpchelpers.VTCodec{}),
		connect.WithReadMaxBytes(maxRequestBytes),
		connect.WithInterceptors(
			// Validation runs once globally for every RPC; per-handler error
			// conversion is registered separately by each Handler.HTTPHandler.
			grpchelpers.NewValidationConnectInterceptor(),
		),
		compressionOption(cfg.BindsLoopback()),
	}

	t, err := grpctransport.New(cfg.GRPCWebAddress, frontendFS, lgr, cfg.BindsLoopback(), cfg.AllowedHostsList(), connectOpts...)
	if err != nil {
		return nil, errors.WrapOperation(err, "create connect transport")
	}

	if cfg.WebAuth.Enabled() {
		t.SetBasicAuth(cfg.WebAuth.Username, cfg.WebAuth.Password)
		lgr.Info("HTTP basic auth enabled for the listener")
	}

	lc.Append(fx.StartHook(func(ctx context.Context) error {
		// Bind synchronously so a port-in-use failure aborts startup; async
		// Serve would let the listen error surface after StartHook returns nil.
		if err := t.Listen(ctx); err != nil {
			return err
		}
		// Serve omits ctx on purpose: StartHook's ctx has a startup deadline
		// that would close the listener early. StopHook owns shutdown via GracefulStop.
		go func() {
			defer panics.Handle(ctx)
			// Serve omits ctx on purpose (see above); the guard's ctx is only for
			// log correlation, not propagated into Serve.
			if err := t.Serve(); err != nil { //nolint:contextcheck // intentional decoupling
				lgr.Error("connect transport stopped", slogx.Error(err))
			}
		}()
		return nil
	}))

	lc.Append(fx.StopHook(func(ctx context.Context) error {
		return t.GracefulStop(ctx)
	}))

	return t, nil
}

// compressionOption leaves responses on a loopback listener uncompressed and compresses only sizeable ones elsewhere.
func compressionOption(loopback bool) connect.HandlerOption {
	if loopback {
		return connect.WithCompression(gzipCompression, nil, nil)
	}
	return connect.WithCompressMinBytes(compressMinBytes)
}

// internalDrainTimeout is how long the internal server waits for its requests, such as a profile that is being taken.
const internalDrainTimeout = 2 * time.Second

// newHTTPServer creates and initializes an HTTP server for internal endpoints
// (health checks, metrics, pprof). Returns nil if HTTP is not configured.
func newHTTPServer(cfg *appconfig.Config, lc fx.Lifecycle, exporter *metricsExporter) (*httpserver.Server, error) {
	if !cfg.IsHttpConfigured() {
		return nil, nil //nolint:nilnil
	}

	lgr := slog.Default().With(slogx.Module("transport:http"))
	wideBind := !cfg.HTTPBindsLoopback()

	// The internal server has no basic auth, so a wide bind needs AllowRemote and AllowInsecure.
	if wideBind {
		if !cfg.AllowRemote {
			return nil, fmt.Errorf(
				"refusing to bind internal HTTP server to %s: it serves unauthenticated "+
					"health/metrics/pprof. Set allowRemote: true (env ALLOW_REMOTE=true) to expose "+
					"it beyond loopback",
				cfg.Http.ListenAddress)
		}
		if !cfg.AllowInsecure {
			return nil, fmt.Errorf(
				"refusing to bind internal HTTP server to %s without authentication: it serves "+
					"unauthenticated health/metrics/pprof and has no auth option of its own. Set "+
					"allowInsecure: true (env ALLOW_INSECURE=true) to accept the risk explicitly",
				cfg.Http.ListenAddress)
		}
	}

	// UseMeter precedes WithMiddlewares, which hands the meter to the metrics middleware.
	builder := httpfactory.New(cfg.Http).
		UseLogger(lgr).
		UseMeter(exporter.collector).
		UseMetricsHandler(exporter.handler).
		WithMiddlewares().
		WithRawMiddleware(hostcheck.New(cfg.AllowedHostsList(), wideBind, lgr))
	if wideBind {
		builder = builder.WithoutPprof()
		lgr.Warn("internal HTTP server is exposed beyond loopback WITHOUT authentication "+
			"(allowInsecure=true); pprof has been disabled regardless of configuration",
			slog.String("address", cfg.Http.ListenAddress))
	}

	srv, err := builder.Build()
	if err != nil {
		return nil, errors.WrapOperation(err, "create HTTP server")
	}

	lc.Append(fx.StartHook(srv.Start))
	lc.Append(fx.StopHook(func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, internalDrainTimeout)
		defer cancel()
		if err := srv.Shutdown(ctx); err != nil && ctx.Err() == nil {
			return err
		}
		return nil
	}))

	return srv, nil
}
