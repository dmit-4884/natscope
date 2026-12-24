// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"cmp"
	"context"
	"encoding/json"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	connectionssvc "github.com/dmit-4884/natscope/internal/services/connections"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

// connectionItem is the NON-SECRET projection of a saved connection. Redaction
// is structural: the converter can only copy fields this shape declares, so a
// secret added to the entity later cannot silently start being exported.
type connectionItem struct {
	Name        string                     `json:"name"`
	Description *string                    `json:"description,omitempty"`
	URLs        []string                   `json:"urls"`
	Auth        *connAuthItem              `json:"auth,omitempty"`
	TLS         *connTLSItem               `json:"tls,omitempty"`
	Connection  *entities.ConnectionConfig `json:"connection,omitempty"`
	Reconnect   *entities.ReconnectConfig  `json:"reconnect,omitempty"`
	Ping        *entities.PingConfig       `json:"ping,omitempty"`
	ReadOnly    bool                       `json:"readOnly,omitempty"`
	Label       *entities.ConnectionLabel  `json:"label,omitempty"`
}

type connAuthItem struct {
	Method   entities.AuthMethod `json:"method"`
	Username *string             `json:"username,omitempty"`
}

type connTLSItem struct {
	CaCert     *string `json:"caCert,omitempty"`
	SkipVerify bool    `json:"skipVerify,omitempty"`
	TlsFirst   bool    `json:"tlsFirst,omitempty"`
	// Mutual tells that the connection shows a client certificate, which stays out of the file along with its key.
	Mutual bool `json:"mutual,omitempty"`
}

// ConnectionsSection exports/imports saved connections WITHOUT credentials; those of a connection the file names too stay.
type ConnectionsSection struct {
	svc   connectionssvc.Service
	rules workspacesvc.Rules
}

// NewConnectionsSection constructs the connections workspace section.
func NewConnectionsSection(svc connectionssvc.Service, rules workspacesvc.Rules) *ConnectionsSection {
	return &ConnectionsSection{svc: svc, rules: rules}
}

func (s *ConnectionsSection) Key() string { return "connections" }

func (s *ConnectionsSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "Connections (no credentials)", Count: int32(len(all))}, nil
}

func (s *ConnectionsSection) Export(ctx context.Context) (json.RawMessage, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	items := slices.To(all, redactConnection)
	return json.Marshal(newItemsPayload(items))
}

// Plan works out what an import of in does.
func (s *ConnectionsSection) Plan(ctx context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	items, problem := decodeItems[connectionItem](in.Payload)
	if problem != "" {
		return refused(problem), nil
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return workspacesvc.Plan{}, err
	}
	name := func(it connectionItem) string { return strings.TrimSpace(it.Name) }
	changes, report, basis := matching[connectionItem, *entities.SavedConnection]{
		key:       name,
		storedKey: func(c *entities.SavedConnection) string { return c.Name },
		name:      name,
		stored:    func(c *entities.SavedConnection) (entities.BaseEntity, string) { return c.BaseEntity, c.Name },
		merge:     s.merge,
	}.plan(items, all, in.Strategy)
	if len(report.Deleted) > 0 {
		report.Warnings = append(report.Warnings, entities.WorkspaceNote{Text: "deleted connections go with their stored credentials"})
	}
	return workspacesvc.Plan{Report: report, Basis: basis, Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
		finish, err := s.svc.Import(ctx, changes)
		if err != nil {
			return nil, err
		}
		return func(context.Context) []entities.WorkspaceNote { finish(); return nil }, nil
	}}, nil
}

func (s *ConnectionsSection) merge(
	it connectionItem,
	stored *entities.SavedConnection,
	found bool,
) (merged[*entities.SavedConnection], error) {
	var out merged[*entities.SavedConnection]
	in := convert.Convert(it, &entities.SavedConnectionCreate{})
	in.Name = strings.TrimSpace(in.Name)
	if err := cmp.Or(s.rules.Connection(in), s.svc.ValidateCreate(in)); err != nil {
		return out, err
	}
	if !found {
		out.entity = convert.Convert(in, entities.SavedConnectionNew())
		out.entity.DropEmptyGroups()
		if out.entity.TakesSecrets() && !out.entity.HasSecrets() {
			out.warnings = append(out.warnings, "comes without its credentials: enter them before you connect")
		}
		if it.TLS != nil && it.TLS.Mutual {
			out.warnings = append(out.warnings, "comes without its client certificate: add it with its key before you connect")
		}
		return out, nil
	}
	next, dropped := stored.Replaced(in)
	if dropped {
		out.warnings = append(out.warnings,
			"the file gives it another server or user, so its stored credentials are deleted: enter them again")
	}
	if out.changed = !same(redactConnection(stored), redactConnection(next)); out.changed {
		next.Touch()
	}
	out.entity = next
	return out, nil
}

// redactConnection projects only the non-secret fields of a saved connection.
func redactConnection(c *entities.SavedConnection) connectionItem {
	item := convert.Convert(c, &connectionItem{})
	item.URLs = natsutil.StripCredentials(c.URLs)
	if item.TLS != nil {
		item.TLS.Mutual = ptr.Unwrap(c.TLS.ClientCert) != ""
	}
	return *item
}
