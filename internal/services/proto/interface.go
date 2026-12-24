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
	Decode(ctx context.Context, req entities.CodecRequest) (*entities.DecodeResult, error)

	// DecodeWire reads a payload without a schema.
	DecodeWire(data []byte) *entities.WireDump

	// NewDecoder makes a decoder for payloads that come with a subject; detect finds the types of unmapped ones.
	NewDecoder(ctx context.Context, detect bool) Decoder

	// DecodeMessages decodes the messages of a page; detect finds the types of unmapped ones.
	DecodeMessages(ctx context.Context, messages []*entities.Message, detect bool)

	// DetectTypes ranks the message types of one source, or of every enabled source, by how well data decodes as each.
	DetectTypes(ctx context.Context, data []byte, sourceID string, limit int) ([]entities.TypeCandidate, error)

	// Encode converts JSON data to protobuf binary format using the resolved
	// snapshot.
	Encode(ctx context.Context, req entities.CodecRequest) (*entities.EncodeResult, error)

	// EncodeRaw converts JSON data to raw protobuf bytes using the resolved
	// snapshot.
	EncodeRaw(ctx context.Context, req entities.CodecRequest) ([]byte, error)

	// Validate validates base64-encoded protobuf data against buf.validate rules
	// within a snapshot.
	Validate(ctx context.Context, dataBase64 string, req entities.CodecRequest) (*entities.ValidationResult, error)

	// EncodeWithValidation encodes JSON to protobuf and validates the result.
	EncodeWithValidation(
		ctx context.Context,
		req entities.CodecRequest,
	) (*entities.EncodeResult, []*entities.ValidationViolation, error)

	// ValidateJSON is the one-shot encode+validate pipeline;
	// encode/snapshot/message-type errors surface in the result, not the error.
	ValidateJSON(ctx context.Context, req entities.CodecRequest) (*entities.ValidationResult, error)
}

// SourceManager handles proto-source CRUD, validation, fetching, and
// compilation.
type SourceManager interface {
	// CreateSource creates a proto source; ErrProtoSourceNameAlreadyInUse if name
	// is taken.
	CreateSource(ctx context.Context, in *entities.ProtoSourceCreate) (*entities.ProtoSource, error)

	// CreateSources creates every source of in, or none when one of them is refused.
	CreateSources(ctx context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error)

	// ReplaceSources makes in the only sources, all at once; the previous ones go with their tokens, schemas and files.
	ReplaceSources(ctx context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error)

	// ValidateCreateSource checks in as CreateSource would, without saving it; a taken name is not checked.
	ValidateCreateSource(in *entities.ProtoSourceCreate) error

	// GetSource retrieves a source by Id; ErrProtoSourceNotFound if absent.
	GetSource(ctx context.Context, id string) (*entities.ProtoSource, error)

	// ListSources returns sources for a user with pagination.
	ListSources(ctx context.Context, in *entities.ProtoSourcesList) (*entities.List[entities.ProtoSources], error)

	// ListAllSources returns every source, oldest first.
	ListAllSources(ctx context.Context) (entities.ProtoSources, error)

	// UpdateSource updates a proto source; ErrProtoSourceNotFound if absent.
	UpdateSource(ctx context.Context, in *entities.ProtoSourceUpdate) (*entities.ProtoSource, error)

	// DeleteSource deletes a proto source with its token, schemas and files; ErrProtoSourceNotFound if absent.
	DeleteSource(ctx context.Context, id string) error

	// ValidateRepository probes a Git repo; outcome is always in the result, error
	// only on unexpected internal failure.
	ValidateRepository(
		ctx context.Context,
		sourceType entities.SourceType,
		repository string,
		token *string,
	) (*entities.RepositoryValidation, error)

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

	// ValidateUpload builds the schema of upload as UploadSchema would for the source of in, whose import roots and
	// excluded paths it takes, without storing anything; an error tells why the upload cannot be used.
	ValidateUpload(ctx context.Context, in *entities.ProtoSourceCreate, upload entities.SchemaUpload) error

	// UploadedSchema returns what was uploaded for the active schema of an upload source.
	UploadedSchema(ctx context.Context, sourceID string) (*entities.SchemaUpload, error)
}
