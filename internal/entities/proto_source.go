// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"cmp"
	"net/url"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"
)

// SourceType determines how proto files are obtained.
type SourceType string

const (
	SourceTypeGit    SourceType = "git"
	SourceTypeLocal  SourceType = "local"
	SourceTypeUpload SourceType = "upload"
	SourceTypeBSR    SourceType = "bsr"
)

// ProtoCompileResult snapshots the most recent compile attempt; server-side
// telemetry, never written by clients.
type ProtoCompileResult struct {
	At           int64
	Ok           bool
	Error        *string
	MessageCount int32
	FileCount    int32
	// Diagnostics is the bounded snapshot (first maxStoredDiagnostics entries) for
	// the UI.
	Diagnostics []CompileDiagnostic
	// Roots are the resolved import roots ("" implicit, never listed).
	Roots []string
	// RootsOrigin is the resolution tier that produced Roots: "manual" | "buf" |
	// "inferred".
	RootsOrigin string
}

// ProtoSource is a registered source of protobuf definitions.
type ProtoSource struct {
	BaseEntity

	// Name is the human-readable name (e.g., "Core Proto").
	Name string

	// SourceType determines how proto files are obtained.
	SourceType SourceType

	// Enabled controls whether this source participates in descriptor compilation.
	Enabled bool

	// Repository is the Git repository URL, or the BSR module such as buf.build/acme/payments.
	Repository string

	// Token authenticates against the Git host or the BSR.
	Token *string

	// LocalPath is the directory path on server disk (Local type only).
	LocalPath *string

	// WatcherEnabled controls whether fsnotify watches the directory (Local type
	// only).
	WatcherEnabled bool

	// ImportRoots, when non-empty, DISABLES auto root detection: these become the
	// only roots (else buf/suffix inference).
	ImportRoots []string

	// ExcludePrefixes are slash-relative path prefixes excluded from compilation
	// (e.g. "gen", "pb"); no implicit defaults.
	ExcludePrefixes []string

	// LastCompile is the most recent compile pass result; server-side telemetry,
	// never accepted from clients.
	LastCompile *ProtoCompileResult

	// SelectedRef is the ref a Git or BSR source tracks.
	SelectedRef *ProtoRef

	// ActiveSchema is the schema the source decodes with.
	ActiveSchema *SchemaRevision

	// SecretsMissing means the token the source was saved with is not in the vault; set by the storage. Clear it to save
	// the source as one that has no token.
	SecretsMissing bool
}

// DropToken makes the source one without a token, whether the vault still has the old one or not.
func (s *ProtoSource) DropToken() {
	s.Token, s.SecretsMissing = nil, false
}

// ProtoSourceNew creates a new ProtoSource with generated Id and timestamps.
func ProtoSourceNew(init ...func(*ProtoSource)) *ProtoSource {
	s := &ProtoSource{
		BaseEntity: *New(),
		SourceType: SourceTypeGit,
		Enabled:    true,
	}

	if len(init) > 0 && init[0] != nil {
		init[0](s)
	}

	return s
}

// ApplyUpdate applies the update request to the source.
func (s *ProtoSource) ApplyUpdate(req *ProtoSourceUpdate) {
	if s == nil || req == nil {
		return
	}

	convert.Convert(req, s, convert.WithValueMode(convert.IgnoreNilValues))
	s.Touch()
}

// AuthenticatedURL returns the repository URL with the token of a Git source as
// the password, for the user the URL names or "oauth2".
func (s *ProtoSource) AuthenticatedURL() string {
	if s.SourceType != SourceTypeGit && s.SourceType != "" {
		return s.Repository
	}
	if s.Token == nil || *s.Token == "" {
		return s.Repository
	}

	u, err := url.Parse(s.Repository)
	if err != nil {
		return s.Repository
	}

	u.User = url.UserPassword(cmp.Or(u.User.Username(), "oauth2"), *s.Token)
	return u.String()
}

// SharesServer reports whether repository is on the server of the source's own one, which its token belongs to.
func (s *ProtoSource) SharesServer(repository string) bool {
	server := repositoryServer(s.SourceType, s.Repository)
	return repository == s.Repository || server != "" && server == repositoryServer(s.SourceType, repository)
}

// Replaced returns s with all the settings of in. The version stays, and so does the token as long as it goes to the
// server it went to before; dropped tells that it does not.
func (s *ProtoSource) Replaced(in *ProtoSourceCreate) (next *ProtoSource, dropped bool) {
	next = new(*s)
	sameType := in.SourceType == s.SourceType
	next.DropToken()
	if next.Token = in.Token; next.Token == nil && sameType && s.SharesServer(in.Repository) {
		next.Token, next.SecretsMissing = s.Token, s.SecretsMissing
	}
	if !sameType {
		next.SelectedRef, next.ActiveSchema, next.LastCompile = nil, nil, nil
	}
	next.SourceType, next.Repository, next.LocalPath = in.SourceType, in.Repository, in.LocalPath
	next.WatcherEnabled, next.Enabled = in.WatcherEnabled != nil && *in.WatcherEnabled, !in.Disabled
	next.ImportRoots, next.ExcludePrefixes = in.ImportRoots, in.ExcludePrefixes
	return next, (s.Token != nil || s.SecretsMissing) && next.Token == nil && !next.SecretsMissing
}

// defaultPorts are the ports a repository URL can leave out.
var defaultPorts = map[string]string{"http": "80", "https": "443", "ssh": "22"}

// repositoryServer is the scheme, host and port a repository is read from, empty when it cannot be read.
func repositoryServer(sourceType SourceType, repository string) string {
	if !strings.Contains(repository, "://") {
		if sourceType == SourceTypeBSR {
			repository = "https://" + repository
		} else if host, path, ok := strings.Cut(repository, ":"); ok { // git@host:path
			repository = "ssh://" + host + "/" + path
		}
	}
	u, err := url.Parse(repository)
	if err != nil || u.Hostname() == "" {
		return ""
	}
	return u.Scheme + "://" + strings.ToLower(u.Hostname()) + ":" + cmp.Or(u.Port(), defaultPorts[u.Scheme])
}

// FullRef names the selected version, empty for none. A git branch or tag goes by its full name, which tells it from the
// other kind when the two share a short one.
func (s *ProtoSource) FullRef() string {
	ref := s.SelectedRef
	switch {
	case ref == nil:
		return ""
	case s.SourceType == SourceTypeGit && ref.Kind == RefKindBranch:
		return "refs/heads/" + ref.Name
	case s.SourceType == SourceTypeGit && ref.Kind == RefKindTag:
		return "refs/tags/" + ref.Name
	default:
		return ref.Name
	}
}

// ProtoSourceActivity is what goes on with a source right now; nothing of it is stored.
type ProtoSourceActivity struct {
	// Building means a schema of the source is being fetched or compiled.
	Building bool
	// WatchProblem says why changes in the watched directory go unnoticed, empty while they do not.
	WatchProblem string
}

// ProtoVersions tells one state of the sources from another.
type ProtoVersions struct {
	// Sources changes when a source does, and when a build of one starts or ends.
	Sources string
	// Schemas changes when payloads start to decode with other schemas.
	Schemas string
}

// ProtoSources is a slice of ProtoSource pointers.
type ProtoSources []*ProtoSource

// IDs returns a slice of source IDs.
func (s ProtoSources) IDs() []string {
	return slices.To(s, func(source *ProtoSource) string { return source.Id })
}

// ProtoSourcesList is the listing criteria for sources.
type ProtoSourcesList struct {
	ListBase
}

// ProtoSourceCreate is the create DTO for a proto source.
type ProtoSourceCreate struct {
	Name       string     `normalize:"trim"`
	SourceType SourceType `normalize:"trim,lowercase"`

	// Git type fields
	Repository string  `normalize:"trim"`
	Token      *string `normalize:"nil_on_empty"`
	// Username is the user of an http(s) Repository when its password is not known. A user in the URL alone is a token.
	Username string `normalize:"trim"`

	// Disabled creates the source without letting it decode.
	Disabled bool

	// Local type fields
	LocalPath      *string `normalize:"trim,nil_on_empty"`
	WatcherEnabled *bool

	// Compilation tweaks (optional; sensible defaults applied when nil/empty)
	ImportRoots     []string
	ExcludePrefixes []string
}

// ProtoSourceUpdate is the update DTO for a proto source.
type ProtoSourceUpdate struct {
	Id string `normalize:"trim"`

	Name            *string `normalize:"trim"`
	Repository      *string `normalize:"trim"`
	Token           *string
	LocalPath       *string `normalize:"trim,nil_on_empty"`
	Enabled         *bool
	ImportRoots     []string
	ExcludePrefixes []string
}
