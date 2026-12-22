-- name: PutSource :exec
INSERT INTO proto_sources (
    id, secrets_key, name, source_type, enabled, repository, local_path, watcher_enabled, import_roots, exclude_prefixes,
    ref_name, ref_kind, ref_revision,
    active_revision, active_fingerprint, active_compiled_at, active_message_count,
    compiled_at, compile_ok, compile_error, compile_message_count, compile_file_count, compile_diagnostics,
    compile_roots, compile_roots_origin, created_at, updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
    secrets_key = excluded.secrets_key,
    name = excluded.name,
    source_type = excluded.source_type,
    enabled = excluded.enabled,
    repository = excluded.repository,
    local_path = excluded.local_path,
    watcher_enabled = excluded.watcher_enabled,
    import_roots = excluded.import_roots,
    exclude_prefixes = excluded.exclude_prefixes,
    ref_name = excluded.ref_name,
    ref_kind = excluded.ref_kind,
    ref_revision = excluded.ref_revision,
    active_revision = excluded.active_revision,
    active_fingerprint = excluded.active_fingerprint,
    active_compiled_at = excluded.active_compiled_at,
    active_message_count = excluded.active_message_count,
    compiled_at = excluded.compiled_at,
    compile_ok = excluded.compile_ok,
    compile_error = excluded.compile_error,
    compile_message_count = excluded.compile_message_count,
    compile_file_count = excluded.compile_file_count,
    compile_diagnostics = excluded.compile_diagnostics,
    compile_roots = excluded.compile_roots,
    compile_roots_origin = excluded.compile_roots_origin,
    updated_at = excluded.updated_at;

-- name: GetSource :one
SELECT * FROM proto_sources WHERE id = ?;

-- name: ListSources :many
SELECT * FROM proto_sources ORDER BY created_at, id;

-- name: PageSources :many
SELECT * FROM proto_sources
WHERE (created_at, id) < (CAST(@after_key AS INTEGER), CAST(@after_id AS TEXT))
ORDER BY created_at DESC, id DESC
LIMIT @page_size;

-- name: CountSources :one
SELECT count(*) FROM proto_sources;

-- name: DeleteSource :execrows
DELETE FROM proto_sources WHERE id = ?;

-- name: DeleteSources :many
DELETE FROM proto_sources RETURNING id, secrets_key;
