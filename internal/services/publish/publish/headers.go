// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package publish

import (
	"fmt"

	"github.com/dmit-4884/natscope/internal/errs"
)

// isHeaderNameByte reports whether b is an RFC 7230 token character.
func isHeaderNameByte(b byte) bool {
	switch {
	case b >= 'a' && b <= 'z', b >= 'A' && b <= 'Z', b >= '0' && b <= '9':
		return true
	case b == '!' || b == '#' || b == '$' || b == '%' || b == '&' || b == '\'' ||
		b == '*' || b == '+' || b == '-' || b == '.' || b == '^' || b == '_' ||
		b == '`' || b == '|' || b == '~':
		return true
	default:
		return false
	}
}

// validateHeaderName reports whether name is a valid RFC 7230 token.
func validateHeaderName(name string) bool {
	if name == "" {
		return false
	}
	for i := 0; i < len(name); i++ {
		if !isHeaderNameByte(name[i]) {
			return false
		}
	}
	return true
}

// validateHeaderNames returns an error for the first header key that is not a valid RFC 7230 token.
func validateHeaderNames(headers map[string][]string) error {
	for name := range headers {
		if !validateHeaderName(name) {
			return &errs.NATSValidationError{
				Description: fmt.Sprintf("header name %q is not a valid header token (RFC 7230)", name),
			}
		}
	}
	return nil
}
