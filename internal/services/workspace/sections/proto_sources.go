// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	atlasslices "github.com/altessa-s/go-atlas-core/collections/slices"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

// protoSourceItem is the NON-SECRET projection of a proto source — git auth
// Token deliberately absent.
type protoSourceItem struct {
	Name            string      `json:"name"`
	SourceType      string      `json:"sourceType"`
	Repository      string      `json:"repository,omitempty"`
	Username        string      `json:"username,omitempty"`
	LocalPath       *string     `json:"localPath,omitempty"`
	WatcherEnabled  bool        `json:"watcherEnabled,omitempty"`
	ImportRoots     []string    `json:"importRoots,omitempty"`
	ExcludePrefixes []string    `json:"excludePrefixes,omitempty"`
	Ref             string      `json:"ref,omitempty"`
	Upload          *uploadItem `json:"upload,omitempty"`
	Disabled        bool        `json:"disabled,omitempty"`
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
	svc   protosvc.SourceManager
	rules workspacesvc.Rules
}

// NewProtoSourcesSection constructs the proto-sources workspace section.
func NewProtoSourcesSection(svc protosvc.SourceManager, rules workspacesvc.Rules) *ProtoSourcesSection {
	return &ProtoSourcesSection{svc: svc, rules: rules}
}

func (s *ProtoSourcesSection) Key() string { return "proto_sources" }

func (s *ProtoSourcesSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	all, err := s.svc.ListAllSources(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "Proto Sources (no tokens)", Count: int32(len(all))}, nil
}

func (s *ProtoSourcesSection) Export(ctx context.Context) (json.RawMessage, error) {
	all, err := s.svc.ListAllSources(ctx)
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
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	rep := entities.WorkspaceSectionReport{Created: int32(len(plan.create)), Deleted: plan.remove, Conflicts: plan.conflicts}
	if plan.needsToken() {
		rep.Warnings = append(rep.Warnings, "Git and BSR sources are imported without tokens — set them after import")
	}
	if rep.Deleted > 0 {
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
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	save := s.svc.CreateSources
	if strategy == entities.WorkspaceStrategyReplace {
		save = s.svc.ReplaceSources
	}
	sources, err := save(ctx, atlasslices.To(plan.create, func(p plannedSource) *entities.ProtoSourceCreate { return p.in }))
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}

	res := entities.WorkspaceSectionResult{Created: int32(len(sources)), Deleted: plan.remove}
	for i, source := range sources {
		if problem := s.loadSchema(ctx, source, plan.create[i].item); problem != "" {
			res.Warnings = append(res.Warnings, fmt.Sprintf("source %q: %s", source.Name, problem))
		}
	}
	if plan.needsToken() {
		res.Warnings = append(res.Warnings, "Git and BSR sources imported without tokens — set them before fetching")
	}
	return res, nil
}

// plannedSource is a source to create and the item of the file it comes from.
type plannedSource struct {
	in   *entities.ProtoSourceCreate
	item protoSourceItem
}

// sourcesPlan is what an import of a file changes.
type sourcesPlan struct {
	create    []plannedSource
	remove    int32
	conflicts []string
}

func (p sourcesPlan) needsToken() bool {
	return slices.ContainsFunc(p.create, func(source plannedSource) bool {
		return source.in.SourceType == entities.SourceTypeGit || source.in.SourceType == entities.SourceTypeBSR
	})
}

// plan checks the file against the stored sources. Merge keeps those with a name from the file, and so their tokens.
func (s *ProtoSourcesSection) plan(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (sourcesPlan, error) {
	items, err := decodeItems[protoSourceItem](raw)
	if err != nil {
		return sourcesPlan{}, err
	}
	all, err := s.svc.ListAllSources(ctx)
	if err != nil {
		return sourcesPlan{}, err
	}
	existing := maps.FromSliceWith(all, func(src *entities.ProtoSource) (string, struct{}) { return src.Name, struct{}{} })
	incoming := atlasslices.To(items, func(it protoSourceItem) plannedSource {
		in := convert.Convert(it, &entities.ProtoSourceCreate{})
		in.Name = strings.TrimSpace(in.Name)
		return plannedSource{in: in, item: it}
	})

	name := func(p plannedSource) string { return p.in.Name }
	var plan sourcesPlan
	plan.create, plan.conflicts = newcomers(incoming, name, existing, strategy)
	if strategy == entities.WorkspaceStrategyReplace {
		plan.remove = int32(len(all))
	}
	err = checkEach(plan.create, name, errs.ErrProtoSourceNameAlreadyInUse, func(p plannedSource) error {
		if refused := cmp.Or(s.rules.Source(p.in), s.svc.ValidateCreateSource(p.in)); refused != nil || p.item.Upload == nil {
			return refused
		}
		return s.svc.ValidateUpload(ctx, p.in, p.item.Upload.schema())
	})
	return plan, err
}

// loadSchema gives an imported source the schema it had and returns what went wrong, if anything. A watched directory
// compiles on its own.
func (s *ProtoSourcesSection) loadSchema(ctx context.Context, source *entities.ProtoSource, it protoSourceItem) string {
	var outcome *entities.CompileOutcome
	var err error
	switch {
	case it.Ref != "":
		if _, outcome, err = s.svc.SelectRef(ctx, source.Id, it.Ref); err != nil {
			return fmt.Sprintf("ref %q not selected: %v", it.Ref, err)
		}
	case it.Upload != nil:
		if _, outcome, err = s.svc.UploadSchema(ctx, source.Id, it.Upload.schema()); err != nil {
			return fmt.Sprintf("upload not restored: %v", err)
		}
	case source.SourceType == entities.SourceTypeLocal && source.Enabled && !source.WatcherEnabled:
		if _, outcome, err = s.svc.RefreshSource(ctx, source.Id); err != nil {
			return fmt.Sprintf("directory not compiled: %v", err)
		}
	}
	if outcome != nil && !outcome.Valid {
		return "the schema does not compile"
	}
	return ""
}

func (u *uploadItem) schema() entities.SchemaUpload {
	return entities.SchemaUpload{
		DescriptorSet: u.DescriptorSet,
		Files: atlasslices.To(u.Files, func(f uploadFileItem) entities.ProtoFileEntry {
			return entities.ProtoFileEntry{Path: f.Path, Content: f.Content}
		}),
	}
}

func redactProtoSource(src *entities.ProtoSource) protoSourceItem {
	item := convert.Convert(src, &protoSourceItem{})
	item.Disabled = !src.Enabled
	item.Ref = src.FullRef()
	item.Repository, item.Username = splitUsername(src.Repository)
	return *item
}

// splitUsername takes the user out of an http(s) repository URL. The export leaves the password out, and a lone user in
// a URL would read as a token.
func splitUsername(repository string) (bare, username string) {
	u, err := url.Parse(repository)
	if err != nil || u.User == nil || (u.Scheme != "http" && u.Scheme != "https") {
		return repository, ""
	}
	username = u.User.Username()
	u.User = nil
	return u.String(), username
}
