-- The API took wider ranges than the settings page and the server use. A value above the range becomes its end, any other
-- that the rules refuse becomes unset, which is the default.
UPDATE settings SET
    default_page_size = CASE WHEN default_page_size >= 1 THEN min(default_page_size, 500) END,
    max_payload_bytes_in_list = CASE WHEN max_payload_bytes_in_list >= 0 THEN min(max_payload_bytes_in_list, 67108864) END,
    export_range_limit = CASE WHEN export_range_limit >= 1 THEN min(export_range_limit, 10000000) END,
    json_indent_size = CASE WHEN json_indent_size IN (2, 4) THEN json_indent_size END,
    publish_timeout_sec = CASE WHEN publish_timeout_sec >= 1 THEN min(publish_timeout_sec, 300) END;

-- The form saved an empty list of paths as one empty path, which counted as a setting of its own.
UPDATE proto_sources SET import_roots = '[]' WHERE import_roots = '[""]';
UPDATE proto_sources SET exclude_prefixes = '[]' WHERE exclude_prefixes = '[""]';
UPDATE proto_schemas SET compile_settings = '' WHERE compile_settings = char(1);
