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

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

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
	// Versions are the schemas mappings are pinned to.
	Versions []versionItem `json:"versions,omitempty"`
}

type versionItem struct {
	Revision      string   `json:"revision"`
	Fingerprint   string   `json:"fingerprint"`
	DescriptorSet []byte   `json:"descriptorSet"`
	TargetFiles   []string `json:"targetFiles,omitempty"`
	CompiledAt    int64    `json:"compiledAt,omitempty"`
}

type uploadItem struct {
	Files         []uploadFileItem `json:"files,omitempty"`
	DescriptorSet []byte           `json:"descriptorSet,omitempty"`
}

type uploadFileItem struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// ProtoSourcesSection exports/imports proto sources WITHOUT git tokens; the token of a source the file names too stays.
type ProtoSourcesSection struct {
	svc   protosvc.SourceTransfer
	rules workspacesvc.Rules
}

// NewProtoSourcesSection constructs the proto-sources workspace section.
func NewProtoSourcesSection(svc protosvc.SourceTransfer, rules workspacesvc.Rules) *ProtoSourcesSection {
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
		pinned, err := s.svc.PinnedVersions(ctx, src.Id)
		if err != nil {
			return nil, err
		}
		item.Versions = atlasslices.To(pinned, func(d *entities.ProtoDescriptor) versionItem { return *convert.Convert(d, &versionItem{}) })
		items = append(items, item)
	}
	return json.Marshal(newItemsPayload(items))
}

// Plan works out what an import of in does.
func (s *ProtoSourcesSection) Plan(ctx context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	items, problem := decodeItems[protoSourceItem](in.Payload)
	if problem != "" {
		return refused(problem), nil
	}
	all, err := s.svc.ListAllSources(ctx)
	if err != nil {
		return workspacesvc.Plan{}, err
	}
	importer := sourceImport{ProtoSourcesSection: s, imports: map[string]entities.ProtoSourceImport{}, versions: map[string][]entities.SchemaRevision{}}
	for _, source := range all {
		if importer.versions[source.Id], err = s.svc.ListRevisions(ctx, source.Id); err != nil {
			return workspacesvc.Plan{}, err
		}
	}
	name := func(it protoSourceItem) string { return strings.TrimSpace(it.Name) }
	changes, report, basis := matching[protoSourceItem, *entities.ProtoSource]{
		key:       name,
		storedKey: func(source *entities.ProtoSource) string { return source.Name },
		name:      name,
		stored: func(source *entities.ProtoSource) (entities.BaseEntity, string) {
			return source.BaseEntity, source.Name
		},
		merge: func(it protoSourceItem, stored *entities.ProtoSource, found bool) (merged[*entities.ProtoSource], error) {
			return importer.merge(ctx, it, stored, found)
		},
	}.plan(items, all, in.Strategy)
	if len(report.Deleted) > 0 {
		report.Warnings = append(report.Warnings, entities.WorkspaceNote{Text: "deleted proto sources go with their tokens and schemas"})
	}
	save := atlasslices.To(changes.Save, func(source *entities.ProtoSource) entities.ProtoSourceImport { return importer.imports[source.Id] })
	return workspacesvc.Plan{
		Report:  report,
		Basis:   basis,
		Sources: importer.sources(all, changes),
		Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
			return s.svc.Import(ctx, save, changes.Delete)
		},
	}, nil
}

// sourceImport makes sources of the items of a file.
type sourceImport struct {
	*ProtoSourcesSection
	// imports are what is saved with each source, by its id.
	imports map[string]entities.ProtoSourceImport
	// versions are the stored schemas of each source, by its id.
	versions map[string][]entities.SchemaRevision
}

func (s sourceImport) merge(
	ctx context.Context,
	it protoSourceItem,
	stored *entities.ProtoSource,
	found bool,
) (merged[*entities.ProtoSource], error) {
	var out merged[*entities.ProtoSource]
	in := convert.Convert(it, &entities.ProtoSourceCreate{})
	if err := cmp.Or(s.rules.Source(in), s.svc.ValidateCreateSource(in)); err != nil {
		return out, err
	}
	remote := in.SourceType == entities.SourceTypeGit || in.SourceType == entities.SourceTypeBSR
	if found {
		var dropped bool
		if out.entity, dropped = stored.Replaced(in); dropped {
			out.warnings = append(out.warnings, "the file points it at another server, so its token is deleted: enter a new one")
		}
		out.changed = !same(redactProtoSource(stored), redactProtoSource(out.entity))
	} else {
		stored = &entities.ProtoSource{}
		out.entity = convert.Convert(in, entities.ProtoSourceNew())
		out.entity.Enabled = !in.Disabled
		if remote && in.Token == nil {
			out.warnings = append(out.warnings, "comes without a token: set one if the repository is private")
		}
	}

	save := entities.ProtoSourceImport{Source: out.entity}
	sameBuild := slices.Equal(stored.ImportRoots, in.ImportRoots) && slices.Equal(stored.ExcludePrefixes, in.ExcludePrefixes)
	var err error
	switch {
	case in.SourceType == entities.SourceTypeUpload && it.Upload != nil:
		save.Upload, err = s.upload(ctx, out.entity, it.Upload.schema(), sameBuild)
	case remote && it.Ref != "":
		if out.entity.ActiveSchema == nil || out.entity.FullRef() != it.Ref || out.entity.Repository != stored.Repository || !sameBuild {
			save.Ref = it.Ref
		}
	case in.SourceType == entities.SourceTypeLocal:
		if checked, pathErr := s.svc.ValidateLocalPath(ctx, *in.LocalPath); pathErr != nil || !checked.Valid {
			out.warnings = append(out.warnings, fmt.Sprintf(
				"the directory %s is not on this machine or has no .proto files: the source decodes nothing until it does", *in.LocalPath))
		}
	}
	if err != nil {
		return out, err
	}
	if save.Versions, err = s.missingVersions(it, save, s.versions[stored.Id]); err != nil {
		return out, err
	}
	out.changed = out.changed || save.Upload != nil || save.Ref != "" || len(save.Versions) > 0
	if found && out.changed {
		out.entity.Touch()
	}
	s.imports[out.entity.Id] = save
	return out, nil
}

// upload builds what the file brings, unless source has that schema already.
func (s sourceImport) upload(
	ctx context.Context,
	source *entities.ProtoSource,
	upload entities.SchemaUpload,
	sameBuild bool,
) (*entities.BuiltSchema, error) {
	if source.ActiveSchema != nil && sameBuild {
		revision, err := s.svc.UploadRevision(upload)
		if err != nil || revision == source.ActiveSchema.Revision {
			return nil, err
		}
	}
	return s.svc.BuildUpload(ctx, source, upload)
}

// missingVersions returns the schemas of the file that are not stored. One whose revision is taken by another schema, as
// that of a directory always is, goes by its fingerprint.
func (s sourceImport) missingVersions(
	it protoSourceItem,
	save entities.ProtoSourceImport,
	stored []entities.SchemaRevision,
) ([]*entities.ProtoDescriptor, error) {
	if save.Upload != nil {
		d := save.Upload.Descriptor
		stored = append(slices.Clone(stored), entities.SchemaRevision{Revision: d.Revision, Fingerprint: d.Fingerprint})
	}
	var missing []*entities.ProtoDescriptor
	for _, item := range it.Versions {
		if slices.ContainsFunc(stored, func(r entities.SchemaRevision) bool { return r.Fingerprint == item.Fingerprint }) {
			continue
		}
		version := convert.Convert(item, &entities.ProtoDescriptor{})
		if err := s.svc.CheckVersion(version); err != nil {
			return nil, err
		}
		if save.Source.SourceType == entities.SourceTypeLocal ||
			slices.ContainsFunc(stored, func(r entities.SchemaRevision) bool { return r.Revision == version.Revision }) {
			version.Revision = version.Fingerprint
		}
		stored = append(slices.Clone(stored), entities.SchemaRevision{Revision: version.Revision, Fingerprint: version.Fingerprint})
		missing = append(missing, version)
	}
	return missing, nil
}

// sources are the proto sources as the import leaves them.
func (s sourceImport) sources(all entities.ProtoSources, changes entities.Changes[*entities.ProtoSource]) []workspacesvc.Source {
	out := []workspacesvc.Source{}
	for _, source := range all {
		if !slices.Contains(changes.Delete, source.Id) {
			out = append(out, toSource(source, s.versions[source.Id], s.imports[source.Id]))
		}
	}
	for _, source := range changes.Save {
		if _, stored := s.versions[source.Id]; !stored {
			out = append(out, toSource(source, nil, s.imports[source.Id]))
		}
	}
	return out
}

func toSource(source *entities.ProtoSource, stored []entities.SchemaRevision, save entities.ProtoSourceImport) workspacesvc.Source {
	fingerprints := atlasslices.To(stored, func(r entities.SchemaRevision) string { return r.Fingerprint })
	if save.Upload != nil {
		fingerprints = append(fingerprints, save.Upload.Descriptor.Fingerprint)
	}
	for _, version := range save.Versions {
		fingerprints = append(fingerprints, version.Fingerprint)
	}
	return workspacesvc.Source{ID: source.Id, Name: source.Name, Fingerprints: fingerprints}
}

// storedSources are the proto sources as they are now.
func storedSources(ctx context.Context, svc protosvc.SourceTransfer) ([]workspacesvc.Source, error) {
	all, err := svc.ListAllSources(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]workspacesvc.Source, len(all))
	for i, source := range all {
		versions, err := svc.ListRevisions(ctx, source.Id)
		if err != nil {
			return nil, err
		}
		out[i] = toSource(source, versions, entities.ProtoSourceImport{})
	}
	return out, nil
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
