// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"context"
	"log/slog"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	slogx "github.com/altessa-s/go-slogx"
	connectionsvc "github.com/dmit-4884/natscope/internal/services/connections"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	storage "github.com/dmit-4884/natscope/internal/storages/connections"
	layoutsstorage "github.com/dmit-4884/natscope/internal/storages/layouts"
)

// Service implements connections.Service.
type Service struct {
	storage         storage.Storage
	layouts         layoutsstorage.Storage
	natService      natssvc.ConnectionManager
	hostCliContexts bool
	logger          *slog.Logger
}

// New creates a new connections service; hostCliContexts lets it read the nats CLI contexts of the host it runs on.
func New(storage storage.Storage, layouts layoutsstorage.Storage, natService natssvc.ConnectionManager, hostCliContexts bool) *Service {
	return &Service{
		storage:         storage,
		layouts:         layouts,
		natService:      natService,
		hostCliContexts: hostCliContexts,
		logger:          slog.Default().With(slogx.Module("service:connections")),
	}
}

// Create creates a new saved connection for the user.
func (s *Service) Create(
	ctx context.Context,
	in *entities.SavedConnectionCreate,
) (*entities.SavedConnection, error) {
	if err := prepareCreate(in); err != nil {
		return nil, err
	}

	conn := newConnection(in)
	if err := s.storage.Save(ctx, conn); err != nil {
		return nil, err
	}

	s.logger.InfoContext(ctx, "connection created",
		slog.String("id", conn.Id),
		slog.String("name", in.Name))

	return conn, nil
}

// Import makes changes in the transaction on ctx; finish ends the NATS connections whose settings changed.
func (s *Service) Import(ctx context.Context, changes entities.Changes[*entities.SavedConnection]) (finish func(), err error) {
	before, err := s.storage.Apply(ctx, changes)
	if err != nil {
		return nil, err
	}
	now := maps.FromSliceWith(changes.Save, func(c *entities.SavedConnection) (string, *entities.SavedConnection) { return c.Id, c })
	return func() {
		for _, old := range before {
			if c, ok := now[old.Id]; !ok || !old.SameLink(c) {
				s.natService.DisconnectFromPool(old.Id)
			}
		}
	}, nil
}

func newConnection(in *entities.SavedConnectionCreate) *entities.SavedConnection {
	connection := convert.Convert(in, entities.SavedConnectionNew())
	connection.DropEmptyGroups()
	return connection
}

// ValidateCreate checks in as Create would, without saving it.
func (s *Service) ValidateCreate(in *entities.SavedConnectionCreate) error {
	return prepareCreate(in)
}

// prepareCreate normalizes and checks a new connection and moves the credentials in its URLs into its auth config.
func prepareCreate(in *entities.SavedConnectionCreate) error {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	// buf.validate min_len=1 runs on the raw request; re-check after the trim
	// normalizer so a whitespace-only name can't persist as an empty name.
	if strings.TrimSpace(in.Name) == "" {
		return errs.ErrConnectionNameRequired
	}
	if err := validateLabel(in.Label); err != nil {
		return err
	}

	urls, auth, err := liftURLCredentials(in.URLs, in.Auth)
	if err != nil {
		return err
	}
	in.URLs, in.Auth = urls, auth
	return nil
}

// Get returns errs.ErrSavedConnectionNotFound if not found.
func (s *Service) Get(ctx context.Context, id string) (*entities.SavedConnection, error) {
	return s.storage.Get(ctx, id)
}

func (s *Service) List(
	ctx context.Context,
	in *entities.SavedConnectionsList,
) (*entities.List[entities.SavedConnections], error) {
	return s.storage.List(ctx, in)
}

// ListAll returns every connection, oldest first.
func (s *Service) ListAll(ctx context.Context) (entities.SavedConnections, error) {
	return s.storage.ListAll(ctx)
}

// Update changes what in brings. errs.ErrConnectionSecretsForSavedServers when it names another server without the
// secrets for it: nothing is saved then.
func (s *Service) Update(
	ctx context.Context,
	in *entities.SavedConnectionUpdate,
) (*entities.SavedConnection, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	// A provided name that trims to empty must be rejected (UpdateConnection has
	// no buf.validate min_len on name, so this is the only guard).
	if in.Name != nil && strings.TrimSpace(*in.Name) == "" {
		return nil, errs.ErrConnectionNameRequired
	}
	if err := validateLabel(in.Label); err != nil {
		return nil, err
	}

	urls, auth, err := liftURLCredentials(in.URLs, in.Auth)
	if err != nil {
		return nil, err
	}
	in.URLs, in.Auth = urls, auth

	var linkChanged bool
	updated, err := s.storage.Update(ctx, in.Id, func(existing *entities.SavedConnection) error {
		before := *existing
		if refusal := existing.ApplyUpdate(in); refusal != nil {
			return refusal
		}
		if linkChanged = !before.SameLink(existing); linkChanged {
			existing.Meta = nil // the last test was of another server or user
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	// A new name or label leaves the live views of the connection running.
	if linkChanged {
		s.natService.DisconnectFromPool(in.Id)
	}

	s.logger.InfoContext(ctx, "connection updated",
		slog.String("id", in.Id))

	return updated, nil
}

// Delete permanently removes a connection.
func (s *Service) Delete(ctx context.Context, id string) error {
	if err := s.storage.Delete(ctx, id); err != nil {
		return err
	}
	s.natService.DisconnectFromPool(id)
	s.logger.InfoContext(ctx, "connection deleted", slog.String("id", id))
	return nil
}

// Duplicate copies a connection under a new name; BaseEntity is saved/restored
// around the copy because WithIgnoreFields can't block embedded-struct paths.
func (s *Service) Duplicate(
	ctx context.Context,
	id string,
	newName string,
) (*entities.SavedConnection, error) {
	if strings.TrimSpace(newName) == "" {
		return nil, errs.ErrConnectionNameRequired
	}

	existing, err := s.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if existing.SecretsMissing { // the copy would have no trace of the credentials it lacks
		return nil, errs.ErrConnectionSecretsMissing
	}

	conn := entities.SavedConnectionNew()
	base := conn.BaseEntity
	convert.Convert(existing, conn, convert.WithIgnoreFields("Name", "Meta"))
	conn.BaseEntity = base
	conn.Name = strings.TrimSpace(newName)

	if err := s.storage.Save(ctx, conn); err != nil {
		return nil, err
	}

	s.logger.InfoContext(ctx, "connection duplicated",
		slog.String("source_id", id),
		slog.String("new_id", conn.Id),
		slog.String("new_name", newName))

	return conn, nil
}

// TestConnection probes NATS. With ConnectionID set, the saved connection gives what the request leaves out, its secrets
// for its own servers only. The result is saved to Meta when the request tests the connection as it is saved.
func (s *Service) TestConnection(
	ctx context.Context,
	in *entities.TestConnectionRequest,
) (*entities.TestConnectionResult, error) {
	urls, auth, err := liftURLCredentials(in.URLs, in.Auth)
	if err != nil {
		return nil, err
	}
	in.URLs, in.Auth = urls, auth

	recordable := false
	if in.ConnectionID != "" {
		saved, getErr := s.storage.Get(ctx, in.ConnectionID)
		if getErr != nil {
			return nil, getErr
		}
		tried, triedErr := saved.Tried(in)
		if triedErr != nil {
			return nil, triedErr
		}
		// What is left of lost credentials is no login. The ones typed anew are, and so is a login without any.
		typed := entities.SavedConnection{Auth: in.Auth, TLS: in.TLS}
		if saved.SecretsMissing && tried.TakesSecrets() && !typed.HasSecrets() {
			return nil, errs.ErrConnectionSecretsMissing
		}
		in.URLs, in.Auth, in.TLS, in.Connection = tried.URLs, tried.Auth, tried.TLS, tried.Connection
		recordable = isAsSaved(tried, saved)
	}
	if in.ConnectTimeout == nil && in.Connection != nil {
		in.ConnectTimeout = in.Connection.ConnectTimeout
	}

	result, err := s.natService.TestConnection(ctx, in)
	if err != nil {
		return nil, err
	}

	if recordable {
		s.recordTestResult(ctx, in.ConnectionID, result)
	}

	return result, nil
}

// connectionSettings is what a ConnectionConfig changes about a connection, with unset and empty alike.
type connectionSettings struct {
	connectTimeout                             time.Duration
	name, inboxPrefix, domain, apiPrefix       string
	noEcho, noRandomize, ignoreDiscoveredHosts bool
}

// isAsSaved reports whether a test of tried says something about saved.
func isAsSaved(tried, saved *entities.SavedConnection) bool {
	if settingsOf(tried.Connection) != settingsOf(saved.Connection) {
		return false
	}
	same := *tried
	same.Connection = saved.Connection
	return same.SameLink(saved)
}

func settingsOf(c *entities.ConnectionConfig) connectionSettings {
	if c == nil {
		return connectionSettings{}
	}
	return connectionSettings{
		connectTimeout:        ptr.Unwrap(c.ConnectTimeout),
		name:                  ptr.Unwrap(c.ConnectionName),
		inboxPrefix:           ptr.Unwrap(c.InboxPrefix),
		domain:                ptr.Unwrap(c.JetstreamDomain),
		apiPrefix:             ptr.Unwrap(c.JetstreamAPIPrefix),
		noEcho:                c.NoEcho,
		noRandomize:           c.NoRandomize,
		ignoreDiscoveredHosts: c.IgnoreDiscoveredServers,
	}
}

// recordTestResult saves a probe result, even when the caller has gone; a failure is only logged.
func (s *Service) recordTestResult(ctx context.Context, id string, result *entities.TestConnectionResult) {
	if err := s.storage.SaveProbe(context.WithoutCancel(ctx), id, entities.NewConnectionMetaFromTestResult(result)); err != nil {
		s.logger.WarnContext(ctx, "failed to persist test meta",
			slog.String("id", id),
			slogx.Error(err))
	}
}

// maxLabelText is the longest label text, in characters, a connection takes.
const maxLabelText = 16

// validateLabel applies the API's label rules to every path, workspace import included.
func validateLabel(label *entities.ConnectionLabel) error {
	if label == nil {
		return nil
	}
	formatting := func(r rune) bool { return unicode.In(r, unicode.Cc, unicode.Cf) }
	switch {
	case utf8.RuneCountInString(label.Text) > maxLabelText, strings.ContainsFunc(label.Text, formatting):
		return errs.ErrConnectionLabelInvalid
	case label.Color < entities.LabelColorUnspecified || label.Color > entities.LabelColorRed:
		return errs.ErrConnectionLabelInvalid
	}
	return nil
}

// liftURLCredentials moves credentials embedded in server URLs into the auth
// config, which is vault-backed; leaving them in the URL would persist them as
// plaintext. An explicit auth config in the same request is a conflict, not a
// tie to resolve.
func liftURLCredentials(urls []string, auth *entities.AuthConfig) ([]string, *entities.AuthConfig, error) {
	cleaned, creds, err := natsutil.SplitCredentials(urls)
	if err != nil {
		return nil, nil, err
	}
	if len(cleaned) > maxServers {
		return nil, nil, errs.InvalidRequest("a connection takes %d servers at most, and this one has %d", maxServers, len(cleaned))
	}
	if creds == nil {
		return cleaned, auth, nil
	}
	if !auth.IsEmpty() {
		return nil, nil, errs.ErrConnectionURLCredentialsConflict
	}
	return cleaned, authFromURLCredentials(creds), nil
}

// maxServers is the most servers a connection takes, as in the API contract. An entry with a list counts each of them.
const maxServers = 32

// authFromURLCredentials maps lifted URL credentials onto the auth method.
func authFromURLCredentials(creds *natsutil.URLCredentials) *entities.AuthConfig {
	if creds.Token != "" {
		return &entities.AuthConfig{
			Method: entities.AuthMethodToken,
			Token:  new(creds.Token),
		}
	}
	return &entities.AuthConfig{
		Method:   entities.AuthMethodUserPass,
		Username: new(creds.Username),
		Password: new(creds.Password),
	}
}

// Compile-time interface check.
var _ connectionsvc.Service = (*Service)(nil)
