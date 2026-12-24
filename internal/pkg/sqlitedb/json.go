// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"fmt"
)

var (
	_ sql.Scanner   = (*Strings)(nil)
	_ driver.Valuer = Strings(nil)
	_ sql.Scanner   = (*StringMap)(nil)
	_ driver.Valuer = StringMap(nil)
	_ sql.Scanner   = (*StringLists)(nil)
	_ driver.Valuer = StringLists(nil)
)

// Strings is a list of strings in a JSON array column. An empty list reads back as nil.
type Strings []string

// Scan implements [sql.Scanner].
func (s *Strings) Scan(src any) error {
	list, err := decodeJSON[[]string](src)
	if len(list) == 0 {
		list = nil
	}
	*s = list
	return err
}

// Value implements [driver.Valuer].
func (s Strings) Value() (driver.Value, error) {
	if s == nil {
		return "[]", nil
	}
	return encodeJSON([]string(s))
}

// StringMap is a map with free keys in a JSON object column. An empty map reads back as nil.
type StringMap map[string]string

// Scan implements [sql.Scanner].
func (m *StringMap) Scan(src any) error {
	object, err := decodeJSON[map[string]string](src)
	if len(object) == 0 {
		object = nil
	}
	*m = object
	return err
}

// Value implements [driver.Valuer].
func (m StringMap) Value() (driver.Value, error) {
	if m == nil {
		return "{}", nil
	}
	return encodeJSON(map[string]string(m))
}

// StringLists is a map with free keys and lists of values in a JSON object column. An empty map reads back as nil.
type StringLists map[string][]string

// Scan implements [sql.Scanner].
func (m *StringLists) Scan(src any) error {
	object, err := decodeJSON[map[string][]string](src)
	if len(object) == 0 {
		object = nil
	}
	*m = object
	return err
}

// Value implements [driver.Valuer].
func (m StringLists) Value() (driver.Value, error) {
	if m == nil {
		return "{}", nil
	}
	return encodeJSON(map[string][]string(m))
}

// decodeJSON reads a cell written by encodeJSON. SQLite does not notice when the content of a cell changes on the disk,
// so a cell with something else in it reports the damage.
func decodeJSON[T any](src any) (T, error) {
	var out T
	text, ok := src.(string)
	if !ok {
		return out, fmt.Errorf("%w: JSON column holds %T, want text", ErrDamaged, src)
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		return out, fmt.Errorf("%w: JSON column: %w", ErrDamaged, err)
	}
	return out, nil
}

func encodeJSON(value any) (driver.Value, error) {
	text, err := json.Marshal(value)
	return string(text), err
}
