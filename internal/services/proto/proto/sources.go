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
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
)

// CreateSource creates a proto source.
func (s *Service) CreateSource(ctx context.Context, in *entities.ProtoSourceCreate) (*entities.ProtoSource, error) {
	if err := s.ValidateCreateSource(in); err != nil {
		return nil, err
	}
	source := newSource(in)
	if err := s.sourcesStorage.Save(ctx, source); err != nil {
		return nil, err
	}
	s.activity.sourcesChanged()
	if watchable(source) {
		s.watchAndBuild(ctx, source.Id)
	}
	s.logger.InfoContext(ctx, "created proto source",
		slog.String("id", source.Id),
		slog.String("name", source.Name),
		slog.String("type", string(source.SourceType)))
	return source, nil
}

func newSource(in *entities.ProtoSourceCreate) *entities.ProtoSource {
	source := convert.Convert(in, entities.ProtoSourceNew())
	source.Enabled = !in.Disabled
	return source
}

// forgetSource drops what the service holds in memory for a source that was deleted or changed as a whole.
func (s *Service) forgetSource(ctx context.Context, id string) {
	s.watchAndBuild(ctx, id) // ends the watch of a source that is not stored anymore
	s.registryCache.InvalidateSource(id)
}

// ValidateCreateSource normalizes and checks in as CreateSource would, without saving it. A password in the repository
// URL becomes the token.
func (s *Service) ValidateCreateSource(in *entities.ProtoSourceCreate) error {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	in.ImportRoots, in.ExcludePrefixes = protoutils.NormalizeRoots(in.ImportRoots), protoutils.NormalizeRoots(in.ExcludePrefixes)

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
		return checkAbsolute(*in.LocalPath)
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
	in.ImportRoots, in.ExcludePrefixes = replacementPaths(in.ImportRoots), replacementPaths(in.ExcludePrefixes)

	// Token wire semantics: nil = no change, empty string = remove.
	removeToken := in.Token != nil && *in.Token == ""
	if removeToken {
		in.Token = nil // Don't copy empty string into the entity's Token.
	}

	if in.LocalPath != nil {
		if err := checkAbsolute(*in.LocalPath); err != nil {
			return nil, err
		}
	}
	if in.Repository != nil {
		stored, err := s.sourcesStorage.Get(ctx, in.Id)
		if err != nil {
			return nil, err
		}
		switch stored.SourceType {
		case entities.SourceTypeGit:
			keepsToken := (stored.Token != nil || stored.SecretsMissing) && !removeToken && stored.SharesServer(*in.Repository)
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
			src.DropToken()
		}
		src.ApplyUpdate(in)
		moved = ptr.Unwrap(src.LocalPath) != oldPath
	})
	if err != nil {
		return nil, err
	}

	s.activity.sourcesChanged()
	if moved && current.SourceType == entities.SourceTypeLocal {
		s.watchAndBuild(ctx, current.Id)
	}

	s.logger.InfoContext(ctx, "updated proto source",
		slog.String("id", current.Id),
		slog.String("name", current.Name))

	return current, nil
}

// replacementPaths normalizes the paths of an update: nil leaves the stored ones, an empty list clears them.
func replacementPaths(paths []string) []string {
	if paths == nil {
		return nil
	}
	return append([]string{}, protoutils.NormalizeRoots(paths)...)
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

	s.activity.sourcesChanged()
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
			if stored.SecretsMissing {
				return &entities.RepositoryValidation{Error: new(errs.ErrProtoSourceSecretsMissing.Error())}, nil
			}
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
	if err := checkNoStrayAt(in.Repository); err != nil {
		return &entities.RepositoryValidation{Error: new(err.Error())}, nil
	}
	source := &entities.ProtoSource{Repository: in.Repository, Token: token}
	if err := s.gitFetcher.ValidateRepository(ctx, source.AuthenticatedURL()); err != nil {
		msg := "Repository is not accessible: " + err.Error()
		return &entities.RepositoryValidation{Valid: false, Error: &msg}, nil
	}
	return &entities.RepositoryValidation{Valid: true}, nil
}
