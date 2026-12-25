// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package management

import (
	"context"
	"encoding/base64"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// ListKVBuckets lists all KeyValue buckets.
func (h *Handler) ListKVBuckets(
	ctx context.Context,
	req *connect.Request[managementpb.ListKVBucketsRequest],
) (*connect.Response[managementpb.ListKVBucketsResponse], error) {
	client, err := h.kv(ctx, req.Msg.GetConnectionId())
	if err != nil {
		return nil, err
	}
	buckets, err := client.ListKVBuckets(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.ListKVBucketsResponse{
		Buckets: *convert.Convert(buckets, &[]*natspb.KVBucketInfo{}, replicasMapping, protoCodecs),
	}), nil
}

// CreateKVBucket creates a new KeyValue bucket.
func (h *Handler) CreateKVBucket(
	ctx context.Context,
	req *connect.Request[managementpb.CreateKVBucketRequest],
) (*connect.Response[managementpb.CreateKVBucketResponse], error) {
	in := req.Msg
	cfg := in.GetConfig()

	cr := convert.Convert(cfg, &entities.KVBucketConfig{},
		protoCodecs,
		replicasMappingToEntity,
		convert.WithIgnoreFields("History"),
	)
	cr.History = uint8(cfg.GetHistory())

	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	bucket, err := client.CreateKVBucket(ctx, *cr)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.CreateKVBucketResponse{
		Bucket: convert.Convert(bucket, &natspb.KVBucketInfo{}, replicasMapping, protoCodecs),
	}), nil
}

// GetKVBucket gets information about a KeyValue bucket.
func (h *Handler) GetKVBucket(
	ctx context.Context,
	req *connect.Request[managementpb.GetKVBucketRequest],
) (*connect.Response[managementpb.GetKVBucketResponse], error) {
	in := req.Msg
	client, err := h.kv(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	info, err := client.GetKVBucket(ctx, in.GetBucket())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.GetKVBucketResponse{
		Bucket: convert.Convert(info, &natspb.KVBucketInfo{}, replicasMapping, protoCodecs),
	}), nil
}

// UpdateKVBucket changes the settings of a KeyValue bucket that the request names.
func (h *Handler) UpdateKVBucket(
	ctx context.Context,
	req *connect.Request[managementpb.UpdateKVBucketRequest],
) (*connect.Response[managementpb.UpdateKVBucketResponse], error) {
	in := req.Msg
	update := convert.Convert(in, &entities.KVBucketUpdateRequest{},
		protoCodecs,
		replicasMappingToEntity,
		convert.WithIgnoreFields("Metadata"),
	)
	update.Metadata = metadataPatch(in.Metadata)

	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	bucket, err := client.UpdateKVBucket(ctx, in.GetBucket(), *update)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.UpdateKVBucketResponse{
		Bucket: convert.Convert(bucket, &natspb.KVBucketInfo{}, replicasMapping, protoCodecs),
	}), nil
}

// PurgeKVBucket removes every key and revision of a KeyValue bucket.
func (h *Handler) PurgeKVBucket(
	ctx context.Context,
	req *connect.Request[managementpb.PurgeKVBucketRequest],
) (*connect.Response[managementpb.PurgeKVBucketResponse], error) {
	in := req.Msg
	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.PurgeKVBucket(ctx, in.GetBucket()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.PurgeKVBucketResponse{}), nil
}

// DeleteKVBucket deletes a KeyValue bucket.
func (h *Handler) DeleteKVBucket(
	ctx context.Context,
	req *connect.Request[managementpb.DeleteKVBucketRequest],
) (*connect.Response[managementpb.DeleteKVBucketResponse], error) {
	in := req.Msg
	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.DeleteKVBucket(ctx, in.GetBucket()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.DeleteKVBucketResponse{}), nil
}

// ListKVKeys lists the keys of a KeyValue bucket by name.
func (h *Handler) ListKVKeys(
	ctx context.Context,
	req *connect.Request[managementpb.ListKVKeysRequest],
) (*connect.Response[managementpb.ListKVKeysResponse], error) {
	in := req.Msg
	client, err := h.kv(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	list, err := client.ListKVKeys(ctx, in.GetBucket(), entities.KVKeysQuery{
		Filter:         in.GetFilter(),
		Contains:       in.GetContains(),
		IncludeDeleted: in.GetIncludeDeleted(),
		Limit:          int(in.GetLimit()),
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.ListKVKeysResponse{
		Keys: slices.To(list.Keys, func(k entities.KVKey) *natspb.KVKey {
			return &natspb.KVKey{Name: k.Name, Operation: k.Operation}
		}),
		Total:      uint64(list.Total), //nolint:gosec // a count
		Incomplete: list.Incomplete,
	}), nil
}

// GetKVKey gets a key from a KeyValue bucket, its value decoded when a mapping or detected type applies.
func (h *Handler) GetKVKey(
	ctx context.Context,
	req *connect.Request[managementpb.GetKVKeyRequest],
) (*connect.Response[managementpb.GetKVKeyResponse], error) {
	in := req.Msg
	client, err := h.kv(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	entry, err := client.GetKVKey(ctx, in.GetBucket(), in.GetKey())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.GetKVKeyResponse{
		Entry: kvEntryToProto(ctx, entry, h.codec.NewDecoder(ctx, h.settings.DetectsTypes(ctx))),
	}), nil
}

// GetKVKeyHistory returns the revision history for a key, oldest first.
func (h *Handler) GetKVKeyHistory(
	ctx context.Context,
	req *connect.Request[managementpb.GetKVKeyHistoryRequest],
) (*connect.Response[managementpb.GetKVKeyHistoryResponse], error) {
	in := req.Msg
	client, err := h.kv(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	entries, err := client.GetKVKeyHistory(ctx, in.GetBucket(), in.GetKey())
	if err != nil {
		return nil, err
	}
	decoder := h.codec.NewDecoder(ctx, h.settings.DetectsTypes(ctx))
	return connect.NewResponse(&managementpb.GetKVKeyHistoryResponse{
		Entries: slices.To(entries, func(e entities.KVEntry) *natspb.KVEntry {
			return kvEntryToProto(ctx, &e, decoder)
		}),
	}), nil
}

func kvEntryToProto(ctx context.Context, e *entities.KVEntry, decoder protosvc.Decoder) *natspb.KVEntry {
	pb := convert.Convert(e, &natspb.KVEntry{}, protoCodecs)
	data, err := base64.StdEncoding.DecodeString(e.Value)
	if err != nil || len(data) == 0 {
		return pb
	}
	pb.Decoded = pbconv.DecodeResultToProto(decoder.Decode(ctx, e.Subject(), data))
	return pb
}

// PutKVKey stores base64 bytes, or JSON encoded as a Protobuf message, under a key.
func (h *Handler) PutKVKey(
	ctx context.Context,
	req *connect.Request[managementpb.PutKVKeyRequest],
) (*connect.Response[managementpb.PutKVKeyResponse], error) {
	in := req.Msg
	value, err := h.kvValue(ctx, in)
	if err != nil {
		return nil, err
	}

	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	var revision uint64
	if ttl := in.GetTtl().AsDuration(); ttl > 0 || in.GetCreateOnly() {
		revision, err = client.CreateKVKey(ctx, in.GetBucket(), in.GetKey(), value, ttl)
	} else {
		revision, err = client.PutKVKey(ctx, in.GetBucket(), in.GetKey(), value, in.GetRevision())
	}
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.PutKVKeyResponse{Revision: revision}), nil
}

func (h *Handler) kvValue(ctx context.Context, in *managementpb.PutKVKeyRequest) ([]byte, error) {
	pv := in.GetProto()
	if pv == nil {
		value, err := base64.StdEncoding.DecodeString(in.GetValue())
		if err != nil {
			return nil, &errs.NATSValidationError{Description: "value must be base64-encoded", Cause: err}
		}
		return value, nil
	}
	value, err := h.codec.EncodeRaw(ctx, entities.CodecRequest{
		JSON:        []byte(pv.GetJson()),
		SourceID:    pv.GetSourceId(),
		MessageType: pv.GetMessageType(),
		Fingerprint: pv.GetFingerprint(),
		Framing:     pbconv.FramingFromProto(pv.GetFraming()),
	})
	if err != nil {
		return nil, &errs.ProtoEncodeError{Description: err.Error()}
	}
	return value, nil
}

// DeleteKVKey deletes a key from a KeyValue bucket.
func (h *Handler) DeleteKVKey(
	ctx context.Context,
	req *connect.Request[managementpb.DeleteKVKeyRequest],
) (*connect.Response[managementpb.DeleteKVKeyResponse], error) {
	in := req.Msg
	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.DeleteKVKey(ctx, in.GetBucket(), in.GetKey(), in.GetRevision()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.DeleteKVKeyResponse{}), nil
}

// PurgeKVKey purges all revisions of a key from a KeyValue bucket.
func (h *Handler) PurgeKVKey(
	ctx context.Context,
	req *connect.Request[managementpb.PurgeKVKeyRequest],
) (*connect.Response[managementpb.PurgeKVKeyResponse], error) {
	in := req.Msg
	client, err := h.kvManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.PurgeKVKey(ctx, in.GetBucket(), in.GetKey(), in.GetRevision()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.PurgeKVKeyResponse{}), nil
}
