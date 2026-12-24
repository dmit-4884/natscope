// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"log/slog"

	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/bsr"
)

// CreateSource creates a proto source.
func (s *Service) CreateSource(ctx context.Context, in *entities.ProtoSourceCreate) (*entities.ProtoSource, error) {
	sources, err := s.CreateSources(ctx, []*entities.ProtoSourceCreate{in})
	if err != nil {
		return nil, err
	}
	return sources[0], nil
}

// CreateSources creates every source of in, or none when one of them is refused.
func (s *Service) CreateSources(ctx context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error) {
	sources, err := s.newSources(in)
	if err != nil {
		return nil, err
	}
	if err := s.sourcesStorage.Save(ctx, sources...); err != nil {
		return nil, err
	}
	s.sourcesCreated(ctx, sources)
	return sources, nil
}

// ReplaceSources makes in the only sources; the previous ones go with their tokens, schemas and files.
func (s *Service) ReplaceSources(ctx context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error) {
	sources, err := s.newSources(in)
	if err != nil {
		return nil, err
	}
	gone, err := s.sourcesStorage.ReplaceAll(ctx, sources)
	if err != nil {
		return nil, err
	}
	for _, id := range gone {
		s.forgetSource(ctx, id)
	}
	if len(gone) > 0 {
		s.notifyReload(ctx)
	}
	s.sourcesCreated(ctx, sources)
	return sources, nil
}

func (s *Service) newSources(in []*entities.ProtoSourceCreate) (entities.ProtoSources, error) {
	sources := make(entities.ProtoSources, len(in))
	for i, item := range in {
		if err := s.ValidateCreateSource(item); err != nil {
			return nil, err
		}
		sources[i] = convert.Convert(item, entities.ProtoSourceNew())
		sources[i].Enabled = !item.Disabled
	}
	return sources, nil
}

func (s *Service) sourcesCreated(ctx context.Context, sources entities.ProtoSources) {
	for _, source := range sources {
		if watchable(source) {
			s.watchAndBuild(ctx, source.Id)
		}
		s.logger.InfoContext(ctx, "created proto source",
			slog.String("id", source.Id),
			slog.String("name", source.Name),
			slog.String("type", string(source.SourceType)))
	}
}

// forgetSource drops what the service holds in memory for a deleted source.
func (s *Service) forgetSource(ctx context.Context, id string) {
	s.watchAndBuild(ctx, id) // ends the watch: the source is not stored anymore
	s.registryCache.InvalidateSource(id)
}

// ValidateCreateSource normalizes and checks in as CreateSource would, without saving it. A password in the repository
// URL becomes the token.
func (s *Service) ValidateCreateSource(in *entities.ProtoSourceCreate) error {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	if in.Name == "" {
		return errs.InvalidRequest("a proto source needs a name")
	}
	switch in.SourceType {
	case entities.SourceTypeGit:
		repository, token, err := liftRepositoryToken(withUsername(in.Repository, in.Username), in.Token, in.Username != "")
		if err != nil {
			return err
		}
		in.Repository, in.Token = repository, token
		return nil
	case entities.SourceTypeLocal:
		if in.LocalPath == nil {
			return errs.InvalidRequest("a local source needs the path of its directory")
		}
		return nil
	case entities.SourceTypeUpload:
		return nil
	case entities.SourceTypeBSR:
		_, err := bsr.ParseModule(in.Repository)
		return err
	default:
		return errs.InvalidRequest("unsupported source type %q", in.SourceType)
	}
}

// GetSource retrieves a source by Id.
func (s *Service) GetSource(ctx context.Context, id string) (*entities.ProtoSource, error) {
	return s.sourcesStorage.Get(ctx, id)
}

// ListSources returns sources for a user with pagination.
func (s *Service) ListSources(
	ctx context.Context,
	in *entities.ProtoSourcesList,
) (*entities.List[entities.ProtoSources], error) {
	return s.sourcesStorage.List(ctx, in)
}

// ListAllSources returns every source, oldest first.
func (s *Service) ListAllSources(ctx context.Context) (entities.ProtoSources, error) {
	return s.sourcesStorage.ListAll(ctx)
}

// UpdateSource updates a proto source. A repository on another server drops the stored token, unless in brings one for it.
func (s *Service) UpdateSource(ctx context.Context, in *entities.ProtoSourceUpdate) (*entities.ProtoSource, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	// Token wire semantics: nil = no change, empty string = remove.
	removeToken := in.Token != nil && *in.Token == ""
	if removeToken {
		in.Token = nil // Don't copy empty string into the entity's Token.
	}

	if in.Repository != nil {
		stored, err := s.sourcesStorage.Get(ctx, in.Id)
		if err != nil {
			return nil, err
		}
		switch stored.SourceType {
		case entities.SourceTypeGit:
			keepsToken := stored.Token != nil && !removeToken && stored.SharesServer(*in.Repository)
			named := *in.Repository == stored.Repository || keepsToken || !removeToken && sameUser(*in.Repository, stored.Repository)
			repository, token, err := liftRepositoryToken(*in.Repository, in.Token, named)
			if err != nil {
				return nil, err
			}
			in.Repository, in.Token = &repository, token
		case entities.SourceTypeBSR:
			if _, err := bsr.ParseModule(*in.Repository); err != nil {
				return nil, err
			}
		default:
			return nil, errs.InvalidRequest("a source of the type %s has no repository", stored.SourceType)
		}
	}

	moved := false
	current, err := s.sourcesStorage.Update(ctx, in.Id, func(src *entities.ProtoSource) {
		oldPath := ptr.Unwrap(src.LocalPath)
		if removeToken || in.Repository != nil && !src.SharesServer(*in.Repository) {
			src.Token = nil
		}
		src.ApplyUpdate(in)
		moved = ptr.Unwrap(src.LocalPath) != oldPath
	})
	if err != nil {
		return nil, err
	}

	if moved && current.SourceType == entities.SourceTypeLocal {
		s.watchAndBuild(ctx, current.Id)
	}

	s.logger.InfoContext(ctx, "updated proto source",
		slog.String("id", current.Id),
		slog.String("name", current.Name))

	return current, nil
}

// DeleteSource deletes a proto source with its token, schemas and files; payloads mapped to it stop decoding.
func (s *Service) DeleteSource(ctx context.Context, id string) error {
	if err := s.sourcesStorage.Delete(ctx, id); err != nil {
		return err
	}

	s.forgetSource(ctx, id)
	s.notifyReload(ctx)

	s.logger.InfoContext(ctx, "deleted proto source", slog.String("id", id))

	return nil
}

// SetEnabled enables or disables a source.
func (s *Service) SetEnabled(ctx context.Context, sourceID string, enabled bool) (*entities.ProtoSource, error) {
	source, err := s.sourcesStorage.Update(ctx, sourceID, func(src *entities.ProtoSource) {
		src.Enabled = enabled
		src.Touch()
	})
	if err != nil {
		return nil, err
	}

	if source.SourceType == entities.SourceTypeLocal {
		s.watchAndBuild(ctx, sourceID)
	}

	s.registryCache.InvalidateSource(sourceID)
	s.notifyReload(ctx)

	s.logger.InfoContext(ctx, "source enabled state changed",
		slog.String("id", sourceID),
		slog.Bool("enabled", enabled))

	return source, nil
}

// SetWatcher enables or disables the file watcher of a source with a local directory. A directory that cannot be
// watched leaves the source as it was; a disabled source is watched once it is enabled.
func (s *Service) SetWatcher(ctx context.Context, sourceID string, enabled bool) (*entities.ProtoSource, error) {
	unlock, err := s.watchLocks.Lock(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	defer unlock()

	source, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if source.SourceType != entities.SourceTypeLocal {
		return nil, errs.InvalidRequest("only a source with a local directory can be watched")
	}

	watched := source.WatcherEnabled
	source.WatcherEnabled = enabled
	watch := watchable(source)
	if watch {
		err = s.fileWatcher.Watch(sourceID, *source.LocalPath)
	}
	if err == nil {
		source, err = s.sourcesStorage.Update(ctx, sourceID, func(src *entities.ProtoSource) {
			src.WatcherEnabled = enabled
			src.Touch()
		})
	}
	if err != nil {
		if watch && !watched {
			s.fileWatcher.Unwatch(sourceID)
		}
		return nil, err
	}

	if watch {
		s.catchUpInBackground(ctx, sourceID)
	} else {
		s.fileWatcher.Unwatch(sourceID)
	}

	s.logger.InfoContext(ctx, "watcher state changed",
		slog.String("id", sourceID),
		slog.Bool("watcher_enabled", enabled))

	return source, nil
}

// ValidateRepository probes a Git repo or BSR module under in.Token, or under the stored token of in.SourceID when that
// belongs to the same server. The outcome is on the returned entity, error reserved for genuine internal failures.
func (s *Service) ValidateRepository(
	ctx context.Context,
	in entities.RepositoryProbe,
) (*entities.RepositoryValidation, error) {
	token := in.Token
	if token == nil && in.SourceID != "" {
		stored, err := s.sourcesStorage.Get(ctx, in.SourceID)
		if err != nil {
			return nil, err
		}
		if stored.SourceType == in.SourceType && stored.SharesServer(in.Repository) {
			token = stored.Token
		}
	}
	if in.SourceType == entities.SourceTypeBSR {
		if err := s.validateModule(ctx, in.Repository, token); err != nil {
			msg := "Module is not accessible: " + err.Error()
			return &entities.RepositoryValidation{Valid: false, Error: &msg}, nil
		}
		return &entities.RepositoryValidation{Valid: true}, nil
	}
	source := &entities.ProtoSource{Repository: in.Repository, Token: token}
	if err := s.gitFetcher.ValidateRepository(ctx, source.AuthenticatedURL()); err != nil {
		msg := "Repository is not accessible: " + err.Error()
		return &entities.RepositoryValidation{Valid: false, Error: &msg}, nil
	}
	return &entities.RepositoryValidation{Valid: true}, nil
}
