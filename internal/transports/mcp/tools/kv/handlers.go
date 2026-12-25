// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package kv

import (
	"context"
	"encoding/base64"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

func (t *Toolset) listBuckets(ctx context.Context, _ *mcp.CallToolRequest, in mcptransport.ConnectionArg) (*mcp.CallToolResult, listBucketsOutput, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, listBucketsOutput{}, err
	}
	client, err := t.kv(ctx, connID)
	if err != nil {
		return nil, listBucketsOutput{}, err
	}
	buckets, err := client.ListKVBuckets(ctx)
	if err != nil {
		return nil, listBucketsOutput{}, err
	}
	return nil, listBucketsOutput{Buckets: mcptransport.Items(slices.To(buckets, func(b entities.KVBucketInfo) bucketView {
		return *convert.Convert(&b, &bucketView{}, mcptransport.ViewCodecs)
	}))}, nil
}

func (t *Toolset) listKeys(ctx context.Context, _ *mcp.CallToolRequest, in listKeysInput) (*mcp.CallToolResult, listKeysOutput, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, listKeysOutput{}, err
	}
	client, err := t.kv(ctx, connID)
	if err != nil {
		return nil, listKeysOutput{}, err
	}
	list, err := client.ListKVKeys(ctx, in.Bucket, entities.KVKeysQuery{
		Filter: in.Pattern,
		Limit:  mcptransport.Limit(in.Limit, defaultKeysLimit, maxKeysLimit),
	})
	if err != nil {
		return nil, listKeysOutput{}, err
	}
	return nil, listKeysOutput{
		Keys:      mcptransport.Items(slices.To(list.Keys, func(k entities.KVKey) string { return k.Name })),
		Truncated: list.Incomplete || list.Total > len(list.Keys),
	}, nil
}

func newEntryView(e *entities.KVEntry, limit int, r *entities.DecodeResult) entryView {
	v := convert.Convert(e, &entryView{}, mcptransport.ViewCodecs, convert.WithIgnoreFields("Value"))
	v.Decoding = mcptransport.NewDecoding(r)
	if len(v.Decoded) > limit {
		v.Decoded = nil
	} else if v.Complete() {
		return *v
	}
	v.Value, v.Truncated = mcptransport.NewBodyFromBase64(e.Value, limit, false)
	return *v
}

func decodeEntry(ctx context.Context, e *entities.KVEntry, decoder protosvc.Decoder) *entities.DecodeResult {
	data, err := base64.StdEncoding.DecodeString(e.Value)
	if err != nil || len(data) == 0 {
		return nil
	}
	return decoder.Decode(ctx, e.Subject(), data)
}

func (t *Toolset) getEntry(ctx context.Context, _ *mcp.CallToolRequest, in keyInput) (*mcp.CallToolResult, entryView, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, entryView{}, err
	}
	client, err := t.kv(ctx, connID)
	if err != nil {
		return nil, entryView{}, err
	}
	entry, err := client.GetKVKey(ctx, in.Bucket, in.Key)
	if err != nil {
		return nil, entryView{}, err
	}
	limit := mcptransport.Limit(in.MaxValueBytes, defaultValueBytes, maxValueBytes)
	return nil, newEntryView(entry, limit, decodeEntry(ctx, entry, t.codec.NewDecoder(ctx, t.settings.DetectsTypes(ctx)))), nil
}

func (t *Toolset) getHistory(ctx context.Context, _ *mcp.CallToolRequest, in historyInput) (*mcp.CallToolResult, historyOutput, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, historyOutput{}, err
	}
	client, err := t.kv(ctx, connID)
	if err != nil {
		return nil, historyOutput{}, err
	}
	entries, err := client.GetKVKeyHistory(ctx, in.Bucket, in.Key)
	if err != nil {
		return nil, historyOutput{}, err
	}
	limit := mcptransport.Limit(in.MaxValueBytes, defaultValueBytes, maxValueBytes)
	count := min(len(entries), mcptransport.Limit(in.Limit, defaultHistoryLimit, maxHistoryLimit))
	out := historyOutput{Entries: make([]entryView, 0, count), Total: len(entries)}
	decoder := t.codec.NewDecoder(ctx, t.settings.DetectsTypes(ctx))
	for i := len(entries) - 1; i >= len(entries)-count; i-- {
		out.Entries = append(out.Entries, newEntryView(&entries[i], limit, decodeEntry(ctx, &entries[i], decoder)))
	}
	return nil, out, nil
}
