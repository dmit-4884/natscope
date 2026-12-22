// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mappings

import (
	"cmp"
	"context"
	"log/slog"
	"sync"
	"sync/atomic"

	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	slogx "github.com/altessa-s/go-slogx"
	mappingsvc "github.com/dmit-4884/natscope/internal/services/mappings"
	storage "github.com/dmit-4884/natscope/internal/storages/mappings"
)

// Service implements mappings.Service. Maintains a cached MappingResolver
// callers can read lock-free; swapped atomically after every mutation.
type Service struct {
	storage  storage.Storage
	logger   *slog.Logger
	resolver atomic.Pointer[natsutil.MappingResolver]
	// reload keeps a slow read of the mappings from replacing the resolver of a later one.
	reload   sync.Mutex
	onChange atomic.Pointer[func()]
}

// New creates a new mappings service. Loads existing mappings from storage and
// builds the initial resolver eagerly.
func New(st storage.Storage) *Service {
	s := &Service{
		storage: st,
		logger:  slog.Default().With(slogx.Module("service:mappings")),
	}
	// Best-effort initial load; empty storage still yields a working resolver.
	s.rebuildResolver(context.Background())
	return s
}

// Create creates a new subject mapping.
func (s *Service) Create(
	ctx context.Context,
	in *entities.SubjectMappingCreate,
) (*entities.SubjectMapping, error) {
	if err := s.ValidateCreate(in); err != nil {
		return nil, err
	}

	mapping := convert.Convert(in, entities.SubjectMappingNew())

	if err := s.storage.Save(ctx, mapping); err != nil {
		return nil, err
	}

	s.logger.InfoContext(ctx, "mapping created",
		slog.String("id", mapping.Id),
		slog.String("pattern", in.Pattern),
		slog.String("message_type", in.MessageType),
		slog.String("source_id", in.SourceID))

	s.afterMutation(ctx)
	return mapping, nil
}

// ValidateCreate normalizes and checks in as Create would, without saving it.
func (s *Service) ValidateCreate(in *entities.SubjectMappingCreate) error {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	if in.SourceID == "" {
		return errs.ErrMappingSourceIDRequired
	}
	return validateMapping(in.Pattern, in.MessageType, in.Framing)
}

// Get retrieves a mapping by Id.
func (s *Service) Get(ctx context.Context, id string) (*entities.SubjectMapping, error) {
	return s.storage.Get(ctx, id)
}

// Update applies partial updates to an existing mapping.
func (s *Service) Update(
	ctx context.Context,
	in *entities.SubjectMappingUpdate,
) (*entities.SubjectMapping, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	updated, err := s.storage.Update(ctx, in.Id, func(existing *entities.SubjectMapping) error {
		existing.ApplyUpdate(in)
		_ = normalize.Normalize(existing) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed entity
		if existing.SourceID == "" {
			return errs.ErrMappingSourceIDRequired
		}
		return validateMapping(existing.Pattern, existing.MessageType, existing.Framing)
	})
	if err != nil {
		return nil, err
	}

	s.afterMutation(ctx)
	return updated, nil
}

// List returns mappings with pagination.
func (s *Service) List(
	ctx context.Context,
	in *entities.SubjectMappingsList,
) (*entities.List[entities.SubjectMappings], error) {
	return s.storage.List(ctx, in)
}

// Delete deletes a mapping.
func (s *Service) Delete(ctx context.Context, id string) error {
	if err := s.storage.Delete(ctx, id); err != nil {
		return err
	}

	s.logger.InfoContext(ctx, "mapping deleted",
		slog.String("id", id))

	s.afterMutation(ctx)
	return nil
}

// Merge adds items to the stored mappings and updates those of the same pattern and source.
func (s *Service) Merge(ctx context.Context, items []*entities.SubjectMappingCreate) (*entities.SubjectMappingMergeResult, error) {
	mappings, err := s.newMappings(items)
	if err != nil {
		return nil, err
	}
	result, err := s.storage.Merge(ctx, mappings)
	if err != nil {
		return nil, err
	}
	s.logger.InfoContext(ctx, "mappings merged", slog.Int("created", result.Created), slog.Int("updated", result.Updated))
	s.afterMutation(ctx)
	return result, nil
}

// ReplaceAll makes items the only mappings and returns how many there were before.
func (s *Service) ReplaceAll(ctx context.Context, items []*entities.SubjectMappingCreate) (int64, error) {
	mappings, err := s.newMappings(items)
	if err != nil {
		return 0, err
	}
	removed, err := s.storage.ReplaceAll(ctx, mappings)
	if err != nil {
		return 0, err
	}
	s.logger.InfoContext(ctx, "mappings replaced", slog.Int("created", len(mappings)), slog.Int64("deleted", removed))
	s.afterMutation(ctx)
	return removed, nil
}

func (s *Service) newMappings(items []*entities.SubjectMappingCreate) (entities.SubjectMappings, error) {
	mappings := make(entities.SubjectMappings, len(items))
	for i, item := range items {
		if err := s.ValidateCreate(item); err != nil {
			return nil, err
		}
		mappings[i] = convert.Convert(item, entities.SubjectMappingNew())
	}
	return mappings, nil
}

// ListAll returns every mapping, oldest first.
func (s *Service) ListAll(ctx context.Context) (entities.SubjectMappings, error) {
	return s.storage.ListAll(ctx)
}

// Resolver returns the current resolver, or an empty one while the mappings have never loaded.
func (s *Service) Resolver(ctx context.Context) *natsutil.MappingResolver {
	if r := s.resolver.Load(); r != nil {
		return r
	}
	s.rebuildResolver(ctx)
	return cmp.Or(s.resolver.Load(), natsutil.NewMappingResolver(nil))
}

// SetOnChangeCallback registers cb to run after every successful mapping mutation.
func (s *Service) SetOnChangeCallback(cb func()) {
	s.onChange.Store(&cb)
}

// afterMutation makes a saved change take effect, even when the caller has gone.
func (s *Service) afterMutation(ctx context.Context) {
	s.rebuildResolver(context.WithoutCancel(ctx))
	if cb := s.onChange.Load(); cb != nil {
		(*cb)()
	}
}

// rebuildResolver reloads all mappings and atomically swaps the cached resolver, which stays when the reload fails.
func (s *Service) rebuildResolver(ctx context.Context) {
	s.reload.Lock()
	defer s.reload.Unlock()
	all, err := s.storage.ListAll(ctx)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to load mappings for resolver rebuild",
			slogx.Error(err))
		return
	}
	s.resolver.Store(natsutil.NewMappingResolver(all))
}

// validateMapping rejects an empty pattern or messageType, a pattern that isn't a valid NATS subject pattern
// and an unknown framing.
func validateMapping(pattern, messageType string, framing entities.Framing) error {
	if pattern == "" {
		return errs.ErrMappingPatternRequired
	}
	if messageType == "" {
		return errs.ErrMappingMessageTypeRequired
	}
	if !framing.Valid() {
		return errs.InvalidRequest("unknown framing %q", framing.Kind)
	}
	return natsutil.ValidateSubjectPattern(pattern)
}

// Compile-time interface check.
var _ mappingsvc.Service = (*Service)(nil)
