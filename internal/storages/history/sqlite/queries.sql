-- name: InsertEntry :exec
INSERT INTO publish_history (
    id, connection_id, connection_url, stream, subject, subject_pattern, encoding_type, message_type, payload,
    payload_truncated, payload_size, sequence, success, duplicate, headers, error, created_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- The table keeps about a thousand rows, so the filters check rows in index order instead of having indexes of their own.
-- name: PageEntries :many
SELECT * FROM publish_history
WHERE (created_at, id) < (CAST(@after_key AS INTEGER), CAST(@after_id AS TEXT))
  AND (connection_id = sqlc.narg(connection_id) OR sqlc.narg(connection_id) IS NULL)
  AND (connection_url = sqlc.narg(connection_url) OR sqlc.narg(connection_url) IS NULL)
  AND (stream = sqlc.narg(stream) OR sqlc.narg(stream) IS NULL)
ORDER BY created_at DESC, id DESC
LIMIT @page_size;

-- name: CountEntries :one
SELECT count(*) FROM publish_history
WHERE (connection_id = sqlc.narg(connection_id) OR sqlc.narg(connection_id) IS NULL)
  AND (connection_url = sqlc.narg(connection_url) OR sqlc.narg(connection_url) IS NULL)
  AND (stream = sqlc.narg(stream) OR sqlc.narg(stream) IS NULL);

-- name: DeleteOldEntries :execrows
DELETE FROM publish_history
WHERE id NOT IN (SELECT id FROM publish_history ORDER BY created_at DESC, id DESC LIMIT @keep)
  AND (SELECT count(*) FROM publish_history) > CAST(@threshold AS INTEGER);
