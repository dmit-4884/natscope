// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protosource

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

func cfg(p, content string) entities.ProtoFileEntry {
	return entities.ProtoFileEntry{Path: p, Content: content}
}

func bufRoots(l *BufLayout) []string {
	roots := make([]string, 0, len(l.Modules))
	for _, m := range l.Modules {
		roots = append(roots, m.Root)
	}
	return roots
}

func TestDetectBufLayout_Excludes(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name    string
		configs []entities.ProtoFileEntry
		want    []BufModule
	}{
		{
			name:    "v2 counts them from the config",
			configs: []entities.ProtoFileEntry{cfg("api/buf.yaml", "version: v2\nmodules:\n  - path: proto\n    includes: [proto/a, proto/b]\n    excludes:\n      - proto/a/skip\n")},
			want:    []BufModule{{Root: "api/proto", Includes: []string{"api/proto/a", "api/proto/b"}, Excludes: []string{"api/proto/a/skip"}}},
		},
		{
			name:    "v1 keeps them under build",
			configs: []entities.ProtoFileEntry{cfg("proto/buf.yaml", "version: v1\nbuild:\n  excludes: [skip]\n")},
			want:    []BufModule{{Root: "proto", Includes: nil, Excludes: []string{"proto/skip"}}},
		},
		{
			name: "a v1 workspace keeps those of its modules",
			configs: []entities.ProtoFileEntry{
				cfg("buf.work.yaml", "version: v1\ndirectories: [a, b]\n"), cfg("b/buf.yaml", "version: v1\nbuild:\n  excludes:\n    - skip\n"),
			},
			want: []BufModule{{Root: "a"}, {Root: "b", Excludes: []string{"b/skip"}}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			layout, ok := DetectBufLayout(tt.configs)
			require.True(t, ok)
			require.Len(t, layout.Modules, len(tt.want))
			for i, want := range tt.want {
				got := layout.Modules[i]
				assert.Equal(t, want.Root, got.Root)
				assert.ElementsMatch(t, want.Includes, got.Includes)
				assert.ElementsMatch(t, want.Excludes, got.Excludes)
			}
		})
	}
}

func TestDetectBufLayout(t *testing.T) {
	t.Run("no configs -> not found", func(t *testing.T) {
		_, ok := DetectBufLayout(nil)
		assert.False(t, ok)
		_, ok = DetectBufLayout([]entities.ProtoFileEntry{cfg("buf.gen.yaml", "x")})
		assert.False(t, ok)
	})

	t.Run("buf.yaml v2 with modules", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{cfg("buf.yaml",
			"version: v2\nmodules:\n  - path: proto\n  - path: vendor/protos\nlint:\n  use:\n    - STANDARD\n")})
		require.True(t, ok)
		assert.Equal(t, []string{"proto", "vendor/protos"}, bufRoots(layout))
	})

	t.Run("buf.yaml v2 without modules -> module at its dir", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{cfg("buf.yaml", "version: v2\nlint:\n  use:\n    - STANDARD\n")})
		require.True(t, ok)
		assert.Equal(t, []string{""}, bufRoots(layout))
	})

	t.Run("buf.yaml v2 in subdir resolves module paths relative to it", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{cfg("api/buf.yaml",
			"version: v2\nmodules:\n  - path: protos\n")})
		require.True(t, ok)
		assert.Equal(t, []string{"api/protos"}, bufRoots(layout))
	})

	t.Run("buf.yaml v1 -> root is its dir", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{
			cfg("proto/buf.yaml", "version: v1\nname: buf.build/acme/x\n"),
		})
		require.True(t, ok)
		assert.Equal(t, []string{"proto"}, bufRoots(layout))
	})

	t.Run("buf.work.yaml wins over buf.yaml files", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{
			cfg("buf.work.yaml", "version: v1\ndirectories:\n  - apis\n  - vendor\n"),
			cfg("apis/buf.yaml", "version: v1\n"),
			cfg("vendor/buf.yaml", "version: v1\n"),
		})
		require.True(t, ok)
		assert.Equal(t, []string{"apis", "vendor"}, bufRoots(layout))
	})

	t.Run("shallowest buf.work.yaml is authoritative", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{
			cfg("deep/nested/buf.work.yaml", "version: v1\ndirectories:\n  - x\n"),
			cfg("buf.work.yaml", "version: v1\ndirectories:\n  - top\n"),
		})
		require.True(t, ok)
		assert.Equal(t, []string{"top"}, bufRoots(layout))
	})

	t.Run("multiple v1 buf.yaml union", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{
			cfg("a/buf.yaml", "version: v1\n"),
			cfg("b/buf.yaml", "version: v1\n"),
		})
		require.True(t, ok)
		assert.ElementsMatch(t, []string{"a", "b"}, bufRoots(layout))
	})

	t.Run("locks collected", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{
			cfg("buf.yaml", "version: v2\n"),
			cfg("buf.lock", "version: v2\ndeps: []\n"),
		})
		require.True(t, ok)
		require.Len(t, layout.Locks, 1)
		assert.Contains(t, string(layout.Locks[0]), "deps")
	})

	t.Run("malformed yaml -> found with empty roots", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{cfg("buf.yaml", ":::garbage:::")})
		require.True(t, ok)
		assert.Equal(t, []string{""}, bufRoots(layout))
	})

	t.Run("quoted and commented values", func(t *testing.T) {
		layout, ok := DetectBufLayout([]entities.ProtoFileEntry{cfg("buf.work.yaml",
			"version: v1\ndirectories:\n  - \"apis\" # main\n")})
		require.True(t, ok)
		assert.Equal(t, []string{"apis"}, bufRoots(layout))
	})
}
