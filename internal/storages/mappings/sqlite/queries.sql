-- name: PutMapping :exec
INSERT INTO mappings (
    id, pattern, source_id, message_type, pinned_fingerprint, framing_kind, framing_schema_id, framing_prefix,
    framing_suffix, created_at, updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
    pattern = excluded.pattern,
    source_id = excluded.source_id,
    message_type = excluded.message_type,
    pinned_fingerprint = excluded.pinned_fingerprint,
    framing_kind = excluded.framing_kind,
    framing_schema_id = excluded.framing_schema_id,
    framing_prefix = excluded.framing_prefix,
    framing_suffix = excluded.framing_suffix,
    updated_at = excluded.updated_at;

-- name: GetMapping :one
SELECT * FROM mappings WHERE id = ?;

-- name: ListMappings :many
SELECT * FROM mappings ORDER BY created_at, id;

-- name: PageMappings :many
SELECT * FROM mappings
WHERE (created_at, id) < (CAST(@after_key AS INTEGER), CAST(@after_id AS TEXT))
ORDER BY created_at DESC, id DESC
LIMIT @page_size;

-- name: CountMappings :one
SELECT count(*) FROM mappings;

-- name: DeleteMapping :execrows
DELETE FROM mappings WHERE id = ?;

-- name: DeleteMappings :execrows
DELETE FROM mappings;
