// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"

	"go.uber.org/fx"

	"github.com/altessa-s/go-atlas-core/errors"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/bookmarks"
	"github.com/dmit-4884/natscope/internal/storages/connections"
	"github.com/dmit-4884/natscope/internal/storages/history"
	"github.com/dmit-4884/natscope/internal/storages/layouts"
	"github.com/dmit-4884/natscope/internal/storages/mappings"
	"github.com/dmit-4884/natscope/internal/storages/migrations"
	"github.com/dmit-4884/natscope/internal/storages/proto/conflicts"
	"github.com/dmit-4884/natscope/internal/storages/proto/descriptors"
	"github.com/dmit-4884/natscope/internal/storages/proto/filesets"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources"
	"github.com/dmit-4884/natscope/internal/storages/settings"
	"github.com/dmit-4884/natscope/internal/storages/templates"

	slogx "github.com/altessa-s/go-slogx"
	bookmarkssqlite "github.com/dmit-4884/natscope/internal/storages/bookmarks/sqlite"
	connectionssqlite "github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
	historysqlite "github.com/dmit-4884/natscope/internal/storages/history/sqlite"
	layoutssqlite "github.com/dmit-4884/natscope/internal/storages/layouts/sqlite"
	mappingssqlite "github.com/dmit-4884/natscope/internal/storages/mappings/sqlite"
	conflictssqlite "github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite"
	descriptorssqlite "github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite"
	filesetssqlite "github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite"
	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
	settingssqlite "github.com/dmit-4884/natscope/internal/storages/settings/sqlite"
	templatessqlite "github.com/dmit-4884/natscope/internal/storages/templates/sqlite"
)

// dataDirPerm keeps the data directory to its owner.
const dataDirPerm = 0o700

// StoragesModule provides the database and every storage on top of it.
func StoragesModule() fx.Option {
	return fx.Module("storages",
		fx.Provide(newDatabase),
		fx.Provide(fx.Annotate(bookmarkssqlite.New, fx.As(new(bookmarks.Storage)))),
		fx.Provide(fx.Annotate(connectionssqlite.New, fx.As(new(connections.Storage)))),
		fx.Provide(fx.Annotate(historysqlite.New, fx.As(new(history.Storage)))),
		fx.Provide(fx.Annotate(layoutssqlite.New, fx.As(new(layouts.Storage)))),
		fx.Provide(fx.Annotate(mappingssqlite.New, fx.As(new(mappings.Storage)))),
		fx.Provide(fx.Annotate(conflictssqlite.New, fx.As(new(conflicts.Storage)))),
		fx.Provide(fx.Annotate(descriptorssqlite.New, fx.As(new(descriptors.Storage)))),
		fx.Provide(fx.Annotate(filesetssqlite.New, fx.As(new(filesets.Storage)))),
		fx.Provide(fx.Annotate(sourcessqlite.New, fx.As(new(sources.Storage)))),
		fx.Provide(fx.Annotate(settingssqlite.New, fx.As(new(settings.Storage)))),
		fx.Provide(fx.Annotate(templatessqlite.New, fx.As(new(templates.Storage)))),
	)
}

// newDatabase opens the database in the data directory and closes it on shutdown.
func newDatabase(cfg *appconfig.Config, lc fx.Lifecycle) (*sqlitedb.DB, error) {
	path := cfg.DatabasePath()
	if err := os.MkdirAll(filepath.Dir(path), dataDirPerm); err != nil {
		return nil, errors.WrapOperation(err, "create data directory")
	}
	_, statErr := os.Stat(path)
	db, err := sqlitedb.Open(context.Background(), path, migrations.FS)
	if err != nil {
		return nil, err
	}
	// The vault is written after the database, so one without the other means that the database was lost.
	if os.IsNotExist(statErr) && secrets.HasFile(filepath.Dir(path)) {
		slog.Default().With(slogx.Module("infra:database")).Warn("natscope.db is missing beside its secret vault: "+
			"started with an empty workspace; to get the old one back, stop natscope and restore the file from a backup",
			slog.String("path", path))
	}
	lc.Append(fx.StopHook(db.Close))
	return db, nil
}
