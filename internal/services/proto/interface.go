// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Decoder decodes payloads by subject with the mappings and schemas of the moment it was made.
type Decoder interface {
	// Decode decodes a payload published on subject through its mapping or a detected type; nil when neither applies.
	Decode(ctx context.Context, subject string, data []byte) *entities.DecodeResult
}

// Registry exposes read-only inspection of loaded proto message types,
// examples, stats, and schema conflicts.
type Registry interface {
	// ListTypes returns the messages, enums and services of one source, or of every enabled source when sourceID is empty.
	ListTypes(ctx context.Context, sourceID string) ([]entities.SchemaType, error)

	// SearchTypes finds the types of the enabled sources that hold query in a name or a comment.
	SearchTypes(ctx context.Context, query string) []entities.TypeMatch

	// DescribeType describes a type of a source, with every type it reaches when reachable is set;
	// ErrProtoTypeNotFound if absent.
	DescribeType(ctx context.Context, sourceID, fingerprint, fullName string, reachable bool) (*entities.TypeDescription, error)

	// GenerateExample builds an example JSON object for a message type;
	// ErrProtoMessageNotFound if absent.
	GenerateExample(ctx context.Context, sourceID, fingerprint, messageType string) (any, error)

	// MappingHealth returns resolvability state for the given mapping ids, in
	// input order.
	MappingHealth(ctx context.Context, ids []string) ([]entities.SubjectMappingHealth, error)

	// SchemaStatus counts the loaded message types and lists clashes between enabled sources.
	SchemaStatus(ctx context.Context) (*entities.SchemaStatus, error)
}

// Codec encodes, decodes, and validates protobuf payloads against pinned
// snapshots.
type Codec interface {
	// Decode decodes via the schema picked by req.SourceID and req.Fingerprint.
	Decode(ctx context.Context, req entities.CodecRequest) *entities.DecodeResult

	// DecodeWire reads a payload without a schema.
	DecodeWire(data []byte) *entities.WireDump

	// NewDecoder makes a decoder for payloads that come with a subject; detect finds the types of unmapped ones.
	NewDecoder(ctx context.Context, detect bool) Decoder

	// DecodeMessages decodes the messages of a page; detect finds the types of unmapped ones. done, if not nil, gets each
	// message as soon as it is decoded, several at once.
	DecodeMessages(ctx context.Context, messages []*entities.Message, detect bool, done func(*entities.Message))

	// DetectTypes ranks the message types of one source, or of every enabled source, by how well data decodes as each.
	DetectTypes(ctx context.Context, data []byte, sourceID string, limit int) ([]entities.TypeCandidate, error)

	// EncodeRaw converts JSON data to raw protobuf bytes using the resolved
	// snapshot.
	EncodeRaw(ctx context.Context, req entities.CodecRequest) ([]byte, error)

	// ValidateJSON encodes JSON and validates the message; a failure to encode it or to run its rules is in the result.
	ValidateJSON(ctx context.Context, req entities.CodecRequest) *entities.ValidationResult
}

// SourceManager is for the page of the proto sources: creating, changing, building and deleting them.
type SourceManager interface {
	// CreateSource creates a proto source; ErrProtoSourceNameAlreadyInUse if name
	// is taken.
	CreateSource(ctx context.Context, in *entities.ProtoSourceCreate) (*entities.ProtoSource, error)

	// CreateUploaded creates an upload source together with its schema. When that does not compile there is no source, and
	// the outcome says why.
	CreateUploaded(
		ctx context.Context, in *entities.ProtoSourceCreate, upload entities.SchemaUpload,
	) (*entities.ProtoSource, *entities.CompileOutcome, error)

	// Activity tells what goes on with a source right now.
	Activity(source *entities.ProtoSource) entities.ProtoSourceActivity

	// Versions changes with the sources and their schemas.
	Versions() entities.ProtoVersions

	// GetSource retrieves a source by Id; ErrProtoSourceNotFound if absent.
	GetSource(ctx context.Context, id string) (*entities.ProtoSource, error)

	// ListSources returns sources for a user with pagination.
	ListSources(ctx context.Context, in *entities.ProtoSourcesList) (*entities.List[entities.ProtoSources], error)

	// UpdateSource updates a proto source; ErrProtoSourceNotFound if absent.
	UpdateSource(ctx context.Context, in *entities.ProtoSourceUpdate) (*entities.ProtoSource, error)

	// DeleteSource deletes a proto source with its token, schemas and files; ErrProtoSourceNotFound if absent.
	DeleteSource(ctx context.Context, id string) error

	// ValidateRepository probes a Git repo or BSR module; outcome is always in the
	// result, error only on unexpected internal failure.
	ValidateRepository(ctx context.Context, in entities.RepositoryProbe) (*entities.RepositoryValidation, error)

	// ValidateLocalPath probes a filesystem root; same contract as
	// ValidateRepository.
	ValidateLocalPath(ctx context.Context, dirPath string) (*entities.LocalPathValidation, error)

	// ListRefs returns the tags and branches of a Git source, or the labels of a BSR source.
	ListRefs(ctx context.Context, sourceID string) ([]entities.ProtoRef, error)

	// SelectRef points a Git or BSR source at a ref; compile errors come back in the outcome.
	SelectRef(ctx context.Context, sourceID, ref string) (*entities.ProtoSource, *entities.CompileOutcome, error)

	// RefreshSource rebuilds the active schema: re-resolves the selected ref or recompiles the files.
	RefreshSource(ctx context.Context, sourceID string) (*entities.ProtoSource, *entities.CompileOutcome, error)

	// ListRevisions returns the stored schemas of a source, newest first.
	ListRevisions(ctx context.Context, sourceID string) ([]entities.SchemaRevision, error)

	// SetEnabled enables or disables a source.
	SetEnabled(ctx context.Context, sourceID string, enabled bool) (*entities.ProtoSource, error)

	// SetWatcher enables or disables file watcher for a local directory source.
	SetWatcher(ctx context.Context, sourceID string, enabled bool) (*entities.ProtoSource, error)

	// UploadSchema makes uploaded .proto files, or a compiled descriptor set, the active schema of an upload source;
	// compile errors come back in the outcome.
	UploadSchema(ctx context.Context, sourceID string, upload entities.SchemaUpload) (*entities.ProtoSource, *entities.CompileOutcome, error)
}

// SourceLister is for whoever only names the sources.
type SourceLister interface {
	// ListAllSources returns every source, oldest first.
	ListAllSources(ctx context.Context) (entities.ProtoSources, error)
}

// SourceTransfer is for the workspace: reading the sources with what their schemas are made of, and putting them back.
type SourceTransfer interface {
	SourceLister

	// ListRevisions returns the stored schemas of a source, newest first.
	ListRevisions(ctx context.Context, sourceID string) ([]entities.SchemaRevision, error)

	// ValidateCreateSource checks in as CreateSource would, without saving it; a taken name is not checked.
	ValidateCreateSource(in *entities.ProtoSourceCreate) error

	// ValidateLocalPath probes a filesystem root; same contract as
	// ValidateRepository.
	ValidateLocalPath(ctx context.Context, dirPath string) (*entities.LocalPathValidation, error)

	// UploadedSchema returns what was uploaded for the active schema of an upload source.
	UploadedSchema(ctx context.Context, sourceID string) (*entities.SchemaUpload, error)

	// UploadRevision is the revision the schema of upload gets.
	UploadRevision(upload entities.SchemaUpload) (string, error)

	// BuildUpload builds the schema of upload as UploadSchema would for source, without storing anything.
	BuildUpload(ctx context.Context, source *entities.ProtoSource, upload entities.SchemaUpload) (*entities.BuiltSchema, error)

	// PinnedVersions returns the stored schemas of a source that mappings are pinned to.
	PinnedVersions(ctx context.Context, sourceID string) ([]*entities.ProtoDescriptor, error)

	// CheckVersion completes a schema that comes from elsewhere and refuses one that is not what its fingerprint says.
	CheckVersion(version *entities.ProtoDescriptor) error

	// Import saves sources with their schemas and deletes others, in the transaction on ctx. finish makes the changes take
	// effect, fetches the versions of Git and BSR sources and returns what did not work out; call it after the commit.
	Import(ctx context.Context, save []entities.ProtoSourceImport, remove []string) (finish func(ctx context.Context) []entities.WorkspaceNote, err error)
}

// ReloadNotifier tells of schemas that were built anew.
type ReloadNotifier interface {
	// SetOnReloadCallback registers cb to run after every rebuild. It runs inside the rebuild: keep it cheap.
	SetOnReloadCallback(cb func())
}

// Builder builds schemas in the background while the program runs.
type Builder interface {
	// Start watches the local sources, builds the schemas that are missing and refreshes tracked branches.
	Start(ctx context.Context)

	// Stop calls off the builds that run and waits a moment for them.
	Stop(ctx context.Context)
}
