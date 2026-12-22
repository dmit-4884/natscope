-- name: InsertFileSet :exec
INSERT INTO proto_file_sets (source_id, revision, fetched_at) VALUES (?, ?, ?);

-- name: InsertFile :exec
INSERT INTO proto_files (source_id, revision, path, config, content) VALUES (?, ?, ?, ?, ?);

-- name: GetFileSet :one
SELECT * FROM proto_file_sets WHERE source_id = ? AND revision = ?;

-- name: ListFiles :many
SELECT * FROM proto_files WHERE source_id = ? AND revision = ? ORDER BY path;

-- name: DeleteFileSet :exec
DELETE FROM proto_file_sets WHERE source_id = ? AND revision = ?;
