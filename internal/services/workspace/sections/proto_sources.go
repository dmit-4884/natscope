// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	atlasslices "github.com/altessa-s/go-atlas-core/collections/slices"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

// protoSourceItem is the NON-SECRET projection of a proto source — git auth
// Token deliberately absent.
type protoSourceItem struct {
	Name            string      `json:"name"`
	SourceType      string      `json:"sourceType"`
	Repository      string      `json:"repository,omitempty"`
	LocalPath       *string     `json:"localPath,omitempty"`
	WatcherEnabled  bool        `json:"watcherEnabled,omitempty"`
	ImportRoots     []string    `json:"importRoots,omitempty"`
	ExcludePrefixes []string    `json:"excludePrefixes,omitempty"`
	Ref             string      `json:"ref,omitempty"`
	Upload          *uploadItem `json:"upload,omitempty"`
}

type uploadItem struct {
	Files         []uploadFileItem `json:"files,omitempty"`
	DescriptorSet []byte           `json:"descriptorSet,omitempty"`
}

type uploadFileItem struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// ProtoSourcesSection exports/imports proto sources WITHOUT git tokens; merge
// keeps existing names, creates new ones.
type ProtoSourcesSection struct {
	svc protosvc.SourceManager
}

// NewProtoSourcesSection constructs the proto-sources workspace section.
func NewProtoSourcesSection(svc protosvc.SourceManager) *ProtoSourcesSection {
	return &ProtoSourcesSection{svc: svc}
}

func (s *ProtoSourcesSection) Key() string { return "proto_sources" }

func (s *ProtoSourcesSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	all, err := s.all(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "Proto Sources (no tokens)", Count: int32(len(all))}, nil
}

func (s *ProtoSourcesSection) Export(ctx context.Context) (json.RawMessage, error) {
	all, err := s.all(ctx)
	if err != nil {
		return nil, err
	}
	items := make([]protoSourceItem, 0, len(all))
	for _, src := range all {
		item := redactProtoSource(src)
		if src.SourceType == entities.SourceTypeUpload && src.ActiveSchema != nil {
			upload, uErr := s.svc.UploadedSchema(ctx, src.Id)
			if uErr != nil {
				return nil, uErr
			}
			item.Upload = &uploadItem{
				DescriptorSet: upload.DescriptorSet,
				Files: atlasslices.To(upload.Files, func(f entities.ProtoFileEntry) uploadFileItem {
					return uploadFileItem{Path: f.Path, Content: f.Content}
				}),
			}
		}
		items = append(items, item)
	}
	return json.Marshal(newItemsPayload(items))
}

func (s *ProtoSourcesSection) Validate(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionReport, error) {
	items, err := decodeItems[protoSourceItem](raw)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	existing, err := s.existingNames(ctx)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	if err := s.checkCreates(items, kept(existing, strategy)); err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	created, deleted, conflicts := createOnlyPlan(
		existing,
		atlasslices.To(items, func(i protoSourceItem) string { return i.Name }),
		strategy,
	)
	rep := entities.WorkspaceSectionReport{Created: created, Deleted: deleted, Conflicts: conflicts}
	if hasTokenSource(items) {
		rep.Warnings = append(rep.Warnings, "Git and BSR sources are imported without tokens — set them after import")
	}
	if deleted > 0 {
		rep.Warnings = append(rep.Warnings,
			"REPLACE will permanently delete the existing proto sources AND their stored git tokens")
	}
	return rep, nil
}

func (s *ProtoSourcesSection) Import(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionResult, error) {
	items, err := decodeItems[protoSourceItem](raw)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	all, err := s.all(ctx)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	existing := maps.FromSliceWith(all, func(src *entities.ProtoSource) (string, struct{}) {
		return src.Name, struct{}{}
	})
	if err := s.checkCreates(items, kept(existing, strategy)); err != nil {
		return entities.WorkspaceSectionResult{}, err
	}

	var res entities.WorkspaceSectionResult
	if strategy == entities.WorkspaceStrategyReplace {
		// Delete before create: the active-name unique index rejects a create that
		// collides with a not-yet-deleted record.
		for _, src := range all {
			if dErr := s.svc.DeleteSource(ctx, src.Id); dErr != nil {
				return res, dErr
			}
			res.Deleted++
		}
		for _, it := range items {
			if cErr := s.create(ctx, it, &res); cErr != nil {
				return res, cErr
			}
		}
		if hasTokenSource(items) {
			res.Warnings = append(res.Warnings, "Git and BSR sources imported without tokens — set them before fetching")
		}
		return res, nil
	}

	for _, it := range items {
		if _, ok := existing[it.Name]; ok {
			continue
		}
		if cErr := s.create(ctx, it, &res); cErr != nil {
			return res, cErr
		}
	}
	if hasTokenSource(items) {
		res.Warnings = append(res.Warnings, "Git and BSR sources imported without tokens — set them before fetching")
	}
	return res, nil
}

// checkCreates refuses a file whose sources to create include a malformed one or a name used twice, before anything
// changes; the sources named in keep are not created.
func (s *ProtoSourcesSection) checkCreates(items []protoSourceItem, keep map[string]struct{}) error {
	seen := make(map[string]struct{}, len(items))
	for _, it := range items {
		if _, ok := keep[it.Name]; ok {
			continue
		}
		in := convert.Convert(&it, &entities.ProtoSourceCreate{})
		if err := s.svc.ValidateCreateSource(in); err != nil {
			return &errs.WorkspaceItemError{Item: it.Name, Cause: err}
		}
		if _, twice := seen[in.Name]; twice {
			return &errs.WorkspaceItemError{Item: it.Name, Cause: errs.ErrProtoSourceNameAlreadyInUse}
		}
		seen[in.Name] = struct{}{}
	}
	return nil
}

func (s *ProtoSourcesSection) create(ctx context.Context, it protoSourceItem, res *entities.WorkspaceSectionResult) error {
	src, err := s.svc.CreateSource(ctx, convert.Convert(&it, &entities.ProtoSourceCreate{}))
	if err != nil {
		return err
	}
	res.Created++
	switch {
	case it.Ref != "":
		_, outcome, err := s.svc.SelectRef(ctx, src.Id, it.Ref)
		switch {
		case err != nil:
			res.Warnings = append(res.Warnings, fmt.Sprintf("source %q: ref %q not selected: %v", it.Name, it.Ref, err))
		case !outcome.Valid:
			res.Warnings = append(res.Warnings, fmt.Sprintf("source %q: ref %q does not compile", it.Name, it.Ref))
		}
	case it.Upload != nil:
		_, outcome, err := s.svc.UploadSchema(ctx, src.Id, entities.SchemaUpload{
			DescriptorSet: it.Upload.DescriptorSet,
			Files: atlasslices.To(it.Upload.Files, func(f uploadFileItem) entities.ProtoFileEntry {
				return entities.ProtoFileEntry{Path: f.Path, Content: f.Content}
			}),
		})
		switch {
		case err != nil:
			res.Warnings = append(res.Warnings, fmt.Sprintf("source %q: upload not restored: %v", it.Name, err))
		case !outcome.Valid:
			res.Warnings = append(res.Warnings, fmt.Sprintf("source %q: uploaded schema does not compile", it.Name))
		}
	}
	return nil
}

func redactProtoSource(src *entities.ProtoSource) protoSourceItem {
	item := convert.Convert(src, &protoSourceItem{})
	if src.SelectedRef != nil {
		item.Ref = src.SelectedRef.Name
	}
	return *item
}

func hasTokenSource(items []protoSourceItem) bool {
	return slices.ContainsFunc(items, func(it protoSourceItem) bool {
		return it.SourceType == string(entities.SourceTypeGit) || it.SourceType == string(entities.SourceTypeBSR)
	})
}

func (s *ProtoSourcesSection) all(ctx context.Context) (entities.ProtoSources, error) {
	res, err := s.svc.ListSources(ctx, &entities.ProtoSourcesList{
		Limit: new(listAllLimit),
	})
	if err != nil {
		return nil, err
	}
	return res.Items, nil
}

func (s *ProtoSourcesSection) existingNames(ctx context.Context) (map[string]struct{}, error) {
	all, err := s.all(ctx)
	if err != nil {
		return nil, err
	}
	return maps.FromSliceWith(all, func(src *entities.ProtoSource) (string, struct{}) {
		return src.Name, struct{}{}
	}), nil
}
