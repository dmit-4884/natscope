// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package objectstransport

import (
	"errors"
	"io"
	"iter"

	"github.com/dmit-4884/natscope/internal/errs"
)

// contentPartBytes is the size of the parts verifiedParts reads.
const contentPartBytes = 64 << 10

// verifiedParts yields the content of an object of size bytes and holds the last part back until body has ended without
// an error. The body checks the digest of the object at its end, so nobody receives all of a damaged object. A part is
// valid until the next one.
func verifiedParts(body io.Reader, size uint64) iter.Seq2[[]byte, error] {
	return func(yield func([]byte, error) bool) {
		buf, spare := make([]byte, contentPartBytes), make([]byte, contentPartBytes)
		var held []byte
		for read := uint64(0); ; {
			n, err := io.ReadFull(body, buf)
			read += uint64(n) //nolint:gosec // n is not negative
			ended := errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
			if err != nil && !ended {
				yield(nil, err)
				return
			}
			if read > size || ended && read < size {
				yield(nil, errs.ErrObjectDamaged)
				return
			}
			if len(held) > 0 && !yield(held, nil) {
				return
			}
			held = buf[:n]
			if ended {
				if n > 0 {
					yield(held, nil)
				}
				return
			}
			buf, spare = spare, buf
		}
	}
}
