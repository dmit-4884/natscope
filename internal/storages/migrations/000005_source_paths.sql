-- The form saved an empty list of paths as one empty path, which counted as a setting of its own.
UPDATE proto_sources SET import_roots = '[]' WHERE import_roots = '[""]';
UPDATE proto_sources SET exclude_prefixes = '[]' WHERE exclude_prefixes = '[""]';
UPDATE proto_schemas SET compile_settings = '' WHERE compile_settings = char(1);
