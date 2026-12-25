// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/fx"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient/natstest"
	"github.com/dmit-4884/natscope/internal/storages/connections"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources"

	livesvc "github.com/dmit-4884/natscope/internal/services/live"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

const wiringTimeout = 10 * time.Second

// startApp runs the modules on a workspace in dir, as the server does, and fills targets from them. stop ends the run.
func startApp(t *testing.T, dir string, modules fx.Option, targets ...any) (stop func()) {
	t.Helper()
	app := fx.New(
		fx.NopLogger,
		fx.Supply(slog.Default()),
		fx.Supply(&appconfig.Config{
			GRPCWebAddress: "127.0.0.1:0",
			Secrets:        &appconfig.SecretsConfig{Backend: appconfig.SecretsBackendFile},
			Storage:        &appconfig.StorageConfig{Local: &appconfig.LocalStorageConfig{DataDir: dir}},
		}),
		InfrastructureModule(),
		StoragesModule(),
		modules,
		fx.Populate(targets...),
	)
	require.NoError(t, app.Err())
	require.NoError(t, app.Start(t.Context()))
	running := true
	stop = func() {
		if running {
			running = false
			require.NoError(t, app.Stop(context.WithoutCancel(t.Context())))
		}
	}
	t.Cleanup(stop)
	return stop
}

func saveConnection(t *testing.T, storage connections.Storage, url string) (id string) {
	t.Helper()
	connection := entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name, c.URLs = "local", []string{url} })
	require.NoError(t, storage.Save(t.Context(), connection))
	return connection.Id
}

func TestServices_ALiveSessionHearsOfNewMappingsAndSchemas(t *testing.T) {
	t.Parallel()
	var (
		saved    connections.Storage
		live     livesvc.Service
		mappings mappingssvc.Service
		schemas  protosvc.SourceManager
	)
	startApp(t, t.TempDir(), ServicesModule(), &saved, &live, &mappings, &schemas)
	id := saveConnection(t, saved, natstest.Start(t, nil).ClientURL())

	started, reloads := make(chan struct{}), make(chan entities.LiveReloadCause, 10)
	go func() {
		_ = live.Subscribe(t.Context(), &entities.LiveSubscribeRequest{
			ConnectionID: id, Subjects: &entities.LiveSubjectsSource{Subjects: []string{"orders.>"}},
		}, func(event *entities.LiveEvent) error {
			if event.Started != nil {
				close(started)
			}
			if event.Reload != nil {
				reloads <- event.Reload.Cause
			}
			return nil
		})
	}()
	select {
	case <-started:
	case <-time.After(wiringTimeout):
		t.Fatal("the session did not start")
	}
	heard := func() entities.LiveReloadCause {
		select {
		case cause := <-reloads:
			return cause
		case <-time.After(wiringTimeout):
			t.Fatal("the session heard of no change")
			return 0
		}
	}

	_, err := mappings.Create(t.Context(), &entities.SubjectMappingCreate{Pattern: "orders.>", MessageType: "shop.Order", SourceID: "any"})
	require.NoError(t, err)
	assert.Equal(t, entities.LiveReloadMappings, heard())

	_, outcome, err := schemas.CreateUploaded(t.Context(), &entities.ProtoSourceCreate{Name: "shop", SourceType: entities.SourceTypeUpload},
		entities.SchemaUpload{Files: []entities.ProtoFileEntry{{Path: "shop.proto", Content: `syntax = "proto3"; package shop; message Order {}`}}})
	require.NoError(t, err)
	require.True(t, outcome.Valid)
	assert.Equal(t, entities.LiveReloadSchemas, heard())
}

func TestServices_StoppingClosesTheConnectionsToNATS(t *testing.T) {
	t.Parallel()
	var (
		saved connections.Storage
		nats  natssvc.ConnectionManager
	)
	stop := startApp(t, t.TempDir(), ServicesModule(), &saved, &nats)
	server := natstest.Start(t, nil)
	require.NoError(t, nats.EnsureWritable(t.Context(), saveConnection(t, saved, server.ClientURL())))
	require.Equal(t, 1, server.NumClients())

	stop()
	assert.Eventually(t, func() bool { return server.NumClients() == 0 }, wiringTimeout, 10*time.Millisecond)
}

func TestTransports_StartingBuildsTheSchemasOfLocalSources(t *testing.T) {
	t.Parallel()
	workspace, protos := t.TempDir(), t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(protos, "shop.proto"), []byte(`syntax = "proto3"; package shop; message Order {}`), 0o600))
	var stored sources.Storage
	stop := startApp(t, workspace, fx.Options(), &stored)
	source := entities.ProtoSourceNew(func(s *entities.ProtoSource) {
		s.Name, s.SourceType, s.LocalPath, s.WatcherEnabled = "shop", entities.SourceTypeLocal, &protos, true
	})
	require.NoError(t, stored.Save(t.Context(), source))
	stop()

	var types protosvc.Registry
	startApp(t, workspace, fx.Options(ServicesModule(), TransportsModule()), &types)
	assert.Eventually(t, func() bool {
		found, err := types.ListTypes(t.Context(), source.Id)
		return err == nil && len(found) == 1 && found[0].FullName == "shop.Order"
	}, wiringTimeout, 20*time.Millisecond)
}

// TestReadsHostCliContexts_OnlyForTheLocalMachineAlone checks that any sign of other users turns host contexts off.
func TestReadsHostCliContexts_OnlyForTheLocalMachineAlone(t *testing.T) {
	cases := map[string]struct {
		cfg  *appconfig.Config
		want bool
	}{
		"loopback only":   {cfg: &appconfig.Config{}, want: true},
		"remote bind":     {cfg: &appconfig.Config{AllowRemote: true}, want: false},
		"extra host name": {cfg: &appconfig.Config{AllowedHosts: "natscope.example.com"}, want: false},
		"web auth":        {cfg: &appconfig.Config{WebAuth: &appconfig.WebAuthConfig{Username: "ops", Password: "secret"}}, want: false},
		"blank hosts":     {cfg: &appconfig.Config{AllowedHosts: " , "}, want: true},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if got := readsHostCliContexts(tc.cfg); got != tc.want {
				t.Fatalf("readsHostCliContexts() = %v, want %v", got, tc.want)
			}
		})
	}
}
