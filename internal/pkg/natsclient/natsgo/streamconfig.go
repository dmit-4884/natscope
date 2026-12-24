// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// jsErrCodeSubjectsOverlap is the server's "subjects overlap with an existing stream".
const jsErrCodeSubjectsOverlap = 10065

// streamDocument is the info of a stream along with the JSON the server sent, which may hold settings the SDK does not know.
type streamDocument struct {
	info *jetstream.StreamInfo
	raw  map[string]json.RawMessage
}

func (d *streamDocument) detail() *entities.StreamInfo {
	result := toStreamInfo(d.info)
	raw, _ := json.Marshal(d.raw) //nolint:errcheck // it was read from JSON
	result.Raw = string(raw)
	return result
}

// readStream reads the info of a stream.
func (c *Client) readStream(ctx context.Context, name string) (*streamDocument, error) {
	if err := validateNATSNameLength("stream name", name); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateStreamNameChars(name); err != nil {
		return nil, wrapErr(err)
	}
	return c.streamRequest(ctx, "STREAM.INFO."+name, nil)
}

// streamRequest calls an API method that answers with the info of a stream.
func (c *Client) streamRequest(ctx context.Context, method string, body []byte) (*streamDocument, error) {
	msg, err := c.request(ctx, c.apiSubject(method), body)
	if err != nil {
		return nil, wrapErr(err)
	}
	var answer struct {
		jetstream.StreamInfo
		Error *jetstream.APIError `json:"error,omitempty"`
	}
	if err = json.Unmarshal(msg.Data, &answer); err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "unmarshal stream info"))
	}
	if answer.Error != nil {
		if answer.Error.ErrorCode == jetstream.JSErrCodeStreamNotFound {
			return nil, wrapErr(jetstream.ErrStreamNotFound)
		}
		return nil, wrapErr(answer.Error)
	}
	doc := &streamDocument{info: &answer.StreamInfo}
	if err = json.Unmarshal(msg.Data, &doc.raw); err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "unmarshal stream info"))
	}
	for _, envelope := range []string{"type", "total", "offset", "limit"} {
		delete(doc.raw, envelope)
	}
	return doc, nil
}

// changeStream replaces the configuration of a stream with what change makes of the current one.
func (c *Client) changeStream(
	ctx context.Context,
	name string,
	change func(doc *streamDocument) (jetstream.StreamConfig, error),
) (*entities.StreamInfo, error) {
	unlock, err := c.configLocks.Lock(ctx, name)
	if err != nil {
		return nil, wrapErr(err)
	}
	defer unlock()

	doc, err := c.readStream(ctx, name)
	if err != nil {
		return nil, err
	}
	next, err := change(doc)
	if err != nil {
		return nil, err
	}
	updated, err := c.updateStreamConfig(ctx, doc, next)
	if err != nil {
		return nil, err
	}
	return updated.detail(), nil
}

// updateStreamConfig changes the configuration of a stream from that in doc to next. Settings the SDK does not know stay
// as the server sent them.
func (c *Client) updateStreamConfig(ctx context.Context, doc *streamDocument, next jetstream.StreamConfig) (*streamDocument, error) {
	if err := c.requireFeatures(ctx, streamConfigFeatures(next)...); err != nil {
		return nil, err
	}
	config, err := patchConfig(doc.raw["config"], doc.info.Config, next)
	if err != nil {
		return nil, err
	}
	updated, err := c.streamRequest(ctx, "STREAM.UPDATE."+next.Name, config)
	if err != nil {
		return nil, c.nameOverlaps(ctx, err, next.Name, next.Subjects)
	}
	return updated, nil
}

// patchConfig applies the difference between before and after to raw, the JSON that before was read from.
func patchConfig(raw json.RawMessage, before, after any) ([]byte, error) {
	docs := make([]any, 0, 3) //nolint:mnd // raw, before and after
	for _, config := range []any{raw, before, after} {
		data, err := json.Marshal(config)
		if err != nil {
			return nil, coreerrs.WrapOperation(err, "encode the configuration")
		}
		var doc any
		if err = decodeNumbers(data, &doc); err != nil {
			return nil, coreerrs.WrapOperation(err, "decode the configuration")
		}
		docs = append(docs, doc)
	}
	return json.Marshal(patchValue(docs[0], docs[1], docs[2]))
}

func patchValue(raw, before, after any) any {
	if reflect.DeepEqual(before, after) {
		return raw
	}
	if rawItems, ok := raw.([]any); ok {
		return patchItems(rawItems, before, after)
	}
	rawFields, isObject := raw.(map[string]any)
	beforeFields, wasObject := before.(map[string]any)
	afterFields, staysObject := after.(map[string]any)
	if !isObject || !wasObject || !staysObject {
		return after
	}
	for key := range beforeFields {
		if _, ok := afterFields[key]; !ok {
			delete(rawFields, key)
		}
	}
	for key, value := range afterFields {
		if reflect.DeepEqual(beforeFields[key], value) {
			continue
		}
		rawFields[key] = patchValue(rawFields[key], beforeFields[key], value)
	}
	return rawFields
}

// patchItems patches a list whose items have names, such as the sources of a stream, item by item.
func patchItems(raw []any, before, after any) any {
	beforeItems, wasList := before.([]any)
	afterItems, staysList := after.([]any)
	if !wasList || !staysList || len(raw) != len(beforeItems) {
		return after
	}
	free := make([]int, 0, len(beforeItems))
	for i := range beforeItems {
		free = append(free, i)
	}
	patched := make([]any, 0, len(afterItems))
	for _, item := range afterItems {
		name := itemName(item)
		at := slices.IndexFunc(free, func(i int) bool { return name != nil && itemName(beforeItems[i]) == name })
		if at < 0 {
			patched = append(patched, item)
			continue
		}
		patched = append(patched, patchValue(raw[free[at]], beforeItems[free[at]], item))
		free = slices.Delete(free, at, at+1)
	}
	return patched
}

func itemName(item any) any {
	if fields, ok := item.(map[string]any); ok {
		return fields["name"]
	}
	return nil
}

// nameOverlaps adds the streams that already capture the subjects to a refusal for overlapping subjects, which names none.
func (c *Client) nameOverlaps(ctx context.Context, refusal error, name string, subjects []string) error {
	if apiErr, ok := errors.AsType[*errs.NATSAPIError](refusal); !ok || apiErr.ErrorCode != jsErrCodeSubjectsOverlap {
		return refusal
	}
	var owners []string
	for _, subject := range subjects {
		lister := c.jetStream.ListStreams(ctx, jetstream.WithStreamListSubject(subject))
		for info := range lister.Info() {
			if info == nil || info.Config.Name == name {
				continue
			}
			owner := fmt.Sprintf("%s (%s)", info.Config.Name, strings.Join(info.Config.Subjects, ", "))
			if !slices.Contains(owners, owner) {
				owners = append(owners, owner)
			}
		}
		if lister.Err() != nil {
			return refusal
		}
	}
	if len(owners) == 0 {
		return refusal
	}
	return &errs.NATSAPIError{
		Code:        400, //nolint:mnd // the HTTP-style code of the refusal
		ErrorCode:   jsErrCodeSubjectsOverlap,
		Description: "subjects overlap with " + strings.Join(owners, "; "),
	}
}
