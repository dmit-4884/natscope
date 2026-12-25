// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package compiler

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protosource/buftest"
)

const (
	fixtureCommitAlt = "50325440f8f24053b047484a6bf60b76"

	customFilesDirYAML = "version: v1\nfiles_dir: src\n"
)

// TestCompileWithBufDeps wires the compiler against a fake cache; failure means
// "Compile Now" breaks for real buf.lock'd projects.
func TestCompileWithBufDeps(t *testing.T) {
	// Not t.Parallel: subtests t.Setenv BUF_CACHE_DIR.

	setIsolatedCache := func(t *testing.T, cacheRoot string) {
		t.Helper()
		t.Setenv("BUF_CACHE_DIR", cacheRoot)
	}

	const userProtoImportingProtovalidate = `syntax = "proto2";
package blitz.types;

import "buf/validate/validate.proto";

message User {
  optional string name = 1 [(buf.validate.field).string.min_len = 1];
}
`

	// No overrides, so the ladder falls through to suffix inference + buf.lock
	// dep resolution from diskRoot.
	localSrc := &entities.ProtoSource{Name: "buf-deps", SourceType: entities.SourceTypeLocal, Enabled: true}

	t.Run("compiles_proto_that_imports_protovalidate", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddProtovalidate("b5", buftest.CommitProtovalidate)
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(buftest.CommitProtovalidate, buftest.DigestB5))

		files := []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}

		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: files}, src)
		require.NoError(t, err, "proto that imports buf/validate/validate.proto must compile when buf cache is populated")
		require.False(t, out.HasErrors())
		require.NotEmpty(t, out.FDS)
	})

	t.Run("fails_without_buf_lock", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddProtovalidate("b5", buftest.CommitProtovalidate)
		setIsolatedCache(t, c.Root)

		src := t.TempDir() // no buf.lock
		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err)
		require.True(t, out.HasErrors(), "without buf.lock we have no way to locate BSR deps")
		assert.Contains(t, Summarize(out.Diags), "validate.proto")
	})

	t.Run("fails_on_stale_commit_not_in_cache", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddProtovalidate("b5", buftest.CommitProtovalidate)
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(strings.Repeat("0", 32), buftest.DigestB5))

		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err)
		require.True(t, out.HasErrors(), "lock commit not in cache must cause compile failure")
	})

	t.Run("fails_when_cache_entry_has_no_module_yaml", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddModule("b5", "buf.build/bufbuild/protovalidate", buftest.CommitProtovalidate, "", map[string]string{
			"files/buf/validate/validate.proto": buftest.ValidateProto,
		})
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(buftest.CommitProtovalidate, buftest.DigestB5))

		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err)
		require.True(t, out.HasErrors(), "module.yaml is the cache validity marker — without it, treat as missing")
	})

	t.Run("custom_files_dir_resolves", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddModule("b5", "buf.build/bufbuild/protovalidate", buftest.CommitProtovalidate, customFilesDirYAML, map[string]string{
			"src/buf/validate/validate.proto": buftest.ValidateProto,
		})
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(buftest.CommitProtovalidate, buftest.DigestB5))
		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err, "compiler must honor files_dir specified in module.yaml")
		require.False(t, out.HasErrors())
		require.NotEmpty(t, out.FDS)
	})

	t.Run("two_BSR_deps_both_needed", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddProtovalidate("b5", buftest.CommitProtovalidate)
		c.AddGoogleapis("b5", buftest.CommitGoogleapis)
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2OfTwo())

		userProto := `syntax = "proto3";
package blitz.api;

import "buf/validate/validate.proto";
import "google/api/annotations.proto";

message Ping { string id = 1; }
`
		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/api/ping.proto", Content: userProto},
		}}, src)
		require.NoError(t, err)
		require.False(t, out.HasErrors())
		require.NotEmpty(t, out.FDS)
	})

	t.Run("b4_digest_cache_entry_resolves", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddProtovalidate("b4", buftest.CommitProtovalidate)
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(buftest.CommitProtovalidate, buftest.DigestB4))

		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err, "shake256 (b4) digest in lock must map to b4 cache dir")
		require.False(t, out.HasErrors())
	})

	t.Run("self_hosted_BSR_registry_compiles", func(t *testing.T) {
		c := buftest.NewCache(t)
		c.AddModule("b5", "bsr.acme.internal/shared/types", fixtureCommitAlt, buftest.ModuleYAML, map[string]string{
			"files/acme/shared/core.proto": `syntax = "proto3";
package acme.shared;
message Id { string value = 1; }
`,
		})
		setIsolatedCache(t, c.Root)

		src := t.TempDir()
		buftest.WriteLock(t, src, `version: v2
deps:
  - name: bsr.acme.internal/shared/types
    commit: `+fixtureCommitAlt+`
    digest: `+buftest.DigestB5+`
`)

		userProto := `syntax = "proto3";
package blitz.api;

import "acme/shared/core.proto";

message WithId {
  acme.shared.Id id = 1;
}
`
		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/api/with_id.proto", Content: userProto},
		}}, src)
		require.NoError(t, err)
		require.False(t, out.HasErrors())
		require.NotEmpty(t, out.FDS)
	})

	t.Run("XDG_CACHE_HOME_override_honored", func(t *testing.T) {
		if runtime.GOOS == "windows" {
			t.Skip("XDG is unix-only")
		}
		c := buftest.NewCache(t)
		c.AddProtovalidate("b5", buftest.CommitProtovalidate)

		t.Setenv("BUF_CACHE_DIR", "")
		xdgCache := filepath.Join(t.TempDir(), "xdg-root")
		require.NoError(t, os.MkdirAll(filepath.Join(xdgCache, "buf"), 0o755))
		relocateCache(t, c.Root, filepath.Join(xdgCache, "buf"))
		t.Setenv("XDG_CACHE_HOME", xdgCache)

		src := t.TempDir()
		buftest.WriteLock(t, src, buftest.LockV2(buftest.CommitProtovalidate, buftest.DigestB5))
		out, err := Compile(t.Context(), localSrc, &entities.ProtoFileSet{Files: []entities.ProtoFileEntry{
			{Path: "blitz/types/user.proto", Content: userProtoImportingProtovalidate},
		}}, src)
		require.NoError(t, err, "XDG_CACHE_HOME/buf must be discovered without BUF_CACHE_DIR")
		require.False(t, out.HasErrors())
	})
}

// relocateCache moves the v3/ subtree from src to dst (dst must exist) to test
// env-var-driven cache discovery.
func relocateCache(t *testing.T, src, dst string) {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(src, "v3"))
	require.NoError(t, err)
	require.NoError(t, os.MkdirAll(filepath.Join(dst, "v3"), 0o755))
	for _, e := range entries {
		require.NoError(t, os.Rename(
			filepath.Join(src, "v3", e.Name()),
			filepath.Join(dst, "v3", e.Name()),
		))
	}
}
