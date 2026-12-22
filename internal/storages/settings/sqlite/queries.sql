-- name: PutSettings :exec
INSERT INTO settings (
    id, fetch_method, default_page_size, default_direction, max_payload_bytes_in_list, default_export_format,
    export_range_limit, detect_types, subscription_mode, max_display_rate, density, default_view_mode,
    payload_preview_len, timestamp_format, json_indent_size, auto_scroll_live, publish_timeout_sec,
    confirm_delete_consumer, confirm_delete_message, confirm_delete_kv_key, confirm_delete_object,
    confirm_purge_kv_history, secure_delete_default, created_at, updated_at
)
VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (id) DO UPDATE SET
    fetch_method = excluded.fetch_method,
    default_page_size = excluded.default_page_size,
    default_direction = excluded.default_direction,
    max_payload_bytes_in_list = excluded.max_payload_bytes_in_list,
    default_export_format = excluded.default_export_format,
    export_range_limit = excluded.export_range_limit,
    detect_types = excluded.detect_types,
    subscription_mode = excluded.subscription_mode,
    max_display_rate = excluded.max_display_rate,
    density = excluded.density,
    default_view_mode = excluded.default_view_mode,
    payload_preview_len = excluded.payload_preview_len,
    timestamp_format = excluded.timestamp_format,
    json_indent_size = excluded.json_indent_size,
    auto_scroll_live = excluded.auto_scroll_live,
    publish_timeout_sec = excluded.publish_timeout_sec,
    confirm_delete_consumer = excluded.confirm_delete_consumer,
    confirm_delete_message = excluded.confirm_delete_message,
    confirm_delete_kv_key = excluded.confirm_delete_kv_key,
    confirm_delete_object = excluded.confirm_delete_object,
    confirm_purge_kv_history = excluded.confirm_purge_kv_history,
    secure_delete_default = excluded.secure_delete_default,
    updated_at = excluded.updated_at;

-- name: GetSettings :one
SELECT * FROM settings;

-- name: DeleteSettings :execrows
DELETE FROM settings;
