// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mappings

import (
	"context"
	"errors"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// --- Mocks ---

type mockStorage struct {
	saveErr       error
	getResult     *entities.SubjectMapping
	getErr        error
	listResult    *entities.List[entities.SubjectMappings]
	listErr       error
	listAllResult entities.SubjectMappings
	listAllErr    error
	deleteErr     error
	setErr        error

	saveCalled    bool
	deleteCalled  bool
	deleteID      string
	setCalled     bool
	setItems      entities.SubjectMappings
	listAllCalled bool
}

func (m *mockStorage) Save(_ context.Context, _ *entities.SubjectMapping) error {
	m.saveCalled = true
	return m.saveErr
}
func (m *mockStorage) Get(_ context.Context, _ string) (*entities.SubjectMapping, error) {
	return m.getResult, m.getErr
}
func (m *mockStorage) List(_ context.Context, _ *entities.SubjectMappingsList) (*entities.List[entities.SubjectMappings], error) {
	return m.listResult, m.listErr
}
func (m *mockStorage) ListAll(_ context.Context) (entities.SubjectMappings, error) {
	m.listAllCalled = true
	return m.listAllResult, m.listAllErr
}
func (m *mockStorage) Delete(_ context.Context, id string) error {
	m.deleteCalled = true
	m.deleteID = id
	return m.deleteErr
}

// Update applies mutate to getResult and stores it through Save, like the real storage's transaction.
func (m *mockStorage) Update(
	ctx context.Context,
	id string,
	mutate func(*entities.SubjectMapping) error,
) (*entities.SubjectMapping, error) {
	existing, err := m.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := mutate(existing); err != nil {
		return nil, err
	}
	return existing, m.Save(ctx, existing)
}

func (m *mockStorage) Merge(_ context.Context, mappings entities.SubjectMappings) (*entities.SubjectMappingMergeResult, error) {
	m.setCalled = true
	m.setItems = mappings
	if m.setErr != nil {
		return nil, m.setErr
	}
	return &entities.SubjectMappingMergeResult{Created: len(mappings)}, nil
}

func (m *mockStorage) Apply(_ context.Context, changes entities.Changes[*entities.SubjectMapping]) error {
	m.setItems = changes.Save
	return m.setErr
}

// --- Tests ---

func TestService_Create(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		result, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "orders.*",
			MessageType: "api.v1.Order",
			SourceID:    "src-1",
		})
		require.NoError(t, err)
		require.NotNil(t, result)
		assert.True(t, store.saveCalled)
	})

	t.Run("DuplicatePattern", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{saveErr: errs.ErrMappingPatternAlreadyInUse}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "orders.*",
			MessageType: "api.v1.Order",
			SourceID:    "src-1",
		})
		assert.ErrorIs(t, err, errs.ErrMappingPatternAlreadyInUse)
	})

	t.Run("MissingSourceID", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "orders.*",
			MessageType: "api.v1.Order",
		})
		assert.ErrorIs(t, err, errs.ErrMappingSourceIDRequired)
	})

	t.Run("UnknownFraming", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "orders.*",
			MessageType: "api.v1.Order",
			SourceID:    "src-1",
			Framing:     entities.Framing{Kind: "zstd"},
		})
		assert.ErrorIs(t, err, errs.ErrInvalidRequest)
		assert.False(t, store.saveCalled)
	})

	t.Run("WhitespaceOnlyPattern", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "   ",
			MessageType: "api.v1.Order",
			SourceID:    "src-1",
		})
		assert.ErrorIs(t, err, errs.ErrMappingPatternRequired)
		assert.False(t, store.saveCalled)
	})

	t.Run("WhitespaceOnlyMessageType", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "orders.*",
			MessageType: "   ",
			SourceID:    "src-1",
		})
		assert.ErrorIs(t, err, errs.ErrMappingMessageTypeRequired)
		assert.False(t, store.saveCalled)
	})

	// ">" must be the last token.
	t.Run("InvalidPatternSyntax", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store)

		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
			Pattern:     "a.>.b",
			MessageType: "api.v1.Order",
			SourceID:    "src-1",
		})
		require.Error(t, err)
		assert.False(t, store.saveCalled)
	})
}

func TestService_Update(t *testing.T) {
	t.Parallel()
	pinned := "fp-1"
	current := func() *entities.SubjectMapping {
		return entities.SubjectMappingNew(func(m *entities.SubjectMapping) {
			m.Pattern, m.MessageType, m.SourceID, m.PinnedFingerprint = "orders.*", "api.v1.Order", "src-1", &pinned
			m.Framing = entities.Framing{Kind: entities.FramingGRPC}
		})
	}

	t.Run("an empty pin unpins and the framing changes", func(t *testing.T) {
		t.Parallel()
		svc := New(&mockStorage{getResult: current()})
		got, err := svc.Update(t.Context(), &entities.SubjectMappingUpdate{
			Id:                "m1",
			PinnedFingerprint: new(""),
			Framing:           &entities.Framing{Kind: entities.FramingDelimited},
		})
		require.NoError(t, err)
		assert.Nil(t, got.PinnedFingerprint)
		assert.Equal(t, entities.FramingDelimited, got.Framing.Kind)
		assert.Equal(t, "api.v1.Order", got.MessageType)
	})

	t.Run("a whitespace-only pin unpins", func(t *testing.T) {
		t.Parallel()
		svc := New(&mockStorage{getResult: current()})
		got, err := svc.Update(t.Context(), &entities.SubjectMappingUpdate{Id: "m1", PinnedFingerprint: new("  ")})
		require.NoError(t, err)
		assert.Nil(t, got.PinnedFingerprint)
	})

	t.Run("unset fields stay", func(t *testing.T) {
		t.Parallel()
		svc := New(&mockStorage{getResult: current()})
		got, err := svc.Update(t.Context(), &entities.SubjectMappingUpdate{Id: "m1", MessageType: new("api.v1.Refund")})
		require.NoError(t, err)
		assert.Equal(t, "fp-1", *got.PinnedFingerprint)
		assert.Equal(t, entities.FramingGRPC, got.Framing.Kind)
		assert.Equal(t, "api.v1.Refund", got.MessageType)
	})
}

func TestService_Get(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		mapping := entities.SubjectMappingNew(func(m *entities.SubjectMapping) {
			m.Pattern = "orders.*"
		})
		store := &mockStorage{getResult: mapping}
		svc := New(store)

		result, err := svc.Get(t.Context(), mapping.Id)
		require.NoError(t, err)
		assert.Equal(t, "orders.*", result.Pattern)
	})

	t.Run("NotFound", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{getErr: errs.ErrMappingNotFound}
		svc := New(store)

		_, err := svc.Get(t.Context(), "nonexistent")
		assert.ErrorIs(t, err, errs.ErrMappingNotFound)
	})
}

func TestService_Delete(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		existing := &entities.SubjectMapping{
			Id: "m-1",
		}
		store := &mockStorage{getResult: existing}
		svc := New(store)

		err := svc.Delete(t.Context(), "m-1")
		require.NoError(t, err)
		assert.True(t, store.deleteCalled)
		assert.Equal(t, "m-1", store.deleteID)
	})

	t.Run("StorageError", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{deleteErr: errors.New("db error")}
		svc := New(store)

		err := svc.Delete(t.Context(), "m-1")
		assert.Error(t, err)
	})
}

// TestService_Merge checks what a merge does with a set before it stores it.
func TestService_Merge(t *testing.T) {
	t.Parallel()
	store := &mockStorage{}
	_, err := New(store).Merge(t.Context(), []*entities.SubjectMappingCreate{{Pattern: " sp.x ", MessageType: " api.v1.Order ", SourceID: " src-1 "}})
	require.NoError(t, err)
	require.Len(t, store.setItems, 1)
	assert.NotEmpty(t, store.setItems[0].Id)
	assert.Equal(t, "sp.x", store.setItems[0].Pattern)
	assert.Equal(t, "api.v1.Order", store.setItems[0].MessageType)
	assert.Equal(t, "src-1", store.setItems[0].SourceID)

	for want, bad := range map[error]*entities.SubjectMappingCreate{
		errs.ErrMappingSourceIDRequired: {Pattern: "a.*", MessageType: "TypeA", SourceID: "  "},
		errs.ErrMappingPatternRequired:  {Pattern: "   ", MessageType: "TypeA", SourceID: "src-1"},
	} {
		store := &mockStorage{}
		_, err := New(store).Merge(t.Context(), []*entities.SubjectMappingCreate{bad})
		require.ErrorIs(t, err, want)
		assert.False(t, store.setCalled)
	}
	_, err = New(&mockStorage{setErr: errors.New("db error")}).Merge(t.Context(), nil)
	require.Error(t, err)
}

// TestService_Import checks that imported mappings decode once finish has run, and not before the commit.
func TestService_Import(t *testing.T) {
	t.Parallel()
	storage := &slowList{}
	svc := New(storage)
	var changed int
	svc.SetOnChangeCallback(func() { changed++ })
	mapping := entities.SubjectMappingNew(func(m *entities.SubjectMapping) { m.Pattern, m.MessageType, m.SourceID = "a", "A", "s" })

	finish, err := svc.Import(t.Context(), entities.Changes[*entities.SubjectMapping]{Save: []*entities.SubjectMapping{mapping}})
	require.NoError(t, err)
	storage.stored = entities.SubjectMappings{mapping}
	assert.Nil(t, svc.Resolver(t.Context()).Resolve("a"))
	assert.Zero(t, changed)
	finish(t.Context())
	assert.Equal(t, mapping, svc.Resolver(t.Context()).Resolve("a"))
	assert.Equal(t, 1, changed)
}

// slowList is a storage whose first listing after hold starts waits, as a slow disk would make it.
type slowList struct {
	mockStorage
	mu      sync.Mutex
	stored  entities.SubjectMappings
	reached chan struct{}
	hold    chan struct{}
}

func (s *slowList) ListAll(context.Context) (entities.SubjectMappings, error) {
	s.mu.Lock()
	read, reached := slices.Clone(s.stored), s.reached
	s.reached = nil
	s.mu.Unlock()
	if reached != nil {
		close(reached)
		<-s.hold
	}
	return read, nil
}

func (s *slowList) Save(_ context.Context, m *entities.SubjectMapping) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stored = append(s.stored, m)
	return nil
}

// TestService_ASlowReloadDoesNotHideALaterMapping lets a second mapping in while the first one's reload has read the
// mappings and not yet published them.
func TestService_ASlowReloadDoesNotHideALaterMapping(t *testing.T) {
	t.Parallel()
	store := &slowList{hold: make(chan struct{})}
	svc := New(store)
	reached := make(chan struct{})
	store.mu.Lock()
	store.reached = reached
	store.mu.Unlock()
	create := func(pattern string) {
		_, err := svc.Create(context.Background(), &entities.SubjectMappingCreate{Pattern: pattern, MessageType: "T", SourceID: "s"})
		assert.NoError(t, err)
	}

	var group sync.WaitGroup
	group.Go(func() { create("first") })
	<-reached
	group.Go(func() { create("second") })
	require.Eventually(t, func() bool { store.mu.Lock(); defer store.mu.Unlock(); return len(store.stored) == 2 }, time.Second, time.Millisecond)
	time.Sleep(20 * time.Millisecond) // the second reload gets its chance to run past the first
	close(store.hold)
	group.Wait()

	assert.NotNil(t, svc.Resolver(t.Context()).Resolve("second"))
}

func TestService_ListAll(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		expected := entities.SubjectMappings{
			{Id: "m1", Pattern: "orders.*"},
		}
		store := &mockStorage{listAllResult: expected}
		svc := New(store)

		result, err := svc.ListAll(t.Context())
		require.NoError(t, err)
		assert.Len(t, result, 1)
		assert.True(t, store.listAllCalled)
	})

	t.Run("StorageError", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{listAllErr: errors.New("db error")}
		svc := New(store)

		_, err := svc.ListAll(t.Context())
		assert.Error(t, err)
	})
}

func TestService_OnChangeCallback(t *testing.T) {
	t.Parallel()

	store := &mockStorage{}
	svc := New(store)
	var calls atomic.Int32
	svc.SetOnChangeCallback(func() { calls.Add(1) })

	_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{
		Pattern:     "orders.*",
		MessageType: "api.v1.Order",
		SourceID:    "src-1",
	})
	require.NoError(t, err)
	assert.Equal(t, int32(1), calls.Load(), "a mutation must notify")

	_, err = svc.Create(t.Context(), &entities.SubjectMappingCreate{Pattern: "a..b", MessageType: "t", SourceID: "src-1"})
	require.Error(t, err)
	svc.Resolver(t.Context())
	assert.Equal(t, int32(1), calls.Load(), "failed mutations and reads must not notify")
}

// leavingStorage saves a mapping as the client goes away, and like a database refuses the reads of a canceled request.
type leavingStorage struct {
	mockStorage
	leave context.CancelFunc
}

func (s *leavingStorage) Save(_ context.Context, in *entities.SubjectMapping) error {
	s.listAllResult = append(s.listAllResult, in)
	s.leave()
	return nil
}

func (s *leavingStorage) ListAll(ctx context.Context) (entities.SubjectMappings, error) {
	return s.listAllResult, ctx.Err()
}

func TestResolver_SeesAChangeWhoseClientHasGone(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	svc := New(&leavingStorage{leave: cancel})

	_, err := svc.Create(ctx, &entities.SubjectMappingCreate{Pattern: "orders.*", MessageType: "api.v1.Order", SourceID: "src-1"})
	require.NoError(t, err)

	assert.NotNil(t, svc.Resolver(t.Context()).Resolve("orders.new"))
}

func TestResolver_StaysWhenTheReloadFails(t *testing.T) {
	t.Parallel()
	store := &mockStorage{listAllResult: entities.SubjectMappings{{Pattern: "orders.*", MessageType: "api.v1.Order", SourceID: "src-1"}}}
	svc := New(store)
	store.listAllErr = errors.New("disk failure")

	require.NoError(t, svc.Delete(t.Context(), "other"))

	assert.NotNil(t, svc.Resolver(t.Context()).Resolve("orders.new"))
}

func TestResolver_IsEmptyWhenTheMappingsNeverLoaded(t *testing.T) {
	t.Parallel()
	svc := New(&mockStorage{listAllErr: errors.New("disk failure")})

	assert.Nil(t, svc.Resolver(t.Context()).Resolve("orders.new"))
}
