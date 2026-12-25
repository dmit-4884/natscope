// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"cmp"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/errs"
)

// AuthMethod is the auth method; values match proto enum
// natscope.types.nats.AuthMethod.
type AuthMethod int32

const (
	AuthMethodNone        AuthMethod = 0
	AuthMethodUserPass    AuthMethod = 1
	AuthMethodToken       AuthMethod = 2
	AuthMethodNKey        AuthMethod = 3
	AuthMethodCredentials AuthMethod = 4
)

// AuthConfig holds authentication configuration for a NATS connection.
type AuthConfig struct {
	Method      AuthMethod
	Username    *string
	Password    *string
	Token       *string
	NkeySeed    *string
	Credentials *string
	JWT         *string
}

// LogValue masks credentials in slog: only method + "has X" presence flags,
// never raw secrets.
func (a *AuthConfig) LogValue() slog.Value {
	if a == nil {
		return slog.GroupValue(slog.Bool("nil", true))
	}
	hasStr := func(p *string) bool { return p != nil && *p != "" }
	return slog.GroupValue(
		slog.Int("method", int(a.Method)),
		slog.Bool("has_username", hasStr(a.Username)),
		slog.Bool("has_password", hasStr(a.Password)),
		slog.Bool("has_token", hasStr(a.Token)),
		slog.Bool("has_nkey_seed", hasStr(a.NkeySeed)),
		slog.Bool("has_credentials", hasStr(a.Credentials)),
		slog.Bool("has_jwt", hasStr(a.JWT)),
	)
}

// IsEmpty reports no auth intent (nil, or Method=None with no material); folds
// "user cleared auth" to nil at the storage edge.
func (a *AuthConfig) IsEmpty() bool {
	if a == nil {
		return true
	}
	if a.Method != AuthMethodNone {
		return false
	}
	emptyOrNil := func(p *string) bool { return p == nil || *p == "" }
	return emptyOrNil(a.Username) &&
		emptyOrNil(a.Password) &&
		emptyOrNil(a.Token) &&
		emptyOrNil(a.NkeySeed) &&
		emptyOrNil(a.Credentials) &&
		emptyOrNil(a.JWT)
}

// keepSecrets fills the secrets a does not set with those of stored. Another method has no use for them, and neither has
// a .creds file for the JWT and seed it replaces, or the other way round.
func (a *AuthConfig) keepSecrets(stored *AuthConfig) {
	if a == nil || stored == nil || a.Method != stored.Method {
		return
	}
	a.Password = cmp.Or(a.Password, stored.Password)
	a.Token = cmp.Or(a.Token, stored.Token)
	file, pair := a.Credentials != nil, a.JWT != nil || a.NkeySeed != nil
	if !pair {
		a.Credentials = cmp.Or(a.Credentials, stored.Credentials)
	}
	if !file {
		a.NkeySeed = cmp.Or(a.NkeySeed, stored.NkeySeed)
		a.JWT = cmp.Or(a.JWT, stored.JWT)
	}
}

// TlsConfig holds TLS configuration for a NATS connection.
type TlsConfig struct {
	CaCert     *string
	ClientCert *string
	ClientKey  *string
	SkipVerify bool
	TlsFirst   bool
}

// LogValue masks TLS material in slog: only presence flags and non-secret
// booleans, never cert/key bytes.
func (t *TlsConfig) LogValue() slog.Value {
	if t == nil {
		return slog.GroupValue(slog.Bool("nil", true))
	}
	hasStr := func(p *string) bool { return p != nil && *p != "" }
	return slog.GroupValue(
		slog.Bool("has_ca_cert", hasStr(t.CaCert)),
		slog.Bool("has_client_cert", hasStr(t.ClientCert)),
		slog.Bool("has_client_key", hasStr(t.ClientKey)),
		slog.Bool("skip_verify", t.SkipVerify),
		slog.Bool("tls_first", t.TlsFirst),
	)
}

// IsEmpty reports no user-provided TLS content; folds "user removed TLS" to nil
// at the storage edge.
func (t *TlsConfig) IsEmpty() bool {
	if t == nil {
		return true
	}
	emptyOrNil := func(p *string) bool { return p == nil || *p == "" }
	return emptyOrNil(t.CaCert) &&
		emptyOrNil(t.ClientCert) &&
		emptyOrNil(t.ClientKey) &&
		!t.SkipVerify &&
		!t.TlsFirst
}

// keepSecrets fills a client key t does not set with that of stored, as long as there is a certificate to use it with.
func (t *TlsConfig) keepSecrets(stored *TlsConfig) {
	if t == nil || stored == nil || t.ClientCert == nil {
		return
	}
	t.ClientKey = cmp.Or(t.ClientKey, stored.ClientKey)
}

// ConnectionConfig holds connection behavior settings.
type ConnectionConfig struct {
	ConnectTimeout          *time.Duration
	ConnectionName          *string
	InboxPrefix             *string
	NoEcho                  bool
	NoRandomize             bool
	IgnoreDiscoveredServers bool
	JetstreamDomain         *string `normalize:"trim"`
	JetstreamAPIPrefix      *string `normalize:"trim"`
}

// IsEmpty reports no user-provided settings; folds "user cleared connection
// settings" to nil at the storage edge.
func (c *ConnectionConfig) IsEmpty() bool {
	if c == nil {
		return true
	}
	emptyOrNil := func(p *string) bool { return p == nil || *p == "" }
	return c.ConnectTimeout == nil &&
		emptyOrNil(c.ConnectionName) &&
		emptyOrNil(c.InboxPrefix) &&
		!c.NoEcho &&
		!c.NoRandomize &&
		!c.IgnoreDiscoveredServers &&
		emptyOrNil(c.JetstreamDomain) &&
		emptyOrNil(c.JetstreamAPIPrefix)
}

// ReconnectConfig holds reconnection behavior settings.
type ReconnectConfig struct {
	MaxReconnects        *int32
	ReconnectWait        *time.Duration
	ReconnectBufSize     *int32
	RetryOnFailedConnect bool
}

// IsEmpty reports whether the reconnect config carries no user overrides.
func (r *ReconnectConfig) IsEmpty() bool {
	if r == nil {
		return true
	}
	return r.MaxReconnects == nil &&
		r.ReconnectWait == nil &&
		r.ReconnectBufSize == nil &&
		!r.RetryOnFailedConnect
}

// PingConfig holds ping/pong health check settings.
type PingConfig struct {
	PingInterval        *time.Duration
	MaxPingsOutstanding *int32
}

// IsEmpty reports whether the ping config carries no user overrides.
func (p *PingConfig) IsEmpty() bool {
	if p == nil {
		return true
	}
	return p.PingInterval == nil && p.MaxPingsOutstanding == nil
}

// LabelColor is a connection label color; values match proto enum
// natscope.types.nats.LabelColor.
type LabelColor int32

const (
	LabelColorUnspecified LabelColor = 0
	LabelColorGray        LabelColor = 1
	LabelColorBlue        LabelColor = 2
	LabelColorGreen       LabelColor = 3
	LabelColorAmber       LabelColor = 4
	LabelColorRed         LabelColor = 5
)

// ConnectionLabel is a short colored tag that names the connection's environment.
type ConnectionLabel struct {
	Text  string `normalize:"trim"`
	Color LabelColor
}

// IsEmpty reports a label without text, which clears it on update.
func (l *ConnectionLabel) IsEmpty() bool {
	return l == nil || l.Text == ""
}

// ConnectionMeta is the most recent server-probe snapshot; written by the
// connections service on Test, never accepted from clients.
type ConnectionMeta struct {
	LastTestedAt     time.Time
	LastSuccess      bool
	LastRTTMs        *int64
	ServerVersion    *string
	ServerName       *string
	ServerID         *string
	ClusterName      *string
	MaxPayload       *int64
	JetstreamEnabled *bool
	ConnectedURL     *string
	LastError        *string
}

// NewConnectionMetaFromTestResult builds a snapshot: success populates
// server-info fields, failure records only LastError.
func NewConnectionMetaFromTestResult(result *TestConnectionResult) *ConnectionMeta {
	meta := &ConnectionMeta{
		LastTestedAt: time.Now().UTC(),
		LastSuccess:  result.Success,
	}
	if result.Success {
		meta.LastRTTMs = ptr.WrapNonZero(result.RTTMs)
		meta.ServerVersion = ptr.WrapNonZero(result.ServerVersion)
		meta.ServerName = ptr.WrapNonZero(result.ServerName)
		meta.ServerID = ptr.WrapNonZero(result.ServerID)
		meta.ClusterName = ptr.WrapNonZero(result.ClusterName)
		meta.MaxPayload = ptr.WrapNonZero(result.MaxPayload)
		meta.JetstreamEnabled = new(result.JetstreamEnabled)
		meta.ConnectedURL = ptr.WrapNonZero(result.ConnectedURL)
	} else {
		meta.LastError = ptr.WrapNonZero(result.Error)
	}
	return meta
}

// SavedConnection is a persisted NATS connection with auth, TLS, and behavior settings.
type SavedConnection struct {
	BaseEntity

	// Name is the human-readable name for this connection.
	Name string

	// Description is an optional user note about this connection.
	Description *string

	// URLs is the list of NATS server URLs.
	URLs []string

	// Auth holds authentication configuration.
	Auth *AuthConfig

	// TLS holds TLS configuration.
	TLS *TlsConfig

	// Connection holds connection behavior settings.
	Connection *ConnectionConfig

	// Reconnect holds reconnection behavior settings.
	Reconnect *ReconnectConfig

	// Ping holds ping/pong health check settings.
	Ping *PingConfig

	// ReadOnly makes natscope refuse every write through this connection.
	ReadOnly bool

	// Label tags the connection in the header, e.g. a red PROD.
	Label *ConnectionLabel

	// Meta is the most recent server-probe snapshot; set by the connections
	// service, never by clients.
	Meta *ConnectionMeta

	// SecretsMissing means the secrets the connection was saved with are not in the vault; set by the storage. Clear it to
	// save the connection as one that never had them.
	SecretsMissing bool
}

// TakesSecrets reports whether the settings call for a secret: an auth method, or a client certificate with its key.
func (c *SavedConnection) TakesSecrets() bool {
	return (c.Auth != nil && c.Auth.Method != AuthMethodNone) || (c.TLS != nil && ptr.Unwrap(c.TLS.ClientCert) != "")
}

// SavedConnectionNew creates a new SavedConnection with generated Id and
// timestamps.
func SavedConnectionNew(init ...func(*SavedConnection)) *SavedConnection {
	c := &SavedConnection{
		BaseEntity: *New(),
	}

	if len(init) > 0 && init[0] != nil {
		init[0](c)
	}

	return c
}

// secrets lists every secret a login can have, nil for one it does not.
func (a *AuthConfig) secrets() []*string {
	a = cmp.Or(a, &AuthConfig{})
	return []*string{a.Password, a.Token, a.NkeySeed, a.Credentials, a.JWT}
}

func (a *AuthConfig) hasSecrets() bool {
	return slices.ContainsFunc(a.secrets(), func(s *string) bool { return s != nil })
}

// secrets lists every secret the connection can have, nil for one it does not.
func (c *SavedConnection) secrets() []*string {
	return append(c.Auth.secrets(), cmp.Or(c.TLS, &TlsConfig{}).ClientKey)
}

// HasSecrets reports whether the connection has any secret.
func (c *SavedConnection) HasSecrets() bool {
	return slices.ContainsFunc(c.secrets(), func(s *string) bool { return s != nil })
}

// Replaced returns c with all the settings of in, which knows of no secret c has. The secrets, lost ones too, stay as long
// as they go to the same user on servers they went to before; dropped tells that some do not.
func (c *SavedConnection) Replaced(in *SavedConnectionCreate) (next *SavedConnection, dropped bool) {
	next = convert.Convert(in, &SavedConnection{BaseEntity: c.BaseEntity, Meta: c.Meta})
	trusted := c.trusts(next.URLs)
	sameUser := next.Auth == nil || c.Auth == nil || ptr.Unwrap(next.Auth.Username) == ptr.Unwrap(c.Auth.Username)
	if trusted && sameUser {
		next.Auth.keepSecrets(c.Auth)
	}
	if trusted && next.TLS != nil && c.TLS != nil && next.TLS.ClientCert == nil {
		next.TLS.ClientCert, next.TLS.ClientKey = c.TLS.ClientCert, c.TLS.ClientKey
	}
	next.DropEmptyGroups()
	next.SecretsMissing = c.SecretsMissing && trusted && sameUser && next.TakesSecrets()
	dropped = c.SecretsMissing && !next.SecretsMissing
	now := next.secrets()
	for i, secret := range c.secrets() {
		dropped = dropped || secret != nil && now[i] == nil
	}
	return next, dropped
}

// Tried returns c as in changes it for a test. A group of settings in leaves out is that of c, and so is every secret in
// does not set; errs.ErrConnectionSecretsForSavedServers when one of those would go to another server.
func (c *SavedConnection) Tried(in *TestConnectionRequest) (*SavedConnection, error) {
	tried := new(*c)
	if len(in.URLs) > 0 {
		tried.URLs = in.URLs
	}
	if in.Auth != nil {
		tried.Auth = new(*in.Auth)
		tried.Auth.keepSecrets(c.Auth)
	}
	if in.TLS != nil {
		tried.TLS = new(*in.TLS)
		tried.TLS.keepSecrets(c.TLS)
	}
	if in.Connection != nil {
		tried.Connection = in.Connection
	}
	tried.DropEmptyGroups()
	if err := c.checkSecretsStay(tried, &SavedConnection{Auth: in.Auth, TLS: in.TLS}); err != nil {
		return nil, err
	}
	return tried, nil
}

// checkSecretsStay returns errs.ErrConnectionSecretsForSavedServers when next, an edit of c, takes a secret of c to a
// server it was not entered for. A secret that typed holds came with the edit. Lost secrets count too: their vault may
// come back.
func (c *SavedConnection) checkSecretsStay(next, typed *SavedConnection) error {
	if c.trusts(next.URLs) {
		return nil
	}
	given := typed.secrets()
	for i, secret := range next.secrets() {
		if secret != nil && given[i] == nil {
			return errs.ErrConnectionSecretsForSavedServers
		}
	}
	if c.SecretsMissing && c.waitsForSecrets(next, typed) {
		return errs.ErrConnectionSecretsForSavedServers
	}
	return nil
}

// waitsForSecrets reports whether next, an edit of c, still calls for a secret c has lost and typed does not hold.
func (c *SavedConnection) waitsForSecrets(next, typed *SavedConnection) bool {
	sameLogin := c.Auth != nil && next.Auth != nil && next.Auth.Method == c.Auth.Method && c.Auth.Method != AuthMethodNone
	if sameLogin && !typed.Auth.hasSecrets() {
		return true
	}
	hasCert := func(t *TlsConfig) bool { return t != nil && ptr.Unwrap(t.ClientCert) != "" }
	return hasCert(c.TLS) && hasCert(next.TLS) && (typed.TLS == nil || typed.TLS.ClientKey == nil)
}

// trusts reports whether the secrets of c went to every server of urls before.
func (c *SavedConnection) trusts(urls []string) bool {
	return !slices.ContainsFunc(urls, func(u string) bool {
		return !slices.ContainsFunc(c.URLs, func(known string) bool { return leadsTo(u, known) })
	})
}

// SameLink reports whether c and other open the same connection to NATS: the servers, the credentials, every setting of the
// client and the read-only mode.
func (c *SavedConnection) SameLink(other *SavedConnection) bool {
	return slices.Equal(c.URLs, other.URLs) &&
		c.ReadOnly == other.ReadOnly &&
		reflect.DeepEqual(c.Auth, other.Auth) &&
		reflect.DeepEqual(c.TLS, other.TLS) &&
		reflect.DeepEqual(c.Connection, other.Connection) &&
		reflect.DeepEqual(c.Reconnect, other.Reconnect) &&
		reflect.DeepEqual(c.Ping, other.Ping)
}

// ApplyUpdate merges the update: a group of settings it brings replaces the stored one. A secret left out of the group
// stays, since clients never receive the stored ones and cannot send them back. errs.ErrConnectionSecretsForSavedServers,
// and c as it was, when a stored secret would go to another server.
func (c *SavedConnection) ApplyUpdate(req *SavedConnectionUpdate) error {
	if c == nil || req == nil {
		return nil
	}

	next := new(*c)
	convert.Convert(req, next, convert.WithValueMode(convert.IgnoreNilValues))
	if req.Auth != nil {
		next.Auth = new(*req.Auth)
		next.Auth.keepSecrets(c.Auth)
	}
	if req.TLS != nil {
		next.TLS = new(*req.TLS)
		next.TLS.keepSecrets(c.TLS)
	}
	next.DropEmptyGroups()
	if err := c.checkSecretsStay(next, &SavedConnection{Auth: req.Auth, TLS: req.TLS}); err != nil {
		return err
	}
	next.SecretsMissing = c.SecretsMissing && c.trusts(next.URLs)
	next.Touch()
	*c = *next
	return nil
}

// DropEmptyGroups sets the groups without content to nil, so "nothing configured" has one form.
func (c *SavedConnection) DropEmptyGroups() {
	if c.Auth.IsEmpty() {
		c.Auth = nil
	}
	if c.TLS.IsEmpty() {
		c.TLS = nil
	}
	if c.Connection.IsEmpty() {
		c.Connection = nil
	}
	if c.Reconnect.IsEmpty() {
		c.Reconnect = nil
	}
	if c.Ping.IsEmpty() {
		c.Ping = nil
	}
	if c.Label.IsEmpty() {
		c.Label = nil
	}
}

// PrimaryURL returns the first URL or empty string.
func (c *SavedConnection) PrimaryURL() string {
	if len(c.URLs) > 0 {
		return c.URLs[0]
	}
	return ""
}

// URLsString returns comma-separated URLs for nats.Connect.
func (c *SavedConnection) URLsString() string {
	return strings.Join(c.URLs, ",")
}

// SavedConnections is a slice of SavedConnection pointers.
type SavedConnections []*SavedConnection

// SavedConnectionsList is the listing filter for saved connections.
type SavedConnectionsList struct {
	ListBase
}

// SavedConnectionCreate is the create DTO for a saved connection.
type SavedConnectionCreate struct {
	Name        string  `normalize:"trim"`
	Description *string `normalize:"trim,nil_on_empty"`
	URLs        []string
	Auth        *AuthConfig
	TLS         *TlsConfig
	Connection  *ConnectionConfig
	Reconnect   *ReconnectConfig
	Ping        *PingConfig
	ReadOnly    bool
	Label       *ConnectionLabel
}

// SavedConnectionUpdate is the update DTO for a saved connection.
// A nil Description leaves it unchanged; a non-nil empty one clears it.
type SavedConnectionUpdate struct {
	Id          string  `normalize:"trim"`
	Name        *string `normalize:"trim"`
	Description *string `normalize:"trim"`
	URLs        []string
	Auth        *AuthConfig
	TLS         *TlsConfig
	Connection  *ConnectionConfig
	Reconnect   *ReconnectConfig
	Ping        *PingConfig
	ReadOnly    *bool
	Label       *ConnectionLabel
}

// TestConnectionRequest tests a connection without saving it. ConnectionID names a saved one that fills in what the
// request leaves out, see SavedConnection.Tried.
type TestConnectionRequest struct {
	URLs           []string
	Auth           *AuthConfig
	TLS            *TlsConfig
	Connection     *ConnectionConfig
	ConnectTimeout *time.Duration
	ConnectionID   string
}

// TestConnectionResult is the outcome of a connection probe.
type TestConnectionResult struct {
	Success           bool
	Error             string
	RTTMs             int64
	ServerVersion     string
	ServerName        string
	ServerID          string
	ClusterName       string
	MaxPayload        int64
	JetstreamEnabled  bool
	ConnectedURL      string
	DiscoveredServers []string
	Checks            []ConnectionCheck

	// Servers holds the outcome for every tested URL, in the order of the request.
	Servers []ServerTestResult
}

// ServerTestResult is what one server URL of a connection answered to the test.
type ServerTestResult struct {
	URL         string
	Success     bool
	Error       string
	ServerID    string
	ServerName  string
	ClusterName string
}

// ConnectionCheckStep is a step of the connection diagnosis; values match proto enum
// natscope.nats.connections.v1.ConnectionCheckStep.
type ConnectionCheckStep int32

const (
	CheckStepUnspecified ConnectionCheckStep = 0
	CheckStepDNS         ConnectionCheckStep = 1
	CheckStepTCP         ConnectionCheckStep = 2
	CheckStepProtocol    ConnectionCheckStep = 3
	CheckStepTLS         ConnectionCheckStep = 4
	CheckStepAuth        ConnectionCheckStep = 5
	CheckStepJetStream   ConnectionCheckStep = 6
)

// ConnectionCheckStatus is the outcome of a diagnosis step; values match proto enum
// natscope.nats.connections.v1.ConnectionCheckStatus.
type ConnectionCheckStatus int32

const (
	CheckStatusUnspecified ConnectionCheckStatus = 0
	CheckStatusOK          ConnectionCheckStatus = 1
	CheckStatusWarning     ConnectionCheckStatus = 2
	CheckStatusFailed      ConnectionCheckStatus = 3
	CheckStatusSkipped     ConnectionCheckStatus = 4
)

// ConnectionCheck is one step of a connection test: what happened and, when it went wrong, what to do.
type ConnectionCheck struct {
	Step       ConnectionCheckStep
	Status     ConnectionCheckStatus
	Detail     string
	Hint       string
	DurationMs int64
}
