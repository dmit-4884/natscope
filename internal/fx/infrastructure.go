// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package fx provides Uber FX dependency injection modules.
package fx

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"go.uber.org/fx"

	"github.com/altessa-s/go-atlas-core/errors"
	"github.com/altessa-s/go-atlas-core/runtime/panics"
	"github.com/altessa-s/go-atlas/observability/metrics"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"

	observabilityconfig "github.com/altessa-s/go-atlas/config/observability"
	metricsfactory "github.com/altessa-s/go-atlas/factory/observability/metrics"
	promfactory "github.com/altessa-s/go-atlas/factory/observability/metrics/adapters/prometheus"
	promadapter "github.com/altessa-s/go-atlas/observability/metrics/adapters/prometheus"
	slogx "github.com/altessa-s/go-slogx"
	natsgo "github.com/dmit-4884/natscope/internal/pkg/natsclient/natsgo"
	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
	fwimpl "github.com/dmit-4884/natscope/internal/services/filewatcher/filewatcher"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	natsimpl "github.com/dmit-4884/natscope/internal/services/nats/nats"
	connectionsStorage "github.com/dmit-4884/natscope/internal/storages/connections"
)

// keychainServiceName namespaces OS keychain secrets (NATS auth, TLS keys,
// git tokens). Keep stable — changing it orphans every stored secret.
const keychainServiceName = "natscope"

// InfrastructureModule provides core infrastructure components.
func InfrastructureModule() fx.Option {
	return fx.Module("infrastructure",
		fx.Provide(newMetricsExporter),
		fx.Provide(newSecretsVault),
		fx.Invoke(func(lc fx.Lifecycle, db *sqlitedb.DB, vault secrets.Vault) {
			// In the background: a keychain takes its time with every secret.
			inBackground(lc, func(ctx context.Context) { warnOfLostSecrets(ctx, db, vault) })
		}),
		fx.Provide(fx.Annotate(natsgo.NewDialer, fx.As(new(natsclient.Dialer)))),
		fx.Provide(fx.Annotate(
			newNATSService,
			fx.As(new(natssvc.ConnectionManager)),
			fx.As(new(natssvc.StreamReader)),
			fx.As(new(natssvc.StreamManager)),
			fx.As(new(natssvc.ConsumerManager)),
			fx.As(new(natssvc.Publisher)),
			fx.As(new(natssvc.Requester)),
			fx.As(new(natssvc.Subscriber)),
			fx.As(new(natssvc.ServiceDiscoverer)),
			fx.As(new(natssvc.StatsReader)),
			fx.As(new(natssvc.KVStore)),
			fx.As(new(natssvc.ObjectStore)),
		)),
		fx.Provide(fx.Annotate(newFileWatcher, fx.As(new(fwsvc.Service)))),
	)
}

// newSecretsVault opens the vault that keeps every secret out of the database: the OS keychain, or the encrypted file
// vault on hosts without one (headless Linux, containers).
func newSecretsVault(cfg *appconfig.Config, db *sqlitedb.DB) (secrets.Vault, error) {
	switch cfg.SecretsBackend() {
	case appconfig.SecretsBackendKeyring:
		vault, err := secrets.NewKeyring(keychainServiceName)
		if err != nil {
			return nil, errors.WrapOperation(err, "open the OS keychain (secrets.backend: keyring)")
		}
		return vault, nil
	case appconfig.SecretsBackendFile:
		return newFileVault(cfg)
	default:
		return newAutoVault(cfg, db)
	}
}

// backgroundStopTimeout is how long the end of the program waits for a task in the background. A keychain that asks the user
// for a password does not notice that nobody wants its answer any more.
const backgroundStopTimeout = 2 * time.Second

// inBackground runs task beside the program, which calls it off when it stops.
func inBackground(lc fx.Lifecycle, task func(ctx context.Context)) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			go func() {
				defer close(done)
				defer panics.Handle(ctx)
				task(ctx)
			}()
			return nil
		},
		OnStop: func(stopCtx context.Context) error {
			cancel()
			select {
			case <-done:
			case <-stopCtx.Done():
			case <-time.After(backgroundStopTimeout):
			}
			return nil
		},
	})
}

// warnOfLostSecrets logs what was saved with secrets the vault does not have any more.
func warnOfLostSecrets(ctx context.Context, db *sqlitedb.DB, vault secrets.Vault) {
	lgr := slog.Default().With(slogx.Module("infra:secrets"))
	lost, err := vaulted.Lost(ctx, db, vault)
	if err != nil {
		lgr.DebugContext(ctx, "could not check the stored secrets", slogx.Error(err))
		return
	}
	if len(lost) > 0 {
		lgr.WarnContext(ctx, "credentials are missing from the secret vault: enter them again, or stop natscope and restore "+
			"the vault from a backup", slog.Any("connections_and_sources", lost))
	}
}

// newAutoVault prefers the OS keychain. A workspace stays with the vault its secrets are in, because the other one has
// none of them.
func newAutoVault(cfg *appconfig.Config, db *sqlitedb.DB) (secrets.Vault, error) {
	if secrets.HasFile(cfg.ResolveDataDir()) {
		return newFileVault(cfg)
	}
	vault, err := secrets.NewKeyring(keychainServiceName)
	if err == nil {
		return vault, nil
	}
	if cfg.SecretsFileKey() == "" {
		found, dbErr := vaulted.HasSecrets(context.Background(), db)
		if dbErr != nil {
			return nil, errors.WrapOperation(dbErr, "look for stored secrets")
		}
		if found {
			return nil, fmt.Errorf("%w, and the secrets of %s are in it: unlock it and start again, "+
				"or set SECRETS__BACKEND=file to go on without them", err, cfg.ResolveDataDir())
		}
	}
	slog.Default().With(slogx.Module("infra:secrets")).Warn("OS keychain unavailable, secrets go to an encrypted file; "+
		"keep secrets.vault and vault.key private", slogx.Error(err))
	return newFileVault(cfg)
}

func newFileVault(cfg *appconfig.Config) (secrets.Vault, error) {
	slog.Default().With(slogx.Module("infra:secrets")).Info("using encrypted file vault for secrets",
		slog.String("dir", cfg.ResolveDataDir()))
	return secrets.NewFile(cfg.ResolveDataDir(), cfg.SecretsFileKey())
}

// metricsExporter pairs the metrics collector with the handler that serves its metrics.
type metricsExporter struct {
	collector metrics.Collector
	handler   http.Handler
}

// newMetricsExporter creates the collector from configuration, a no-op one when metrics are off.
// The handler then serves the default Prometheus registry (Go runtime and process metrics).
func newMetricsExporter(cfg *appconfig.Config, lc fx.Lifecycle) (*metricsExporter, error) {
	collector, handler, err := metricsfactory.New(cfg.Metrics).
		UseAdapter(observabilityconfig.MetricsTypePrometheus, promfactory.Builder()).
		UseLogger(slog.Default().With(slogx.Module("infra:metrics"))).
		BuildWithHandler()
	if err != nil {
		return nil, errors.WrapOperation(err, "create metrics collector")
	}
	if handler == nil {
		handler = promadapter.DefaultHandler()
	}

	lc.Append(fx.StopHook(collector.Shutdown))

	return &metricsExporter{collector: collector, handler: handler}, nil
}

// newNATSService creates a new NATS service with lazy connection support.
func newNATSService(lc fx.Lifecycle, dialer natsclient.Dialer, connStore connectionsStorage.Storage) *natsimpl.Service {
	svc := natsimpl.New(dialer, connStore)

	lc.Append(fx.Hook{
		OnStop: func(ctx context.Context) error {
			svc.Close()
			return nil
		},
	})

	return svc
}

// newFileWatcher creates and starts the file watcher service.
func newFileWatcher(lc fx.Lifecycle) *fwimpl.Service {
	svc := fwimpl.New()

	lc.Append(fx.Hook{
		OnStart: func(context.Context) error {
			return svc.Start()
		},
		OnStop: func(context.Context) error {
			svc.Stop()
			return nil
		},
	})

	return svc
}
