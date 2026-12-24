// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"

	slogx "github.com/altessa-s/go-slogx"
)

func (s *Service) snapshotForSource(ctx context.Context, sourceID string) (*registry.Snapshot, error) {
	return s.snapshotAt(ctx, sourceID, "")
}

// snapshotAt returns the schema of a source with a fingerprint, or its active one. Without a schema, the error is a
// SchemaError that says what is missing and where to mend it.
func (s *Service) snapshotAt(ctx context.Context, sourceID, fingerprint string) (*registry.Snapshot, error) {
	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if errors.Is(err, errs.ErrProtoSourceNotFound) {
		return nil, &errs.SchemaError{Description: "The proto source was deleted: pick another one.", Cause: errs.ErrMappingSourceNotFound}
	}
	if err != nil {
		return nil, err
	}
	snap, err := s.findSnapshot(ctx, src, fingerprint)
	if err != nil {
		return nil, schemaError(src, fingerprint, err)
	}
	named := *snap
	named.SourceName = src.Name
	return &named, nil
}

func (s *Service) findSnapshot(ctx context.Context, src *entities.ProtoSource, fingerprint string) (*registry.Snapshot, error) {
	revision, err := activeRevision(src)
	switch {
	case !src.Enabled:
		return nil, errs.ErrMappingSourceDisabled
	case fingerprint != "":
		return s.registryCache.GetByFingerprint(ctx, src.Id, fingerprint)
	case err != nil:
		return nil, err
	}
	return s.registryCache.GetOrBuild(ctx, src.Id, revision)
}

// firstSchema tells how a source of each type gets its first schema.
var firstSchema = map[entities.SourceType]string{
	entities.SourceTypeGit:    "pick a tag, branch or commit",
	entities.SourceTypeBSR:    "pick a label or commit",
	entities.SourceTypeUpload: "upload one",
	entities.SourceTypeLocal:  "compile it",
}

func schemaError(src *entities.ProtoSource, fingerprint string, err error) error {
	out := &errs.SchemaError{Cause: err}
	switch {
	case errors.Is(err, errs.ErrMappingSourceDisabled):
		out.Description = fmt.Sprintf("The proto source %q is off: turn it on in Settings, Proto Files.", src.Name)
	case errors.Is(err, errs.ErrMappingDescriptorMissing) && fingerprint != "":
		out.Description = fmt.Sprintf("The proto source %q does not have the pinned schema version %.12s any more: "+
			"pick another version in the mapping.", src.Name, fingerprint)
	case errors.Is(err, errs.ErrMappingSelectionMissing), errors.Is(err, errs.ErrMappingDescriptorMissing):
		out.Description = fmt.Sprintf("The proto source %q has no compiled schema: %s in Settings, Proto Files.", src.Name, firstSchema[src.SourceType])
	default:
		out.Description = fmt.Sprintf("The schema of the proto source %q cannot be read: %v.", src.Name, err)
	}
	return out
}

// typeMissing says that a schema has no message type of the name.
func typeMissing(snap *registry.Snapshot, messageType string) error {
	return &errs.SchemaError{
		Description: fmt.Sprintf("The proto source %q has no message type %s: check the name, or bring the source up to date.", snap.SourceName, messageType),
		Cause:       errs.ErrProtoMessageNotFound,
	}
}

func (s *Service) snapshotForRequest(ctx context.Context, req entities.CodecRequest) (*registry.Snapshot, error) {
	if req.SourceID == "" {
		return nil, errs.ErrMappingSourceIDRequired
	}
	return s.snapshotAt(ctx, req.SourceID, req.Fingerprint)
}

func (s *Service) resolveDescriptorForMapping(
	ctx context.Context,
	m *entities.SubjectMapping,
) (*registry.Snapshot, error) {
	if m == nil {
		return nil, errs.ErrMappingNotFound
	}
	if m.SourceID == "" {
		return nil, errs.ErrMappingSourceIDRequired
	}
	pin := ""
	if m.PinnedFingerprint != nil {
		pin = *m.PinnedFingerprint
	}
	return s.snapshotAt(ctx, m.SourceID, pin)
}

func (s *Service) activeSnapshots(ctx context.Context) []*registry.Snapshot {
	sources, err := s.sourcesStorage.ListAll(ctx)
	if err != nil {
		s.logger.WarnContext(ctx, "list sources failed", slogx.Error(err))
		return nil
	}

	out := make([]*registry.Snapshot, 0, len(sources))
	for _, src := range sources {
		if !src.Enabled {
			continue
		}
		snap, err := s.snapshotForSource(ctx, src.Id)
		if err != nil {
			s.logger.DebugContext(ctx, "snapshot unavailable for source",
				slog.String("source_id", src.Id),
				slogx.Error(err))
			continue
		}
		out = append(out, snap)
	}
	return out
}
