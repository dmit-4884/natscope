// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import (
	"errors"
	"fmt"
)

var (
	// ErrInvalidRequest is returned when the request is invalid or malformed.
	ErrInvalidRequest = errors.New("invalid request")

	// ErrInvalidListCursor is returned when pagination cursor is invalid.
	ErrInvalidListCursor = errors.New("invalid list cursor")

	// ErrUnexpectedSingleflightType is returned when a singleflight group
	// yields a value of an unexpected dynamic type (internal invariant).
	ErrUnexpectedSingleflightType = errors.New("singleflight returned unexpected type")
)

// InvalidRequestError is an [ErrInvalidRequest] whose text tells the user what is wrong.
type InvalidRequestError struct{ Reason string }

// InvalidRequest returns an [InvalidRequestError] with a formatted reason.
func InvalidRequest(format string, args ...any) error {
	return &InvalidRequestError{Reason: fmt.Sprintf(format, args...)}
}

func (e *InvalidRequestError) Error() string { return e.Reason }

func (e *InvalidRequestError) Unwrap() error { return ErrInvalidRequest }
