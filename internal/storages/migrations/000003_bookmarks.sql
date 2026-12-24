-- A message is found again by its sequence, and only in the stream it was marked in: one made anew under the same name
-- has another creation time.
CREATE TABLE bookmarks (
    id TEXT NOT NULL PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections ON DELETE CASCADE,
    stream TEXT NOT NULL,
    stream_created_at INTEGER NOT NULL,
    sequence INTEGER NOT NULL,
    subject TEXT NOT NULL,
    message_time INTEGER NOT NULL,
    note TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (connection_id, stream, stream_created_at, sequence)
) STRICT;
CREATE INDEX bookmarks_newest ON bookmarks (connection_id, created_at DESC, id DESC);

-- A message may carry a header several times, so each name has a list of values.
UPDATE publish_history
SET headers = (SELECT json_group_object(key, json_array(value)) FROM json_each(publish_history.headers));
UPDATE templates
SET headers = (SELECT json_group_object(key, json_array(value)) FROM json_each(templates.headers));
