// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"cmp"
	"maps"
	"time"

	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/connections/sqlite/sqlcgen"
)

// The names of a connection's secrets in the vault.
const (
	secretPassword    = "auth.password"
	secretToken       = "auth.token"
	secretNkeySeed    = "auth.nkeySeed"
	secretCredentials = "auth.credentials"
	secretJWT         = "auth.jwt"
	secretClientKey   = "tls.clientKey"
)

func toConnection(r sqlcgen.ConnectionRow, secrets map[string]string) *entities.SavedConnection {
	c := &entities.SavedConnection{
		Id:          r.ID,
		CreatedAt:   time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt:   time.UnixMilli(r.UpdatedAt).UTC(),
		Name:        r.Name,
		Description: r.Description,
		URLs:        r.Urls,
		Auth: &entities.AuthConfig{
			Method:      entities.AuthMethod(r.AuthMethod),
			Username:    r.AuthUsername,
			Password:    ptr.WrapNonZero(secrets[secretPassword]),
			Token:       ptr.WrapNonZero(secrets[secretToken]),
			NkeySeed:    ptr.WrapNonZero(secrets[secretNkeySeed]),
			Credentials: ptr.WrapNonZero(secrets[secretCredentials]),
			JWT:         ptr.WrapNonZero(secrets[secretJWT]),
		},
		TLS: &entities.TlsConfig{
			CaCert:     r.TlsCaCert,
			ClientCert: r.TlsClientCert,
			ClientKey:  ptr.WrapNonZero(secrets[secretClientKey]),
			SkipVerify: r.TlsSkipVerify,
			TlsFirst:   r.TlsFirst,
		},
		Connection: &entities.ConnectionConfig{
			ConnectTimeout:          r.ConnectTimeout,
			ConnectionName:          r.ClientName,
			InboxPrefix:             r.InboxPrefix,
			NoEcho:                  r.NoEcho,
			NoRandomize:             r.NoRandomize,
			IgnoreDiscoveredServers: r.IgnoreDiscoveredServers,
			JetstreamDomain:         r.JetstreamDomain,
			JetstreamAPIPrefix:      r.JetstreamApiPrefix,
		},
		Reconnect: &entities.ReconnectConfig{
			MaxReconnects:        r.MaxReconnects,
			ReconnectWait:        r.ReconnectWait,
			ReconnectBufSize:     r.ReconnectBufSize,
			RetryOnFailedConnect: r.RetryOnFailedConnect,
		},
		Ping: &entities.PingConfig{
			PingInterval:        r.PingInterval,
			MaxPingsOutstanding: r.MaxPingsOutstanding,
		},
		ReadOnly: r.ReadOnly,
		Label:    toLabel(r),
		Meta:     toProbe(r),
	}
	c.DropEmptyGroups()
	return c
}

func toLabel(r sqlcgen.ConnectionRow) *entities.ConnectionLabel {
	if r.LabelText == nil {
		return nil
	}
	return &entities.ConnectionLabel{Text: *r.LabelText, Color: entities.LabelColor(ptr.Unwrap(r.LabelColor))}
}

func toProbe(r sqlcgen.ConnectionRow) *entities.ConnectionMeta {
	if r.ProbedAt == nil {
		return nil
	}
	return &entities.ConnectionMeta{
		LastTestedAt:     time.UnixMilli(*r.ProbedAt).UTC(),
		LastSuccess:      ptr.Unwrap(r.ProbeSuccess),
		LastRTTMs:        r.ProbeRttMs,
		ServerVersion:    r.ProbeServerVersion,
		ServerName:       r.ProbeServerName,
		ServerID:         r.ProbeServerID,
		ClusterName:      r.ProbeClusterName,
		MaxPayload:       r.ProbeMaxPayload,
		JetstreamEnabled: r.ProbeJetstreamEnabled,
		ConnectedURL:     r.ProbeConnectedUrl,
		LastError:        r.ProbeError,
	}
}

func fromConnection(c *entities.SavedConnection) sqlcgen.PutConnectionParams {
	auth := cmp.Or(c.Auth, &entities.AuthConfig{})
	tls := cmp.Or(c.TLS, &entities.TlsConfig{})
	connection := cmp.Or(c.Connection, &entities.ConnectionConfig{})
	reconnect := cmp.Or(c.Reconnect, &entities.ReconnectConfig{})
	ping := cmp.Or(c.Ping, &entities.PingConfig{})

	params := sqlcgen.PutConnectionParams{
		ID:                      c.Id,
		Name:                    c.Name,
		Description:             c.Description,
		Urls:                    c.URLs,
		ReadOnly:                c.ReadOnly,
		AuthMethod:              int32(auth.Method),
		AuthUsername:            auth.Username,
		TlsCaCert:               tls.CaCert,
		TlsClientCert:           tls.ClientCert,
		TlsSkipVerify:           tls.SkipVerify,
		TlsFirst:                tls.TlsFirst,
		ConnectTimeout:          connection.ConnectTimeout,
		ClientName:              connection.ConnectionName,
		InboxPrefix:             connection.InboxPrefix,
		NoEcho:                  connection.NoEcho,
		NoRandomize:             connection.NoRandomize,
		IgnoreDiscoveredServers: connection.IgnoreDiscoveredServers,
		JetstreamDomain:         connection.JetstreamDomain,
		JetstreamApiPrefix:      connection.JetstreamAPIPrefix,
		MaxReconnects:           reconnect.MaxReconnects,
		ReconnectWait:           reconnect.ReconnectWait,
		ReconnectBufSize:        reconnect.ReconnectBufSize,
		RetryOnFailedConnect:    reconnect.RetryOnFailedConnect,
		PingInterval:            ping.PingInterval,
		MaxPingsOutstanding:     ping.MaxPingsOutstanding,
		CreatedAt:               c.CreatedAt.UnixMilli(),
		UpdatedAt:               c.UpdatedAt.UnixMilli(),
	}
	if !c.Label.IsEmpty() {
		params.LabelText, params.LabelColor = &c.Label.Text, new(int32(c.Label.Color))
	}
	return params
}

func fromProbe(id string, m *entities.ConnectionMeta) sqlcgen.PutProbeParams {
	return sqlcgen.PutProbeParams{
		ID:                    id,
		ProbedAt:              new(m.LastTestedAt.UnixMilli()),
		ProbeSuccess:          &m.LastSuccess,
		ProbeRttMs:            m.LastRTTMs,
		ProbeServerVersion:    m.ServerVersion,
		ProbeServerName:       m.ServerName,
		ProbeServerID:         m.ServerID,
		ProbeClusterName:      m.ClusterName,
		ProbeMaxPayload:       m.MaxPayload,
		ProbeJetstreamEnabled: m.JetstreamEnabled,
		ProbeConnectedUrl:     m.ConnectedURL,
		ProbeError:            m.LastError,
	}
}

// secretsOf collects the secrets that are set.
func secretsOf(c *entities.SavedConnection) map[string]string {
	auth := cmp.Or(c.Auth, &entities.AuthConfig{})
	tls := cmp.Or(c.TLS, &entities.TlsConfig{})

	secrets := map[string]string{
		secretPassword:    ptr.Unwrap(auth.Password),
		secretToken:       ptr.Unwrap(auth.Token),
		secretNkeySeed:    ptr.Unwrap(auth.NkeySeed),
		secretCredentials: ptr.Unwrap(auth.Credentials),
		secretJWT:         ptr.Unwrap(auth.JWT),
		secretClientKey:   ptr.Unwrap(tls.ClientKey),
	}
	maps.DeleteFunc(secrets, func(_, value string) bool { return value == "" })
	return secrets
}
