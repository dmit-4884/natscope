-- name: PutConnection :exec
INSERT INTO connections (
    id, secrets_key, name, description, urls, read_only, label_text, label_color, auth_method, auth_username,
    tls_ca_cert, tls_client_cert, tls_skip_verify, tls_first,
    connect_timeout, client_name, inbox_prefix, no_echo, no_randomize, ignore_discovered_servers, jetstream_domain,
    jetstream_api_prefix, max_reconnects, reconnect_wait, reconnect_buf_size, retry_on_failed_connect,
    ping_interval, max_pings_outstanding, created_at, updated_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
    secrets_key = excluded.secrets_key,
    name = excluded.name,
    description = excluded.description,
    urls = excluded.urls,
    read_only = excluded.read_only,
    label_text = excluded.label_text,
    label_color = excluded.label_color,
    auth_method = excluded.auth_method,
    auth_username = excluded.auth_username,
    tls_ca_cert = excluded.tls_ca_cert,
    tls_client_cert = excluded.tls_client_cert,
    tls_skip_verify = excluded.tls_skip_verify,
    tls_first = excluded.tls_first,
    connect_timeout = excluded.connect_timeout,
    client_name = excluded.client_name,
    inbox_prefix = excluded.inbox_prefix,
    no_echo = excluded.no_echo,
    no_randomize = excluded.no_randomize,
    ignore_discovered_servers = excluded.ignore_discovered_servers,
    jetstream_domain = excluded.jetstream_domain,
    jetstream_api_prefix = excluded.jetstream_api_prefix,
    max_reconnects = excluded.max_reconnects,
    reconnect_wait = excluded.reconnect_wait,
    reconnect_buf_size = excluded.reconnect_buf_size,
    retry_on_failed_connect = excluded.retry_on_failed_connect,
    ping_interval = excluded.ping_interval,
    max_pings_outstanding = excluded.max_pings_outstanding,
    updated_at = excluded.updated_at;

-- name: PutProbe :execrows
UPDATE connections SET
    probed_at = @probed_at,
    probe_success = @probe_success,
    probe_rtt_ms = @probe_rtt_ms,
    probe_server_version = @probe_server_version,
    probe_server_name = @probe_server_name,
    probe_server_id = @probe_server_id,
    probe_cluster_name = @probe_cluster_name,
    probe_max_payload = @probe_max_payload,
    probe_jetstream_enabled = @probe_jetstream_enabled,
    probe_connected_url = @probe_connected_url,
    probe_error = @probe_error
WHERE id = @id;

-- name: GetConnection :one
SELECT * FROM connections WHERE id = ?;

-- name: ConnectionExists :one
SELECT EXISTS (SELECT 1 FROM connections WHERE id = ?);

-- name: ListConnections :many
SELECT * FROM connections ORDER BY created_at, id;

-- name: ListConnectionNames :many
SELECT name FROM connections ORDER BY name;

-- name: PageConnections :many
SELECT * FROM connections
WHERE (created_at, id) < (CAST(@after_key AS INTEGER), CAST(@after_id AS TEXT))
ORDER BY created_at DESC, id DESC
LIMIT @page_size;

-- name: CountConnections :one
SELECT count(*) FROM connections;

-- name: DeleteConnection :execrows
DELETE FROM connections WHERE id = ?;

-- name: DeleteConnections :many
DELETE FROM connections RETURNING id, secrets_key;
