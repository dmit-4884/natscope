// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"fmt"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
)

// Import saves sources with their schemas and deletes others, in the transaction on ctx.
func (s *Service) Import(
	ctx context.Context,
	save []entities.ProtoSourceImport,
	remove []string,
) (finish func(ctx context.Context) []entities.WorkspaceNote, err error) {
	for _, in := range save {
		if in.Upload != nil {
			in.Source.ActiveSchema, in.Source.LastCompile = activeSchema(in.Upload.Descriptor), in.Upload.Result
		}
	}
	changes := entities.Changes[*entities.ProtoSource]{
		Save:   slices.To(save, func(in entities.ProtoSourceImport) *entities.ProtoSource { return in.Source }),
		Delete: remove,
	}
	if _, err := s.sourcesStorage.Apply(ctx, changes); err != nil {
		return nil, err
	}
	for _, in := range save {
		if err := s.saveImported(ctx, in); err != nil {
			return nil, err
		}
	}
	return func(ctx context.Context) []entities.WorkspaceNote { return s.finishImport(ctx, save, remove) }, nil
}

// saveImported stores the schemas and files of an imported source.
func (s *Service) saveImported(ctx context.Context, in entities.ProtoSourceImport) error {
	schemas := in.Versions
	if in.Upload != nil {
		schemas = append(schemas, in.Upload.Descriptor)
		if in.Upload.Files != nil {
			in.Upload.Files.SourceID = in.Source.Id
			if err := s.fileSetsStorage.Save(ctx, in.Upload.Files); err != nil {
				return err
			}
		}
	}
	for _, schema := range schemas {
		schema.SourceID = in.Source.Id
		if err := s.descriptorsStorage.Save(ctx, schema); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) finishImport(ctx context.Context, saved []entities.ProtoSourceImport, removed []string) []entities.WorkspaceNote {
	for _, id := range removed {
		s.forgetSource(ctx, id)
	}
	var notes []entities.WorkspaceNote
	for _, in := range saved {
		s.forgetSource(ctx, in.Source.Id)
		if problem := s.loadImported(ctx, in); problem != "" {
			notes = append(notes, entities.WorkspaceNote{Item: in.Source.Name, Text: problem})
		}
	}
	s.notifyReload(ctx)
	return notes
}

// loadImported gets the schema an imported source does not bring along and returns what went wrong, if anything. A
// watched directory compiles on its own.
func (s *Service) loadImported(ctx context.Context, in entities.ProtoSourceImport) string {
	var outcome *entities.CompileOutcome
	var err error
	source := in.Source
	switch {
	case in.Ref != "":
		if _, outcome, err = s.SelectRef(ctx, source.Id, in.Ref); err != nil {
			return fmt.Sprintf("the version %s was not fetched: %v", in.Ref, err)
		}
	case source.SourceType == entities.SourceTypeLocal && source.Enabled && !source.WatcherEnabled:
		if _, outcome, err = s.RefreshSource(ctx, source.Id); err != nil {
			return fmt.Sprintf("the directory was not compiled: %v", err)
		}
	}
	if outcome != nil && !outcome.Valid {
		return "the schema does not compile"
	}
	return ""
}

// PinnedVersions returns the stored schemas of a source that mappings are pinned to.
func (s *Service) PinnedVersions(ctx context.Context, sourceID string) ([]*entities.ProtoDescriptor, error) {
	mappings, err := s.mappingsService.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	var versions []*entities.ProtoDescriptor
	seen := map[string]bool{}
	for _, m := range mappings {
		if m.SourceID != sourceID || m.PinnedFingerprint == nil || seen[*m.PinnedFingerprint] {
			continue
		}
		seen[*m.PinnedFingerprint] = true
		version, err := s.descriptorsStorage.GetByFingerprint(ctx, sourceID, *m.PinnedFingerprint)
		if errors.Is(err, errs.ErrProtoDescriptorNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		versions = append(versions, version)
	}
	return versions, nil
}

// CheckVersion completes a schema that comes from elsewhere and refuses one that is not what its fingerprint says.
func (s *Service) CheckVersion(version *entities.ProtoDescriptor) error {
	if version.Revision == "" || hash.SHA256HexBytes(version.DescriptorSet) != version.Fingerprint {
		return errs.InvalidRequest("the schema version %.12s is damaged", version.Fingerprint)
	}
	parsed, err := protoschema.ParseSchema(version.DescriptorSet)
	if err != nil {
		return errs.InvalidRequest("the schema version %.12s cannot be read: %v", version.Fingerprint, err)
	}
	if len(version.TargetFiles) == 0 {
		version.TargetFiles = protoschema.OwnFiles(parsed)
	}
	version.MessageTypes = parsed.MessagesIn(version.TargetFiles)
	return nil
}
