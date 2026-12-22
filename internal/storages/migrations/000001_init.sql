-- Times are Unix milliseconds, durations are nanoseconds unless the name gives a unit, and flags are 0 or 1.
-- SQLite has no array type, so a list of strings that no query looks into is a JSON array.
-- Go checks enumerations: changing a CHECK in SQLite means rebuilding the table.
-- Columns that describe one optional thing are NULL together, and a CHECK keeps them so.

-- No column here holds a secret: passwords, tokens, seeds and private keys are in the vault under secrets_key.
CREATE TABLE connections (
    id TEXT NOT NULL PRIMARY KEY,
    secrets_key TEXT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    urls TEXT NOT NULL CHECK (json_type(urls) = 'array'),
    read_only INTEGER NOT NULL CHECK (read_only IN (0, 1)),
    label_text TEXT,
    label_color INTEGER, -- entities.LabelColor
    auth_method INTEGER NOT NULL, -- entities.AuthMethod
    auth_username TEXT,
    tls_ca_cert TEXT,
    tls_client_cert TEXT,
    tls_skip_verify INTEGER NOT NULL CHECK (tls_skip_verify IN (0, 1)),
    tls_first INTEGER NOT NULL CHECK (tls_first IN (0, 1)),
    connect_timeout INTEGER,
    client_name TEXT,
    inbox_prefix TEXT,
    no_echo INTEGER NOT NULL CHECK (no_echo IN (0, 1)),
    no_randomize INTEGER NOT NULL CHECK (no_randomize IN (0, 1)),
    ignore_discovered_servers INTEGER NOT NULL CHECK (ignore_discovered_servers IN (0, 1)),
    jetstream_domain TEXT,
    jetstream_api_prefix TEXT,
    max_reconnects INTEGER,
    reconnect_wait INTEGER,
    reconnect_buf_size INTEGER,
    retry_on_failed_connect INTEGER NOT NULL CHECK (retry_on_failed_connect IN (0, 1)),
    ping_interval INTEGER,
    max_pings_outstanding INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    -- The latest probe.
    probed_at INTEGER,
    probe_success INTEGER CHECK (probe_success IN (0, 1)),
    probe_rtt_ms INTEGER,
    probe_server_version TEXT,
    probe_server_name TEXT,
    probe_server_id TEXT,
    probe_cluster_name TEXT,
    probe_max_payload INTEGER,
    probe_jetstream_enabled INTEGER CHECK (probe_jetstream_enabled IN (0, 1)),
    probe_connected_url TEXT,
    probe_error TEXT,
    CHECK ((label_text IS NULL) = (label_color IS NULL)),
    CHECK ((probed_at IS NULL) = (probe_success IS NULL))
) STRICT;
CREATE INDEX connections_newest ON connections (created_at DESC, id DESC);

CREATE TABLE sidebar_layouts (
    connection_id TEXT NOT NULL PRIMARY KEY REFERENCES connections ON DELETE CASCADE,
    streams_pinned TEXT NOT NULL CHECK (json_type(streams_pinned) = 'array'),
    streams_order TEXT NOT NULL CHECK (json_type(streams_order) = 'array'),
    kv_pinned TEXT NOT NULL CHECK (json_type(kv_pinned) = 'array'),
    kv_order TEXT NOT NULL CHECK (json_type(kv_order) = 'array'),
    objects_pinned TEXT NOT NULL CHECK (json_type(objects_pinned) = 'array'),
    objects_order TEXT NOT NULL CHECK (json_type(objects_order) = 'array'),
    updated_at INTEGER NOT NULL
) STRICT;

-- One row at most. A NULL setting follows the default of the running version.
CREATE TABLE settings (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    fetch_method TEXT,
    default_page_size INTEGER,
    default_direction TEXT,
    max_payload_bytes_in_list INTEGER,
    default_export_format TEXT,
    export_range_limit INTEGER,
    detect_types INTEGER CHECK (detect_types IN (0, 1)),
    subscription_mode TEXT,
    max_display_rate INTEGER,
    density TEXT,
    default_view_mode TEXT,
    payload_preview_len INTEGER,
    timestamp_format TEXT,
    json_indent_size INTEGER,
    auto_scroll_live INTEGER CHECK (auto_scroll_live IN (0, 1)),
    publish_timeout_sec INTEGER,
    confirm_delete_consumer INTEGER CHECK (confirm_delete_consumer IN (0, 1)),
    confirm_delete_message INTEGER CHECK (confirm_delete_message IN (0, 1)),
    confirm_delete_kv_key INTEGER CHECK (confirm_delete_kv_key IN (0, 1)),
    confirm_delete_object INTEGER CHECK (confirm_delete_object IN (0, 1)),
    confirm_purge_kv_history INTEGER CHECK (confirm_purge_kv_history IN (0, 1)),
    secure_delete_default INTEGER CHECK (secure_delete_default IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE templates (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    message_type TEXT NOT NULL,
    data TEXT NOT NULL,
    headers TEXT NOT NULL CHECK (json_type(headers) = 'object'),
    wildcards TEXT NOT NULL CHECK (json_type(wildcards) = 'array'),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX templates_newest ON templates (updated_at DESC, id DESC);

-- An entry outlives its connection, so connection_id refers to a row that may be gone.
CREATE TABLE publish_history (
    id TEXT NOT NULL PRIMARY KEY,
    connection_id TEXT,
    connection_url TEXT NOT NULL,
    stream TEXT NOT NULL,
    subject TEXT NOT NULL,
    subject_pattern TEXT,
    encoding_type TEXT NOT NULL,
    message_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    payload_truncated INTEGER NOT NULL CHECK (payload_truncated IN (0, 1)),
    payload_size INTEGER NOT NULL,
    sequence INTEGER,
    success INTEGER NOT NULL CHECK (success IN (0, 1)),
    duplicate INTEGER NOT NULL CHECK (duplicate IN (0, 1)),
    headers TEXT NOT NULL CHECK (json_type(headers) = 'object'),
    error TEXT,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX publish_history_newest ON publish_history (created_at DESC, id DESC);

CREATE TABLE proto_sources (
    id TEXT NOT NULL PRIMARY KEY,
    secrets_key TEXT, -- where the vault keeps the token
    name TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    repository TEXT NOT NULL,
    local_path TEXT,
    watcher_enabled INTEGER NOT NULL CHECK (watcher_enabled IN (0, 1)),
    import_roots TEXT NOT NULL CHECK (json_type(import_roots) = 'array'),
    exclude_prefixes TEXT NOT NULL CHECK (json_type(exclude_prefixes) = 'array'),
    -- The ref a Git or BSR source tracks.
    ref_name TEXT,
    ref_kind TEXT,
    ref_revision TEXT,
    -- The schema the source decodes with.
    active_revision TEXT,
    active_fingerprint TEXT,
    active_compiled_at INTEGER,
    active_message_count INTEGER,
    -- The latest compile. The diagnostics are a JSON array of objects, because a compile replaces the list and the API
    -- returns it whole.
    compiled_at INTEGER,
    compile_ok INTEGER CHECK (compile_ok IN (0, 1)),
    compile_error TEXT,
    compile_message_count INTEGER,
    compile_file_count INTEGER,
    compile_diagnostics TEXT CHECK (json_type(compile_diagnostics) = 'array'),
    compile_roots TEXT CHECK (json_type(compile_roots) = 'array'),
    compile_roots_origin TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK ((ref_name IS NULL) = (ref_kind IS NULL) AND (ref_name IS NULL) = (ref_revision IS NULL)),
    CHECK (
        (active_revision IS NULL) = (active_fingerprint IS NULL)
        AND (active_revision IS NULL) = (active_compiled_at IS NULL)
        AND (active_revision IS NULL) = (active_message_count IS NULL)
    ),
    CHECK (
        (compiled_at IS NULL) = (compile_ok IS NULL)
        AND (compiled_at IS NULL) = (compile_message_count IS NULL)
        AND (compiled_at IS NULL) = (compile_file_count IS NULL)
        AND (compiled_at IS NULL) = (compile_diagnostics IS NULL)
        AND (compiled_at IS NULL) = (compile_roots IS NULL)
        AND (compiled_at IS NULL) = (compile_roots_origin IS NULL)
    )
) STRICT;
CREATE INDEX proto_sources_newest ON proto_sources (created_at DESC, id DESC);

-- The compiled schema of a source at one revision.
CREATE TABLE proto_schemas (
    source_id TEXT NOT NULL REFERENCES proto_sources ON DELETE CASCADE,
    revision TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    message_types TEXT NOT NULL CHECK (json_type(message_types) = 'array'),
    target_files TEXT NOT NULL CHECK (json_type(target_files) = 'array'),
    compile_settings TEXT NOT NULL,
    files_digest TEXT NOT NULL,
    compiled_at INTEGER NOT NULL,
    descriptor_set BLOB NOT NULL,
    PRIMARY KEY (source_id, revision)
) STRICT;
CREATE INDEX proto_schemas_fingerprint ON proto_schemas (source_id, fingerprint);

-- The raw files a source had at one revision.
CREATE TABLE proto_file_sets (
    source_id TEXT NOT NULL REFERENCES proto_sources ON DELETE CASCADE,
    revision TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (source_id, revision)
) STRICT;

-- A config file is a buf.yaml, buf.work.yaml or buf.lock; the others are .proto files.
CREATE TABLE proto_files (
    source_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    path TEXT NOT NULL,
    config INTEGER NOT NULL CHECK (config IN (0, 1)),
    content TEXT NOT NULL,
    PRIMARY KEY (source_id, revision, path),
    FOREIGN KEY (source_id, revision) REFERENCES proto_file_sets ON DELETE CASCADE
) STRICT;

-- Clashes between enabled sources; every schema reload replaces them.
CREATE TABLE proto_conflicts (
    ordinal INTEGER NOT NULL PRIMARY KEY,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL,
    symbol TEXT NOT NULL,
    first_source_id TEXT NOT NULL REFERENCES proto_sources ON DELETE CASCADE,
    first_revision TEXT NOT NULL,
    first_file TEXT NOT NULL,
    second_source_id TEXT NOT NULL REFERENCES proto_sources ON DELETE CASCADE,
    second_revision TEXT NOT NULL,
    second_file TEXT NOT NULL,
    reason TEXT NOT NULL
) STRICT;
CREATE INDEX proto_conflicts_first_source ON proto_conflicts (first_source_id);
CREATE INDEX proto_conflicts_second_source ON proto_conflicts (second_source_id);

-- A mapping may name a source that is gone or not imported yet; its health check reports that.
CREATE TABLE mappings (
    id TEXT NOT NULL PRIMARY KEY,
    pattern TEXT NOT NULL,
    source_id TEXT NOT NULL,
    message_type TEXT NOT NULL,
    pinned_fingerprint TEXT,
    framing_kind TEXT NOT NULL,
    framing_schema_id INTEGER NOT NULL,
    framing_prefix BLOB,
    framing_suffix BLOB,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (pattern, source_id)
) STRICT;
CREATE INDEX mappings_newest ON mappings (created_at DESC, id DESC);
