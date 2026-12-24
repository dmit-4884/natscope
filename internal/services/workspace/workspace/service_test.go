// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

// fakeSection is a configurable Section stub.
type fakeSection struct {
	key      string
	title    string
	count    int32
	exported json.RawMessage
	report   entities.WorkspaceSectionReport
	sources  []workspacesvc.Source

	got     workspacesvc.SectionImport
	onApply func(ctx context.Context) error
	notes   []entities.WorkspaceNote
}

func (f *fakeSection) Key() string { return f.key }
func (f *fakeSection) Describe(context.Context) (entities.WorkspaceSectionInfo, error) {
	return entities.WorkspaceSectionInfo{Key: f.key, Title: f.title, Count: f.count}, nil
}
func (f *fakeSection) Export(context.Context) (json.RawMessage, error) { return f.exported, nil }
func (f *fakeSection) Plan(_ context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	f.got = in
	return workspacesvc.Plan{Report: f.report, Sources: f.sources, Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
		if f.onApply != nil {
			if err := f.onApply(ctx); err != nil {
				return nil, err
			}
		}
		return func(context.Context) []entities.WorkspaceNote { return f.notes }, nil
	}}, nil
}

// fakeDB runs a transaction without a database.
type fakeDB struct{}

func (fakeDB) WithTransaction(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

func newSvc(secs ...workspacesvc.Section) *Service { return New(secs, fakeDB{}) }

func TestListSections_SortedAndComplete(t *testing.T) {
	t.Parallel()
	svc := newSvc(
		&fakeSection{key: "templates", title: "Templates", count: 2},
		&fakeSection{key: "mappings", title: "Mappings", count: 5},
	)
	infos, err := svc.ListSections(t.Context())
	require.NoError(t, err)
	require.Len(t, infos, 2)
	// Sorted by key for stable output.
	assert.Equal(t, "mappings", infos[0].Key)
	assert.Equal(t, "templates", infos[1].Key)
	assert.Equal(t, int32(5), infos[0].Count)
}

func TestExport_OnlySelectedKeys(t *testing.T) {
	t.Parallel()
	svc := newSvc(
		&fakeSection{key: "mappings", exported: json.RawMessage(`{"v":1}`)},
		&fakeSection{key: "templates", exported: json.RawMessage(`{"v":2}`)},
	)
	payload, err := svc.Export(t.Context(), []string{"mappings"})
	require.NoError(t, err)

	var file entities.WorkspaceFile
	require.NoError(t, json.Unmarshal(payload, &file))
	assert.Equal(t, entities.WorkspaceFileVersion, file.Version)
	assert.Contains(t, file.Sections, "mappings")
	assert.NotContains(t, file.Sections, "templates")
}

func TestExport_EmptyKeysMeansAll(t *testing.T) {
	t.Parallel()
	svc := newSvc(
		&fakeSection{key: "mappings", exported: json.RawMessage(`{}`)},
		&fakeSection{key: "templates", exported: json.RawMessage(`{}`)},
	)
	payload, err := svc.Export(t.Context(), nil)
	require.NoError(t, err)
	var file entities.WorkspaceFile
	require.NoError(t, json.Unmarshal(payload, &file))
	assert.Len(t, file.Sections, 2)
}

func TestExport_RefusesWhatAnImportWouldNotRead(t *testing.T) {
	t.Parallel()
	svc := newSvc(&fakeSection{key: "templates", exported: json.RawMessage(`{"version":1}`)})
	payload, err := svc.Export(t.Context(), nil)
	require.NoError(t, err)

	svc.maxBytes = len(payload) - 1
	_, err = svc.Export(t.Context(), nil)
	_, ok := errors.AsType[*errs.WorkspaceFileError](err)
	assert.True(t, ok, "%v", err)
}

func buildFile(t *testing.T, sections map[string]any) []byte {
	t.Helper()
	raw := map[string]json.RawMessage{}
	for k, v := range sections {
		b, err := json.Marshal(v)
		require.NoError(t, err)
		raw[k] = b
	}
	payload, err := json.Marshal(entities.WorkspaceFile{Version: 1, Sections: raw})
	require.NoError(t, err)
	return payload
}

func TestImport_TellsWhatEverySectionDid(t *testing.T) {
	t.Parallel()
	sources := &fakeSection{key: "proto_sources", sources: []workspacesvc.Source{{ID: "s", Name: "shop"}}, notes: []entities.WorkspaceNote{{Item: "shop", Text: "not fetched"}}}
	mappings := &fakeSection{key: "mappings", report: entities.WorkspaceSectionReport{Added: []string{"a"}}}
	svc := newSvc(mappings, sources)

	payload := buildFile(t, map[string]any{
		"proto_sources": map[string]any{"version": 1}, "mappings": map[string]any{"version": 1}, "unknownX": map[string]any{"version": 9},
	})
	reports, err := svc.Import(t.Context(), entities.WorkspaceImport{Payload: payload, Strategy: entities.WorkspaceStrategyReplace})
	require.NoError(t, err)
	assert.Equal(t, []entities.WorkspaceSectionReport{
		{Key: "proto_sources", Unfinished: sources.notes},
		{Key: "unknownX", Unknown: true},
		{Key: "mappings", Added: []string{"a"}},
	}, reports)
	assert.Equal(t, entities.WorkspaceStrategyReplace, mappings.got.Strategy)
	assert.Equal(t, sources.sources, mappings.got.Sources, "the mappings learn which sources there will be")
	assert.JSONEq(t, `{"version":1}`, string(mappings.got.Payload))
}

// TestImport_FinishesWhenTheClientHasGone checks that the sections after the first follow it.
func TestImport_FinishesWhenTheClientHasGone(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	connections := &fakeSection{key: "connections", onApply: func(context.Context) error { cancel(); return nil }}
	templates := &fakeSection{key: "templates", onApply: func(ctx context.Context) error { return ctx.Err() }}

	_, err := newSvc(connections, templates).Import(ctx, entities.WorkspaceImport{Payload: buildFile(t, map[string]any{"connections": nil, "templates": nil})})
	require.NoError(t, err)
}

func TestValidate_NamesAllSectionsOfTheFile(t *testing.T) {
	t.Parallel()
	svc := newSvc(&fakeSection{key: "mappings"}, &fakeSection{key: "templates"})
	payload := buildFile(t, map[string]any{"futureThing": map[string]any{"version": 2}, "mappings": nil, "templates": nil})

	preview, err := svc.Validate(t.Context(), entities.WorkspaceImport{Payload: payload})
	require.NoError(t, err)
	assert.Equal(t, []string{"futureThing", "mappings", "templates"}, preview.FileSections)
	require.Len(t, preview.Reports, 3)

	picked, err := svc.Validate(t.Context(), entities.WorkspaceImport{Payload: payload, Keys: []string{"mappings"}})
	require.NoError(t, err)
	assert.Equal(t, preview.FileSections, picked.FileSections)
	require.Len(t, picked.Reports, 1)
	assert.NotEqual(t, preview.PlanID, picked.PlanID)
}

func TestValidate_TellsWhatIsWrongWithTheFile(t *testing.T) {
	t.Parallel()
	svc := newSvc(&fakeSection{key: "mappings"})
	for payload, want := range map[string]string{
		`{`:                               "not valid JSON",
		"\x89PNG":                         "not valid JSON",
		`{"a":1}`:                         "not a workspace file",
		`[]`:                              "not a workspace file",
		`{"version":-1,"sections":{}}`:    "not a workspace file",
		`{"version":99,"sections":{}}`:    "newer version of natscope",
		`{"version":1,"sections":"none"}`: "not a workspace file",
	} {
		in := entities.WorkspaceImport{Payload: []byte(payload)}
		_, err := svc.Validate(t.Context(), in)
		require.ErrorContains(t, err, want, payload)
		_, err = svc.Import(t.Context(), in)
		require.ErrorContains(t, err, want, payload)
	}
}

func TestNew_DeduplicatesKeysAndKeepsOrderStable(t *testing.T) {
	t.Parallel()
	// Two sections with the same key: last wins, ListSections stays unique.
	svc := newSvc(
		&fakeSection{key: "dup", title: "first"},
		&fakeSection{key: "dup", title: "second"},
		&fakeSection{key: "other"},
	)
	infos, err := svc.ListSections(t.Context())
	require.NoError(t, err)

	keys := map[string]int{}
	for _, i := range infos {
		keys[i.Key]++
	}
	for k, n := range keys {
		assert.Equal(t, 1, n, "key %q must be unique", k)
	}
	assert.Len(t, infos, 2)
}
