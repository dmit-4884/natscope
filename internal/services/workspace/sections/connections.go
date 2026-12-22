// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"cmp"
	"context"
	"encoding/json"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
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
}

// ConnectionsSection exports/imports saved connections WITHOUT credentials;
// merge keeps existing names (local secrets intact), creates new ones.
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

func (s *ConnectionsSection) Validate(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionReport, error) {
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	rep := entities.WorkspaceSectionReport{Created: int32(len(plan.create)), Deleted: plan.remove, Conflicts: plan.conflicts}
	if rep.Created > 0 {
		rep.Warnings = append(rep.Warnings, "imported connections have no credentials — set them after import")
	}
	if rep.Deleted > 0 {
		rep.Warnings = append(rep.Warnings,
			"REPLACE will permanently delete the existing saved connections AND their stored credentials")
	}
	return rep, nil
}

func (s *ConnectionsSection) Import(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionResult, error) {
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	save := s.svc.CreateAll
	if strategy == entities.WorkspaceStrategyReplace {
		save = s.svc.ReplaceAll
	}
	if err := save(ctx, plan.create); err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	res := entities.WorkspaceSectionResult{Created: int32(len(plan.create)), Deleted: plan.remove}
	if res.Created > 0 {
		res.Warnings = append(res.Warnings, "imported connections have no credentials — set them before connecting")
	}
	return res, nil
}

// connectionsPlan is what an import of a file changes.
type connectionsPlan struct {
	create    []*entities.SavedConnectionCreate
	remove    int32
	conflicts []string
}

// plan checks the file against the saved connections. Merge keeps those with a name from the file, and so their
// credentials.
func (s *ConnectionsSection) plan(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (connectionsPlan, error) {
	items, err := decodeItems[connectionItem](raw)
	if err != nil {
		return connectionsPlan{}, err
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return connectionsPlan{}, err
	}
	existing := maps.FromSliceWith(all, func(c *entities.SavedConnection) (string, struct{}) { return c.Name, struct{}{} })
	incoming := slices.To(items, func(it connectionItem) *entities.SavedConnectionCreate {
		in := convert.Convert(it, &entities.SavedConnectionCreate{})
		in.Name = strings.TrimSpace(in.Name)
		return in
	})

	name := func(in *entities.SavedConnectionCreate) string { return in.Name }
	var plan connectionsPlan
	plan.create, plan.conflicts = newcomers(incoming, name, existing, strategy)
	if strategy == entities.WorkspaceStrategyReplace {
		plan.remove = int32(len(all))
	}
	err = checkEach(plan.create, name, errs.ErrConnectionNameAlreadyInUse, func(in *entities.SavedConnectionCreate) error {
		return cmp.Or(s.rules.Connection(in), s.svc.ValidateCreate(in))
	})
	return plan, err
}

// redactConnection projects only the non-secret fields of a saved connection.
func redactConnection(c *entities.SavedConnection) connectionItem {
	item := convert.Convert(c, &connectionItem{})
	item.URLs = natsutil.StripCredentials(c.URLs)
	return *item
}
