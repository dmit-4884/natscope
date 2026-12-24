// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"encoding/json"
	"reflect"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/errs"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// serverMetadataPrefix starts the metadata keys the server itself keeps, such as its version, and changes on its own.
const serverMetadataPrefix = "_nats."

// checkConfigBase refuses an edit with *errs.ConfigChangedError when it started from another configuration than current,
// the configuration of the stream or consumer now. expectedInfo is the raw info the edit read; empty skips the check.
func checkConfigBase(expectedInfo string, current any) error {
	if expectedInfo == "" {
		return nil
	}
	var expected struct {
		Config map[string]any `json:"config"`
	}
	if err := decodeNumbers([]byte(expectedInfo), &expected); err != nil || expected.Config == nil {
		return &errs.NATSValidationError{Description: "expected_info is not the raw info of a stream, consumer or bucket", Cause: err}
	}
	data, err := json.Marshal(current)
	if err != nil {
		return coreerrs.WrapOperation(err, "encode the current configuration")
	}
	var now map[string]any
	if err := decodeNumbers(data, &now); err != nil {
		return coreerrs.WrapOperation(err, "decode the current configuration")
	}

	if fields := changedConfigFields(expected.Config, now); len(fields) > 0 {
		return &errs.ConfigChangedError{Fields: fields}
	}
	return nil
}

// decodeNumbers decodes JSON with its numbers as they are written, for a sequence above 2^53 to keep its digits.
func decodeNumbers(data []byte, dst any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	return decoder.Decode(dst)
}

// changedConfigFields names, in order, the top-level fields with another value in now than in before.
func changedConfigFields(before, now map[string]any) []string {
	dropServerMetadata(before)
	dropServerMetadata(now)
	var fields []string
	for field, value := range before {
		if !reflect.DeepEqual(value, now[field]) {
			fields = append(fields, field)
		}
	}
	for field := range now {
		if _, ok := before[field]; !ok {
			fields = append(fields, field)
		}
	}
	slices.Sort(fields)
	return fields
}

func dropServerMetadata(config map[string]any) {
	metadata, ok := config["metadata"].(map[string]any)
	if !ok {
		return
	}
	for key := range metadata {
		if strings.HasPrefix(key, serverMetadataPrefix) {
			delete(metadata, key)
		}
	}
	if len(metadata) == 0 {
		delete(config, "metadata")
	}
}
