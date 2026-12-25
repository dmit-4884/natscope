// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package management

import (
	"context"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// CreateStream creates a new JetStream stream.
func (h *Handler) CreateStream(
	ctx context.Context,
	req *connect.Request[managementpb.CreateStreamRequest],
) (*connect.Response[managementpb.CreateStreamResponse], error) {
	in := req.Msg
	cr := convert.Convert(in, &entities.StreamCreateRequest{},
		protoCodecs,
		convert.WithIgnoreFields("Mirror", "Sources"),
	)

	if in.GetMirror() != nil {
		mirror, err := protoStreamSourceToEntity(in.GetMirror())
		if err != nil {
			return nil, err
		}
		cr.Mirror = mirror
	}
	sources, err := protoStreamSourcesToEntity(in.GetSources())
	if err != nil {
		return nil, err
	}
	cr.Sources = sources

	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	stream, err := client.CreateStream(ctx, *cr)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.CreateStreamResponse{
		Stream: convert.Convert(stream, &natspb.StreamInfo{}, protoCodecs),
	}), nil
}

// UpdateStream updates an existing JetStream stream.
func (h *Handler) UpdateStream(
	ctx context.Context,
	req *connect.Request[managementpb.UpdateStreamRequest],
) (*connect.Response[managementpb.UpdateStreamResponse], error) {
	in := req.Msg
	// MaxConsumers/Discard/Compression map natively via converter's primitive
	// registry (matching numeric layout); no manual unwrapping.
	ur := convert.Convert(in, &entities.StreamUpdateRequest{},
		protoCodecs,
		convert.WithIgnoreFields("Subjects", "Sources", "Metadata"),
	)
	if in.Subjects != nil {
		ur.Subjects = new(in.GetSubjects().GetValues())
	}

	if in.Sources != nil {
		sources, err := protoStreamSourcesToEntity(in.GetSources().GetValues())
		if err != nil {
			return nil, err
		}
		ur.Sources = &sources
	}
	ur.Metadata = metadataPatch(in.Metadata)

	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	stream, err := client.UpdateStream(ctx, in.GetStreamName(), *ur)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.UpdateStreamResponse{
		Stream: convert.Convert(stream, &natspb.StreamInfo{}, protoCodecs),
	}), nil
}

// DeleteStream deletes a JetStream stream.
func (h *Handler) DeleteStream(
	ctx context.Context,
	req *connect.Request[managementpb.DeleteStreamRequest],
) (*connect.Response[managementpb.DeleteStreamResponse], error) {
	in := req.Msg
	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.DeleteStream(ctx, in.GetStreamName()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.DeleteStreamResponse{}), nil
}

// PurgeStream purges messages from a JetStream stream.
func (h *Handler) PurgeStream(
	ctx context.Context,
	req *connect.Request[managementpb.PurgeStreamRequest],
) (*connect.Response[managementpb.PurgeStreamResponse], error) {
	in := req.Msg
	pr := *convert.Convert(in, &entities.StreamPurgeRequest{})
	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	purged, err := client.PurgeStream(ctx, in.GetStreamName(), pr)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.PurgeStreamResponse{Purged: purged}), nil
}

// CountPurge counts what a purge would remove.
func (h *Handler) CountPurge(
	ctx context.Context,
	req *connect.Request[managementpb.CountPurgeRequest],
) (*connect.Response[managementpb.CountPurgeResponse], error) {
	in := req.Msg
	client, err := h.streams(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	messages, err := client.CountPurge(ctx, in.GetStreamName(), *convert.Convert(in, &entities.StreamPurgeRequest{}))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.CountPurgeResponse{Messages: messages}), nil
}

// CountOverLimits counts the stored messages new limits would remove.
func (h *Handler) CountOverLimits(
	ctx context.Context,
	req *connect.Request[managementpb.CountOverLimitsRequest],
) (*connect.Response[managementpb.CountOverLimitsResponse], error) {
	in := req.Msg
	limits := convert.Convert(in, &entities.StreamLimits{}, protoCodecs)
	client, err := h.streams(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	over, err := client.CountOverLimits(ctx, in.GetStreamName(), *limits)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(convert.Convert(over, &managementpb.CountOverLimitsResponse{})), nil
}

// SealStream seals a JetStream stream (makes it read-only).
func (h *Handler) SealStream(
	ctx context.Context,
	req *connect.Request[managementpb.SealStreamRequest],
) (*connect.Response[managementpb.SealStreamResponse], error) {
	in := req.Msg
	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	stream, err := client.SealStream(ctx, in.GetStreamName())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.SealStreamResponse{
		Stream: convert.Convert(stream, &natspb.StreamInfo{}, protoCodecs),
	}), nil
}

// DeleteMessage deletes a single message from a stream by sequence number.
func (h *Handler) DeleteMessage(
	ctx context.Context,
	req *connect.Request[managementpb.DeleteMessageRequest],
) (*connect.Response[managementpb.DeleteMessageResponse], error) {
	in := req.Msg
	client, err := h.streamManager(ctx, in.GetConnectionId())
	if err != nil {
		return nil, err
	}
	if err := client.DeleteMessage(ctx, in.GetStreamName(), in.GetSequence(), in.GetSecure()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&managementpb.DeleteMessageResponse{}), nil
}
