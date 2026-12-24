// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package workspace

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	workspacepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/workspace/v1/workspace"
)

// --- Mocks ---

type mockWorkspaceSvc struct {
	listResult   []entities.WorkspaceSectionInfo
	listErr      error
	exportResult []byte
	exportErr    error
	preview      *entities.WorkspacePreview
	validateErr  error
	importResult []entities.WorkspaceSectionReport
	importErr    error
	// got is what the last Validate or Import was called with.
	got entities.WorkspaceImport
}

func (m *mockWorkspaceSvc) ListSections(_ context.Context) ([]entities.WorkspaceSectionInfo, error) {
	return m.listResult, m.listErr
}

func (m *mockWorkspaceSvc) Export(_ context.Context, _ []string) ([]byte, error) {
	return m.exportResult, m.exportErr
}

func (m *mockWorkspaceSvc) Validate(_ context.Context, in entities.WorkspaceImport) (*entities.WorkspacePreview, error) {
	m.got = in
	return m.preview, m.validateErr
}

func (m *mockWorkspaceSvc) Import(_ context.Context, in entities.WorkspaceImport) ([]entities.WorkspaceSectionReport, error) {
	m.got = in
	return m.importResult, m.importErr
}

// --- Tests ---

func TestHandler_ListSections(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		svc := &mockWorkspaceSvc{listResult: []entities.WorkspaceSectionInfo{
			{Key: "mappings", Title: "Mappings", Count: 2},
		}}
		handler := New(svc)

		resp, err := handler.ListSections(t.Context(), connect.NewRequest(&workspacepb.ListSectionsRequest{}))
		require.NoError(t, err)
		require.Len(t, resp.Msg.Sections, 1)
		assert.Equal(t, "mappings", resp.Msg.Sections[0].GetKey())
		assert.Equal(t, int32(2), resp.Msg.Sections[0].GetCount())
	})

	t.Run("ServiceError", func(t *testing.T) {
		t.Parallel()
		svc := &mockWorkspaceSvc{listErr: errors.New("boom")}
		handler := New(svc)

		_, err := handler.ListSections(t.Context(), connect.NewRequest(&workspacepb.ListSectionsRequest{}))
		assert.Error(t, err)
	})
}

func TestHandler_ExportWorkspace(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		svc := &mockWorkspaceSvc{exportResult: []byte(`{"version":1}`)}
		handler := New(svc)

		resp, err := handler.ExportWorkspace(t.Context(), connect.NewRequest(&workspacepb.ExportWorkspaceRequest{
			SectionKeys: []string{"mappings"},
		}))
		require.NoError(t, err)
		assert.Equal(t, []byte(`{"version":1}`), resp.Msg.Payload)
	})

	t.Run("ServiceError", func(t *testing.T) {
		t.Parallel()
		svc := &mockWorkspaceSvc{exportErr: errors.New("boom")}
		handler := New(svc)

		_, err := handler.ExportWorkspace(t.Context(), connect.NewRequest(&workspacepb.ExportWorkspaceRequest{}))
		assert.Error(t, err)
	})
}

// report has every list filled, to check that none is lost on the way.
func report() entities.WorkspaceSectionReport {
	note := func(text string) []entities.WorkspaceNote { return []entities.WorkspaceNote{{Item: "x", Text: text}} }
	return entities.WorkspaceSectionReport{
		Key: "mappings", Added: []string{"a"}, Changed: []string{"c"}, Unchanged: []string{"u"}, Deleted: []string{"d"},
		Skipped: note("skipped"), Warnings: note("warning"), Problems: note("problem"), Unfinished: note("unfinished"), Unknown: true,
	}
}

func assertReport(t *testing.T, got []*workspacepb.SectionReport) {
	t.Helper()
	note := func(text string) []*workspacepb.Note { return []*workspacepb.Note{{Item: "x", Text: text}} }
	want := &workspacepb.SectionReport{
		Key: "mappings", Added: []string{"a"}, Changed: []string{"c"}, Unchanged: []string{"u"}, Deleted: []string{"d"},
		Skipped: note("skipped"), Warnings: note("warning"), Problems: note("problem"), Unfinished: note("unfinished"), Unknown: true,
	}
	require.Len(t, got, 1)
	assert.True(t, proto.Equal(want, got[0]), "%v", got[0])
}

func TestHandler_ValidateWorkspace(t *testing.T) {
	t.Parallel()
	svc := &mockWorkspaceSvc{preview: &entities.WorkspacePreview{
		Reports: []entities.WorkspaceSectionReport{report()}, FileSections: []string{"mappings", "templates"}, PlanID: "p",
	}}
	resp, err := New(svc).ValidateWorkspace(t.Context(), connect.NewRequest(&workspacepb.ValidateWorkspaceRequest{
		Payload: []byte("file"), SectionKeys: []string{"mappings"}, Strategy: workspacepb.Strategy_STRATEGY_REPLACE,
	}))
	require.NoError(t, err)
	assertReport(t, resp.Msg.GetReports())
	assert.Equal(t, []string{"mappings", "templates"}, resp.Msg.GetFileSections())
	assert.Equal(t, "p", resp.Msg.GetPlanId())
	assert.Equal(t, entities.WorkspaceImport{
		Payload: []byte("file"), Keys: []string{"mappings"}, Strategy: entities.WorkspaceStrategyReplace,
	}, svc.got)
}

func TestHandler_ImportWorkspace(t *testing.T) {
	t.Parallel()
	svc := &mockWorkspaceSvc{importResult: []entities.WorkspaceSectionReport{report()}}
	resp, err := New(svc).ImportWorkspace(t.Context(), connect.NewRequest(&workspacepb.ImportWorkspaceRequest{
		Payload: []byte("file"), Strategy: workspacepb.Strategy_STRATEGY_MERGE, PlanId: "p",
	}))
	require.NoError(t, err)
	assertReport(t, resp.Msg.GetReports())
	assert.Equal(t, entities.WorkspaceImport{Payload: []byte("file"), Strategy: entities.WorkspaceStrategyMerge, PlanID: "p"}, svc.got)
}

func TestHandler_PassesOnWhatIsWrongWithTheFile(t *testing.T) {
	t.Parallel()
	for reason, err := range map[string]error{
		"WORKSPACE_FILE_UNUSABLE":   &errs.WorkspaceFileError{Reason: "no JSON"},
		"WORKSPACE_ENTRIES_REFUSED": &errs.WorkspaceProblemsError{Problems: []string{"a: no JSON"}},
	} {
		got := New(&mockWorkspaceSvc{}).StatusErrorConvert(t.Context(), err)
		assert.Equal(t, codes.InvalidArgument, status.Code(got), reason)
		assert.ErrorContains(t, got, "no JSON")
	}
}
