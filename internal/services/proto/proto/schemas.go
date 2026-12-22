// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	"google.golang.org/protobuf/reflect/protoreflect"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

func activeRevision(src *entities.ProtoSource) (string, error) {
	if !src.Enabled {
		return "", errs.ErrMappingSourceDisabled
	}
	switch src.SourceType {
	case entities.SourceTypeLocal:
		return LocalRevision, nil
	case entities.SourceTypeUpload:
		if src.ActiveSchema == nil {
			return "", errs.ErrMappingSelectionMissing
		}
		return src.ActiveSchema.Revision, nil
	case entities.SourceTypeGit, entities.SourceTypeBSR:
		if src.SelectedRef == nil || src.SelectedRef.Revision == "" {
			return "", errs.ErrMappingSelectionMissing
		}
		return src.SelectedRef.Revision, nil
	default:
		return "", errs.ErrMappingSelectionMissing
	}
}

func (s *Service) storeSchema(
	ctx context.Context,
	src *entities.ProtoSource,
	revision, digest string,
	fds []protoreflect.FileDescriptor,
) (*entities.ProtoDescriptor, error) {
	descSet, err := s.serialize(fds)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "serialize descriptors")
	}
	d, err := s.saveSchema(ctx, src.Id, revision, descSet, s.extractTypes(fds), slices.To(fds, protoreflect.FileDescriptor.Path),
		compileSettings(src), digest)
	return d, err
}

func compileSettings(src *entities.ProtoSource) string {
	if len(src.ImportRoots) == 0 && len(src.ExcludePrefixes) == 0 {
		return ""
	}
	return strings.Join(src.ImportRoots, "\x00") + "\x01" + strings.Join(src.ExcludePrefixes, "\x00")
}

func (s *Service) saveSchema(
	ctx context.Context,
	sourceID, revision string,
	descSet []byte,
	messageTypes, targetFiles []string,
	settings, digest string,
) (*entities.ProtoDescriptor, error) {
	d := &entities.ProtoDescriptor{
		SourceID:        sourceID,
		Revision:        revision,
		DescriptorSet:   descSet,
		Fingerprint:     hash.SHA256HexBytes(descSet),
		MessageTypes:    messageTypes,
		TargetFiles:     targetFiles,
		CompiledAt:      time.Now().UnixMilli(),
		CompileSettings: settings,
		FilesDigest:     digest,
	}
	if err := s.descriptorsStorage.Save(ctx, d); err != nil {
		return nil, coreerrs.WrapOperation(err, "save descriptor")
	}
	s.registryCache.Invalidate(sourceID, revision)
	s.pruneRevisions(ctx, sourceID, revision)
	return d, nil
}

func (s *Service) pruneRevisions(ctx context.Context, sourceID, saved string) {
	stored, err := s.descriptorsStorage.ListRevisions(ctx, sourceID)
	if err != nil || len(stored) <= maxStoredRevisions {
		return
	}
	keep := map[string]bool{saved: true}
	if src, getErr := s.sourcesStorage.Get(ctx, sourceID); getErr == nil && src.ActiveSchema != nil {
		keep[src.ActiveSchema.Revision] = true
	}
	pinned := map[string]bool{}
	if s.mappingsService != nil {
		all, listErr := s.mappingsService.ListAll(ctx)
		if listErr != nil {
			return
		}
		for _, m := range all {
			if m.SourceID == sourceID && m.PinnedFingerprint != nil {
				pinned[*m.PinnedFingerprint] = true
			}
		}
	}
	for _, d := range stored[maxStoredRevisions:] {
		if keep[d.Revision] || pinned[d.Fingerprint] {
			continue
		}
		if delErr := s.descriptorsStorage.Delete(ctx, sourceID, d.Revision); delErr != nil {
			s.logger.WarnContext(ctx, "prune schema revision", slog.String("source_id", sourceID), slogx.Error(delErr))
			continue
		}
		//nolint:errcheck // a leftover file set only costs disk
		_ = s.fileSetsStorage.Delete(ctx, sourceID, d.Revision)
		s.registryCache.Invalidate(sourceID, d.Revision)
	}
}

func (s *Service) hasSchema(ctx context.Context, sourceID, revision string) (bool, error) {
	_, err := s.descriptorsStorage.Get(ctx, sourceID, revision)
	if errors.Is(err, errs.ErrProtoDescriptorNotFound) {
		return false, nil
	}
	return err == nil, err
}

// activeSchema describes d as the schema its source decodes with.
func activeSchema(d *entities.ProtoDescriptor) *entities.SchemaRevision {
	return &entities.SchemaRevision{
		Revision:     d.Revision,
		Fingerprint:  d.Fingerprint,
		CompiledAt:   d.CompiledAt,
		MessageCount: int32(len(d.MessageTypes)), //nolint:gosec // bounded by descriptor size
		Active:       true,
	}
}
