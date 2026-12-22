-- name: PutSchema :exec
INSERT INTO proto_schemas (
    source_id, revision, fingerprint, message_types, target_files, compile_settings, files_digest, compiled_at,
    descriptor_set
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (source_id, revision) DO UPDATE SET
    fingerprint = excluded.fingerprint,
    message_types = excluded.message_types,
    target_files = excluded.target_files,
    compile_settings = excluded.compile_settings,
    files_digest = excluded.files_digest,
    compiled_at = excluded.compiled_at,
    descriptor_set = excluded.descriptor_set;

-- name: GetSchema :one
SELECT * FROM proto_schemas WHERE source_id = ? AND revision = ?;

-- name: GetSchemaByFingerprint :one
SELECT * FROM proto_schemas WHERE source_id = ? AND fingerprint = ? ORDER BY compiled_at DESC LIMIT 1;

-- The row id settles schemas compiled in the same millisecond.
-- name: ListRevisions :many
SELECT revision, fingerprint, compiled_at, CAST(json_array_length(message_types) AS INTEGER) AS message_count
FROM proto_schemas
WHERE source_id = ?
ORDER BY compiled_at DESC, rowid DESC;

-- name: DeleteSchema :exec
DELETE FROM proto_schemas WHERE source_id = ? AND revision = ?;
