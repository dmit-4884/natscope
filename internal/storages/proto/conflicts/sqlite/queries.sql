-- name: InsertConflict :exec
INSERT INTO proto_conflicts (
    ordinal, kind, severity, symbol, first_source_id, first_revision, first_file, second_source_id, second_revision,
    second_file, reason
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: ListConflicts :many
SELECT * FROM proto_conflicts ORDER BY ordinal;

-- name: DeleteConflicts :exec
DELETE FROM proto_conflicts;
