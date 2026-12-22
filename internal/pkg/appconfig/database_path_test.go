// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package appconfig_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
)

func TestDatabasePath(t *testing.T) {
	home, err := os.UserHomeDir()
	require.NoError(t, err)
	dir := t.TempDir()
	configured := filepath.Join(dir, "config.yaml")
	require.NoError(t, os.WriteFile(configured, []byte("storage:\n  local:\n    dataDir: "+dir+"\n"), 0o600))

	tests := []struct {
		name   string
		config string
		want   string
	}{
		{name: "default data directory", want: filepath.Join(home, ".natscope", "data", "natscope.db")},
		{name: "configured data directory", config: configured, want: filepath.Join(dir, "natscope.db")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg, err := appconfig.Load(tt.config, appconfig.LoggerDefaults(false))
			require.NoError(t, err)
			assert.Equal(t, tt.want, cfg.DatabasePath())
		})
	}
}
