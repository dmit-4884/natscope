-- The API took wider ranges than the settings page and the server use.
UPDATE settings SET
    default_page_size = min(default_page_size, 500),
    max_payload_bytes_in_list = min(max_payload_bytes_in_list, 67108864),
    export_range_limit = min(export_range_limit, 10000000),
    json_indent_size = CASE WHEN json_indent_size IN (2, 4) THEN json_indent_size END,
    publish_timeout_sec = nullif(min(publish_timeout_sec, 300), 0);
