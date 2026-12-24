// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	conflictssqlite "github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite"
	descriptorssqlite "github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite"
	filesetssqlite "github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite"
)

// tokenSet is what the vault holds for a source(name).
var tokenSet = map[string]string{"token": "token"}

func newStorage(t *testing.T) (*sqlite.Storage, *secrets.Memory) {
	t.Helper()
	vault := secrets.NewMemory()
	return sqlite.New(storagetest.Open(t), vault), vault
}

func source(name string) *entities.ProtoSource {
	return entities.ProtoSourceNew(func(s *entities.ProtoSource) {
		s.Name = name
		s.Token = new("token")
	})
}

func TestSave_KeepsEveryField(t *testing.T) {
	t.Parallel()
	full := entities.ProtoSourceNew(func(s *entities.ProtoSource) {
		s.Name = "full"
		s.SourceType = entities.SourceTypeGit
		s.Repository = "https://example.com/shop.git"
		s.Token = new("token")
		s.LocalPath = new("/srv/proto")
		s.WatcherEnabled = true
		s.ImportRoots = []string{"proto", "third_party"}
		s.ExcludePrefixes = []string{"gen"}
		s.SelectedRef = &entities.ProtoRef{Name: "main", Kind: entities.RefKindBranch, Revision: "abc"}
		s.ActiveSchema = &entities.SchemaRevision{
			Revision: "abc", Fingerprint: "fingerprint", CompiledAt: 1_700_000_000_000, MessageCount: 12, Active: true,
		}
		s.LastCompile = &entities.ProtoCompileResult{
			At: 1_700_000_000_000, Ok: true, Error: new("warning"), MessageCount: 12, FileCount: 3,
			Diagnostics: []entities.CompileDiagnostic{
				{
					Severity: entities.DiagnosticWarning, File: "a.proto", Line: 12, Column: 3, Message: "unused import",
					MissingImport: "b.proto", Hint: "remove it",
				},
				{Severity: entities.DiagnosticInfo, Message: "skipped"},
			},
			Roots: []string{"proto"}, RootsOrigin: "buf",
		}
	})
	disabled := source("disabled")
	disabled.Enabled = false
	failed := source("failed")
	failed.LastCompile = &entities.ProtoCompileResult{At: 1, Error: new("no files")}

	for _, in := range []*entities.ProtoSource{full, disabled, failed} {
		t.Run(in.Name, func(t *testing.T) {
			t.Parallel()
			storage, vault := newStorage(t)
			require.NoError(t, storage.Save(t.Context(), in))

			got, err := storage.Get(t.Context(), in.Id)
			require.NoError(t, err)
			assert.Equal(t, in, got)
			assert.Equal(t, []map[string]string{tokenSet}, vault.Sets())
		})
	}
}

func TestSave_RefusesTakenName(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	require.NoError(t, storage.Save(t.Context(), source("shop")))
	require.ErrorIs(t, storage.Save(t.Context(), source("shop")), errs.ErrProtoSourceNameAlreadyInUse)
}

func TestSave_StoresAllOrNone(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	a, b := source("a"), source("b")
	require.NoError(t, storage.Save(t.Context(), a, b))

	require.ErrorIs(t, storage.Save(t.Context(), source("c"), source("a")), errs.ErrProtoSourceNameAlreadyInUse)

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.ElementsMatch(t, entities.ProtoSources{a, b}, all)
}

func TestApply(t *testing.T) {
	t.Parallel()
	db, vault := storagetest.Open(t), secrets.NewMemory()
	storage, schemas := sqlite.New(db, vault), descriptorssqlite.New(db)
	kept, gone := source("kept"), source("shop")
	require.NoError(t, storage.Save(t.Context(), kept, gone))
	for _, s := range []*entities.ProtoSource{kept, gone} {
		require.NoError(t, schemas.Save(t.Context(), &entities.ProtoDescriptor{SourceID: s.Id, Revision: "r", DescriptorSet: []byte{1}}))
	}
	was := *kept

	kept.Repository, kept.Token = "https://elsewhere.example.com/shop.git", nil
	next := source("shop")
	before, err := storage.Apply(t.Context(), entities.Changes[*entities.ProtoSource]{
		Save: []*entities.ProtoSource{kept, next}, Delete: []string{gone.Id},
	})
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoSources{gone, &was}, before)
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.ElementsMatch(t, entities.ProtoSources{kept, next}, all)
	assert.Equal(t, []map[string]string{tokenSet}, vault.Sets(), "the token of the new source alone")
	_, err = schemas.Get(t.Context(), kept.Id, "r")
	require.NoError(t, err, "a changed source keeps its schemas")
	_, err = schemas.Get(t.Context(), gone.Id, "r")
	require.ErrorIs(t, err, errs.ErrProtoDescriptorNotFound)

	_, err = storage.Apply(t.Context(), entities.Changes[*entities.ProtoSource]{Save: []*entities.ProtoSource{source("twice"), source("twice")}})
	require.ErrorIs(t, err, errs.ErrProtoSourceNameAlreadyInUse)
	left, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, all, left, "a refused set changes nothing")
}

func TestUpdate(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	in := source("shop")
	require.NoError(t, storage.Save(t.Context(), in))

	updated, err := storage.Update(t.Context(), in.Id, func(s *entities.ProtoSource) {
		s.Enabled = false
		s.Token = nil
	})
	require.NoError(t, err)
	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, updated, got)
	assert.False(t, got.Enabled)
	assert.Empty(t, vault.Sets())

	_, err = storage.Update(t.Context(), "missing", func(*entities.ProtoSource) { t.Error("mutate ran") })
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestLists(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	a, b, c := source("a"), source("b"), source("c")
	for i, s := range []*entities.ProtoSource{a, b, c} {
		s.CreatedAt = time.UnixMilli(1_700_000_000_000).Add(time.Duration(i) * time.Second).UTC()
		require.NoError(t, storage.Save(t.Context(), s))
	}

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoSources{a, b, c}, all)

	in := &entities.ProtoSourcesList{Limit: new(int64(2)), IncludeTotalCount: true}
	page, err := storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoSources{c, b}, page.Items)
	assert.Equal(t, new(int64(3)), page.Total)
	require.NotNil(t, page.NextCursor)

	in.Cursor = *page.NextCursor
	page, err = storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoSources{a}, page.Items)
	assert.Nil(t, page.NextCursor)
}

func TestDelete_TakesEverythingOfTheSource(t *testing.T) {
	t.Parallel()
	db, vault := storagetest.Open(t), secrets.NewMemory()
	storage := sqlite.New(db, vault)
	schemas, files, conflicts := descriptorssqlite.New(db), filesetssqlite.New(db), conflictssqlite.New(db)
	gone, kept := source("gone"), source("kept")
	for _, s := range []*entities.ProtoSource{gone, kept} {
		require.NoError(t, storage.Save(t.Context(), s))
		require.NoError(t, schemas.Save(t.Context(), &entities.ProtoDescriptor{SourceID: s.Id, Revision: "r", DescriptorSet: []byte{1}}))
		require.NoError(t, files.Save(t.Context(), &entities.ProtoFileSet{
			SourceID: s.Id, Revision: "r", Files: []entities.ProtoFileEntry{{Path: "a.proto"}},
		}))
	}
	require.NoError(t, conflicts.ReplaceAll(t.Context(), entities.SchemaConflicts{
		{First: entities.SchemaRef{SourceID: gone.Id}, Second: entities.SchemaRef{SourceID: kept.Id}},
	}))

	require.NoError(t, storage.Delete(t.Context(), gone.Id))

	_, err := storage.Get(t.Context(), gone.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
	_, err = schemas.Get(t.Context(), gone.Id, "r")
	require.ErrorIs(t, err, errs.ErrProtoDescriptorNotFound)
	_, err = files.Get(t.Context(), gone.Id, "r")
	require.ErrorIs(t, err, errs.ErrProtoFileSetNotFound)
	left, err := conflicts.ListAll(t.Context())
	require.NoError(t, err)
	assert.Empty(t, left)
	assert.Equal(t, []map[string]string{tokenSet}, vault.Sets(), "the token of the other source")

	_, err = schemas.Get(t.Context(), kept.Id, "r")
	require.NoError(t, err)
	_, err = files.Get(t.Context(), kept.Id, "r")
	require.NoError(t, err)
	require.ErrorIs(t, storage.Delete(t.Context(), gone.Id), errs.ErrProtoSourceNotFound)
}

func TestLostToken_StaysMarkedUntilEnteredAgain(t *testing.T) {
	t.Parallel()
	edits := map[string]struct {
		edit func(s *entities.ProtoSource)
		want bool
	}{
		"another name":    {edit: func(s *entities.ProtoSource) { s.Name = "renamed" }, want: true},
		"the token again": {edit: func(s *entities.ProtoSource) { s.Token = new("again") }},
		"no token":        {edit: func(s *entities.ProtoSource) { s.DropToken() }},
	}
	for name, tt := range edits {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			storage, vault := newStorage(t)
			saved := source("private")
			require.NoError(t, storage.Save(t.Context(), saved))
			assert.False(t, saved.SecretsMissing)
			vault.Clear()
			got, err := storage.Get(t.Context(), saved.Id)
			require.NoError(t, err)
			assert.True(t, got.SecretsMissing)

			updated, err := storage.Update(t.Context(), saved.Id, tt.edit)
			require.NoError(t, err)
			assert.Equal(t, tt.want, updated.SecretsMissing)
			got, err = storage.Get(t.Context(), saved.Id)
			require.NoError(t, err)
			assert.Equal(t, tt.want, got.SecretsMissing)
		})
	}
}

func TestLockedVault_KeepsSourceAndTokenTogether(t *testing.T) {
	t.Parallel()
	db, vault := storagetest.Open(t), secrets.NewMemory()
	in := source("shop")
	require.NoError(t, sqlite.New(db, vault).Save(t.Context(), in))
	locked := sqlite.New(db, storagetest.LockedVault{Vault: vault})

	added := source("warehouse")
	require.ErrorIs(t, locked.Save(t.Context(), added), storagetest.ErrVaultLocked)
	_, err := locked.Get(t.Context(), added.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)

	_, err = locked.Update(t.Context(), in.Id, func(s *entities.ProtoSource) { s.Token = new("another token") })
	require.ErrorIs(t, err, storagetest.ErrVaultLocked)
	require.ErrorIs(t, locked.Delete(t.Context(), in.Id), storagetest.ErrVaultLocked)
	got, err := locked.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, in, got)

	_, err = locked.Update(t.Context(), in.Id, func(s *entities.ProtoSource) { s.Enabled = false })
	require.NoError(t, err, "a change without the token needs no vault")
}
