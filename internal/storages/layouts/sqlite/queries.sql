-- name: PutLayout :exec
INSERT INTO sidebar_layouts (
    connection_id, streams_pinned, streams_order, kv_pinned, kv_order, objects_pinned, objects_order, updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (connection_id) DO UPDATE SET
    streams_pinned = excluded.streams_pinned,
    streams_order = excluded.streams_order,
    kv_pinned = excluded.kv_pinned,
    kv_order = excluded.kv_order,
    objects_pinned = excluded.objects_pinned,
    objects_order = excluded.objects_order,
    updated_at = excluded.updated_at;

-- name: GetLayout :one
SELECT * FROM sidebar_layouts WHERE connection_id = ?;
