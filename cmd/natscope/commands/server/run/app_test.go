// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package run

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseMemoryLimit(t *testing.T) {
	cases := []struct {
		name    string
		in      string
		want    int64
		wantErr bool
	}{
		{"plain bytes", "268435456", 268435456, false},
		{"MiB suffix", "256MiB", 256 * 1 << 20, false},
		{"GiB suffix", "1GiB", 1 << 30, false},
		{"KiB suffix", "512KiB", 512 * 1 << 10, false},
		{"B suffix", "100B", 100, false},
		{"whitespace", " 256MiB ", 256 * 1 << 20, false},
		{"garbage", "abc", 0, true},
		{"negative", "-5", 0, true},
		{"zero", "0", 0, true},
		{"empty unit value", "MiB", 0, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseMemoryLimit(tc.in)
			if (err != nil) != tc.wantErr {
				t.Fatalf("parseMemoryLimit(%q) error = %v, wantErr %v", tc.in, err, tc.wantErr)
			}
			if !tc.wantErr && got != tc.want {
				t.Errorf("parseMemoryLimit(%q) = %d, want %d", tc.in, got, tc.want)
			}
		})
	}
}

func TestRun_StartupErrorNamesTheFile(t *testing.T) {
	dir := t.TempDir()
	database := filepath.Join(dir, "natscope.db")
	require.NoError(t, os.Mkdir(database, 0o700), "a directory in place of the database")
	config := filepath.Join(dir, "config.yaml")
	require.NoError(t, os.WriteFile(config, []byte("node: {id: test}\nsecrets: {backend: file}\nstorage: {local: {dataDir: '"+dir+"'}}\n"), 0o600))
	app := NewApp()
	app.configPath = config

	err := app.run(t.Context())

	require.ErrorContains(t, err, "create database file "+database)
	assert.NotContains(t, err.Error(), "could not build arguments", "the wiring of the application is no concern of the user")
}
