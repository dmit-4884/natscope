// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// ListRefs returns the tags and branches of a Git source, or the labels of a BSR source.
func (s *Service) ListRefs(ctx context.Context, sourceID string) ([]entities.ProtoRef, error) {
	src, err := s.refSource(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	switch {
	case src.SecretsMissing:
		return nil, errs.ErrProtoSourceSecretsMissing
	case src.SourceType == entities.SourceTypeBSR:
		return s.bsrRefs(ctx, src)
	default:
		return s.gitFetcher.ListRefs(ctx, src.AuthenticatedURL())
	}
}

// finishing lets a build that was asked for run to its end when the caller leaves, as the page tells how it went to
// whoever comes back.
func finishing(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), buildTimeout)
}

// SelectRef points a Git or BSR source at a ref; compile errors come back in the outcome.
func (s *Service) SelectRef(ctx context.Context, sourceID, ref string) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	src, err := s.refSource(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := finishing(ctx)
	defer cancel()
	defer s.activity.build(sourceID)()
	resolved, err := s.resolveRef(ctx, src, ref)
	if err != nil {
		return nil, nil, err
	}
	return s.switchRef(ctx, src.Id, resolved, nil)
}

// RefreshSource rebuilds the active schema: re-resolves the selected ref or recompiles the files.
func (s *Service) RefreshSource(ctx context.Context, sourceID string) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}

	ctx, cancel := finishing(ctx)
	defer cancel()
	defer s.activity.build(sourceID)()
	var outcome *entities.CompileOutcome
	switch src.SourceType {
	case entities.SourceTypeGit, entities.SourceTypeBSR:
		if src.SelectedRef == nil {
			return nil, nil, errs.InvalidRequest("the source has no version selected: select one first")
		}
		resolved, resolveErr := s.resolveRef(ctx, src, src.FullRef())
		if resolveErr != nil {
			return nil, nil, resolveErr
		}
		return s.switchRef(ctx, src.Id, resolved, src)
	case entities.SourceTypeLocal:
		outcome, err = s.compileLocal(ctx, sourceID, false)
	case entities.SourceTypeUpload:
		outcome, err = s.compileUpload(ctx, sourceID)
	default:
		return nil, nil, errs.InvalidRequest("unsupported source type %q", src.SourceType)
	}
	if err != nil {
		return nil, outcome, err
	}
	updated, err := s.GetSource(ctx, sourceID)
	return updated, outcome, err
}

// ListRevisions returns the stored schemas of a source, newest first.
func (s *Service) ListRevisions(ctx context.Context, sourceID string) ([]entities.SchemaRevision, error) {
	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	revisions, err := s.descriptorsStorage.ListRevisions(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	active, _ := activeRevision(src) //nolint:errcheck // no active revision marks nothing active
	for i := range revisions {
		revisions[i].Active = revisions[i].Revision == active
	}
	return revisions, nil
}

func (s *Service) refSource(ctx context.Context, sourceID string) (*entities.ProtoSource, error) {
	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if src.SourceType != entities.SourceTypeGit && src.SourceType != entities.SourceTypeBSR {
		return nil, errs.InvalidRequest("only Git and BSR sources have versions to select")
	}
	return src, nil
}

// resolveRef finds the commit of ref. The source keeps on record why that did not work out.
func (s *Service) resolveRef(ctx context.Context, src *entities.ProtoSource, ref string) (resolved entities.ProtoRef, err error) {
	switch {
	case src.SecretsMissing:
		err = errs.ErrProtoSourceSecretsMissing
	case src.SourceType == entities.SourceTypeBSR:
		resolved, err = s.resolveBSRRef(ctx, src, ref)
	default:
		resolved, err = s.gitFetcher.ResolveRef(ctx, src.AuthenticatedURL(), ref)
	}
	if err != nil {
		s.recordCompile(ctx, src.Id, &build{problem: notLoaded(ref, err)})
	}
	return resolved, err
}

// notLoaded says why the files of a version are not here.
func notLoaded(ref string, err error) string {
	ref = strings.TrimPrefix(strings.TrimPrefix(ref, "refs/heads/"), "refs/tags/")
	reason := err.Error()
	for _, known := range []error{
		errs.ErrGitRepositoryNotFound, errs.ErrGitAccessDenied, errs.ErrGitRepositoryEmpty, errs.ErrGitUnreachable,
	} {
		if errors.Is(err, known) {
			reason = known.Error()
		}
	}
	if errors.Is(err, errs.ErrProtoRefNotFound) {
		reason = "the repository has no such tag, branch, label or commit"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		reason = fmt.Sprintf("it took longer than %d minutes", int(buildTimeout.Minutes()))
	}
	return fmt.Sprintf("the version %q was not loaded: %s", ref, reason)
}

// switchRef makes ref the selected version of a source and its schema the active one. A refresh passes the source as it
// was when ref was resolved in seen: when another version or repository was chosen since, that choice stays.
func (s *Service) switchRef(
	ctx context.Context,
	sourceID string,
	ref entities.ProtoRef,
	seen *entities.ProtoSource,
) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	unlock, err := s.compileLocks.Lock(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}
	defer unlock()

	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}
	if seen != nil && !sameVersion(src, seen) {
		return src, &entities.CompileOutcome{Valid: true}, nil
	}
	outcome, err := s.activateRef(ctx, src, ref)
	if err != nil {
		return nil, nil, err
	}
	if outcome.Valid {
		s.logger.InfoContext(ctx, "selected ref",
			slog.String("source_id", sourceID),
			slog.String("ref", ref.Name),
			slog.String("revision", ref.Revision))
	}
	updated, err := s.GetSource(ctx, sourceID)
	return updated, outcome, err
}

func sameVersion(a, b *entities.ProtoSource) bool {
	return a.Repository == b.Repository && a.SelectedRef != nil && b.SelectedRef != nil && *a.SelectedRef == *b.SelectedRef
}

// activateRef activates the schema of ref, which it builds unless one built with the settings of src is stored.
func (s *Service) activateRef(ctx context.Context, src *entities.ProtoSource, ref entities.ProtoRef) (*entities.CompileOutcome, error) {
	stored, err := s.descriptorsStorage.Get(ctx, src.Id, ref.Revision)
	switch {
	case err == nil && (src.SourceType == entities.SourceTypeBSR || stored.CompileSettings == compileSettings(src)):
		b := &build{schema: stored, files: len(stored.TargetFiles)}
		err = s.activate(ctx, src.Id, stored, func(src *entities.ProtoSource) { src.SelectedRef, src.LastCompile = &ref, b.result() })
		return &entities.CompileOutcome{Valid: true, MessageTypes: len(stored.MessageTypes)}, err
	case err != nil && !errors.Is(err, errs.ErrProtoDescriptorNotFound):
		return nil, err
	}

	var b *build
	var fetched *entities.ProtoFileSet
	if src.SourceType == entities.SourceTypeBSR {
		b, err = s.buildBSRRevision(ctx, src, ref)
	} else {
		b, fetched, err = s.buildGitRevision(ctx, src, ref)
	}
	if err != nil {
		if b != nil {
			b.problem = notLoaded(ref.Name, err)
			s.recordCompile(ctx, src.Id, b)
		}
		return nil, err
	}
	if b.schema != nil {
		ref.Revision = b.schema.Revision
	} else {
		b.problem = fmt.Sprintf("the version %q does not compile", ref.Name)
	}
	return b.outcome(), s.install(ctx, src.Id, b, fetched, &ref)
}

// buildGitRevision compiles a commit from the stored files, or fetches them and returns what is to be stored.
func (s *Service) buildGitRevision(
	ctx context.Context,
	src *entities.ProtoSource,
	ref entities.ProtoRef,
) (_ *build, fetched *entities.ProtoFileSet, err error) {
	fileSet, err := s.fileSetsStorage.Get(ctx, src.Id, ref.Revision)
	switch {
	case errors.Is(err, errs.ErrProtoFileSetNotFound):
		res, fetchErr := s.gitFetcher.Fetch(ctx, src.AuthenticatedURL(), ref)
		if fetchErr != nil {
			return &build{}, nil, fetchErr
		}
		fileSet = &entities.ProtoFileSet{
			SourceID:  src.Id,
			Revision:  res.Revision,
			Files:     res.Files,
			Configs:   res.Configs,
			FetchedAt: time.Now().UTC(),
		}
		fetched = fileSet
	case err != nil:
		return nil, nil, err
	}
	b, err := s.buildFiles(ctx, src, fileSet, nil, "", "")
	return b, fetched, err
}
