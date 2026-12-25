-- name: AddBookmark :exec
INSERT INTO bookmarks (
    id, connection_id, stream, stream_created_at, sequence, subject, message_time, note, created_at, updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (connection_id, stream, stream_created_at, sequence) DO NOTHING;

-- name: FindBookmark :one
SELECT * FROM bookmarks WHERE connection_id = ? AND stream = ? AND stream_created_at = ? AND sequence = ?;

-- name: ListBookmarks :many
SELECT * FROM bookmarks WHERE connection_id = ? ORDER BY created_at DESC, id DESC;

-- name: GetBookmark :one
SELECT * FROM bookmarks WHERE id = ?;

-- name: SetNote :exec
UPDATE bookmarks SET note = ?, updated_at = ? WHERE id = ?;

-- name: DeleteBookmark :execrows
DELETE FROM bookmarks WHERE id = ?;
