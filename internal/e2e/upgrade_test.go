// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"math"
	"path/filepath"
	"testing"
	"testing/fstest"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/migrations"

	settingspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/settings/v1/settings"
	workspacepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/workspace/v1/workspace"
)

// TestUpgrade_StoredValuesPassTheRulesOfToday opens a database of 0.14.0 with the ends of the ranges its API took. What is
// left of them has to be good for the API and for an import of the exported workspace.
func TestUpgrade_StoredValuesPassTheRulesOfToday(t *testing.T) {
	released := fstest.MapFS{}
	for _, name := range []string{"000001_init.sql", "000002_drop_subscription_mode.sql", "000003_bookmarks.sql"} {
		text, err := migrations.FS.ReadFile(name)
		require.NoError(t, err)
		released[name] = &fstest.MapFile{Data: text}
	}
	// default_page_size, max_payload_bytes_in_list, export_range_limit, max_display_rate, payload_preview_len, json_indent_size, publish_timeout_sec
	for name, numbers := range map[string][]any{
		"smallest": {1, 0, 0, 0, 0, 0, 0},
		"largest":  {10_000, math.MaxInt32, math.MaxInt32, 10_000, math.MaxInt32, 8, 3600},
	} {
		t.Run(name, func(t *testing.T) {
			env := setupE2EWith(t, func(cfg *appconfig.Config) {
				db, err := sqlitedb.Open(t.Context(), filepath.Join(cfg.Storage.Local.DataDir, "natscope.db"), released)
				require.NoError(t, err)
				_, err = db.Queryer(t.Context()).ExecContext(t.Context(), `INSERT INTO settings (id, fetch_method, default_direction, default_export_format,
					density, default_view_mode, timestamp_format, created_at, updated_at, default_page_size, max_payload_bytes_in_list, export_range_limit,
					max_display_rate, payload_preview_len, json_indent_size, publish_timeout_sec)
					VALUES (1, 'direct', 'forward', 'csv', 'compact', 'realtime', 'iso', 0, 0, ?, ?, ?, ?, ?, ?, ?)`, numbers...)
				require.NoError(t, err)
				_, err = db.Queryer(t.Context()).ExecContext(t.Context(), `INSERT INTO proto_sources (id, name, source_type, enabled, repository,
					watcher_enabled, import_roots, exclude_prefixes, created_at, updated_at)
					VALUES ('7a1d0f3e-5a55-4c0e-9a52-6a0c1a4c7d11', 'shop', 'upload', 1, '', 0, '[""]', '[""]', 0, 0)`)
				require.NoError(t, err)
				require.NoError(t, db.Close())
			})

			stored, err := env.settings.GetSettings(t.Context(), connect.NewRequest(&settingspb.GetSettingsRequest{}))
			require.NoError(t, err)
			settings := stored.Msg.GetSettings()
			_, err = env.settings.UpdateSettings(t.Context(), connect.NewRequest(&settingspb.UpdateSettingsRequest{
				Messages: settings.GetMessages(), Live: settings.GetLive(), Display: settings.GetDisplay(), Publish: settings.GetPublish(),
			}))
			require.NoError(t, err, "every stored value passes the rules: %v", settings)

			exported, err := env.workspace.ExportWorkspace(t.Context(), connect.NewRequest(&workspacepb.ExportWorkspaceRequest{}))
			require.NoError(t, err)
			imported, err := env.workspace.ImportWorkspace(t.Context(), connect.NewRequest(&workspacepb.ImportWorkspaceRequest{
				Payload: exported.Msg.GetPayload(), Strategy: workspacepb.Strategy_STRATEGY_REPLACE,
			}))
			require.NoError(t, err)
			for _, report := range imported.Msg.GetReports() {
				assert.Empty(t, report.GetProblems(), report.GetKey())
				assert.Empty(t, report.GetChanged(), report.GetKey())
				assert.Empty(t, report.GetDeleted(), report.GetKey())
			}
		})
	}
}
