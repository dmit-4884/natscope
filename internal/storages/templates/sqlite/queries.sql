-- name: PutTemplate :exec
INSERT INTO templates (id, name, subject, message_type, data, headers, wildcards, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
    name = excluded.name,
    subject = excluded.subject,
    message_type = excluded.message_type,
    data = excluded.data,
    headers = excluded.headers,
    wildcards = excluded.wildcards,
    updated_at = excluded.updated_at;

-- name: GetTemplate :one
SELECT * FROM templates WHERE id = ?;

-- name: ListTemplates :many
SELECT * FROM templates ORDER BY updated_at, id;

-- name: PageTemplates :many
SELECT * FROM templates
WHERE (updated_at, id) < (CAST(@after_key AS INTEGER), CAST(@after_id AS TEXT))
ORDER BY updated_at DESC, id DESC
LIMIT @page_size;

-- name: CountTemplates :one
SELECT count(*) FROM templates;

-- name: DeleteTemplate :execrows
DELETE FROM templates WHERE id = ?;

-- name: DeleteTemplates :execrows
DELETE FROM templates;
