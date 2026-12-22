// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/convcodecs"
)

// srcDestToEntity maps jetstream Source/Destination onto entity Src/Dest.
var srcDestToEntity = convert.WithFieldMappings(map[string]string{
	"Source":      "Src",
	"Destination": "Dest",
})

// srcDestToJetStream maps entity Src/Dest onto jetstream Source/Destination.
var srcDestToJetStream = convert.WithFieldMappings(map[string]string{
	"Src":  "Source",
	"Dest": "Destination",
})

// streamConvertOpts maps jetstream.StreamInfo → entities.StreamInfo. TimeStamp is set by toStreamInfo.
// RePublish is converted separately: its Src/Dest mapping would also hit SubjectTransformConfig.
var streamConvertOpts = []convert.Option{
	convert.WithIgnoreFields("TimeStamp"),
}

// consumerConvertOpts ignores time fields the converter can't bridge, so
// Created/TimeStamp/OptStartTime are handled explicitly, and renames the
// sequence Last onto LastActive.
var consumerConvertOpts = []convert.Option{
	convert.WithIgnoreFields("OptStartTime", "Created", "TimeStamp"),
	convert.WithFieldMappings(map[string]string{"Last": "LastActive"}),
}

// toStreamInfo converts info and sets TimeStamp and Republish (see streamConvertOpts); lists use it as is, so the
// server's JSON is left out of them.
func toStreamInfo(info *jetstream.StreamInfo) *entities.StreamInfo {
	result := convert.Convert(info, &entities.StreamInfo{}, streamConvertOpts...)
	if info.Config.RePublish != nil {
		result.Config.Republish = convert.Convert(info.Config.RePublish, &entities.StreamRePublish{}, srcDestToEntity)
	}
	result.TimeStamp = new(time.Now().UTC())
	return result
}

// toStreamDetail is toStreamInfo plus the server's JSON in Raw, for reads of a single stream.
func toStreamDetail(info *jetstream.StreamInfo) *entities.StreamInfo {
	result := toStreamInfo(info)
	rawJSON, _ := json.Marshal(info) //nolint:errcheck // jetstream.StreamInfo marshals deterministically
	result.Raw = string(rawJSON)
	return result
}

func toJetStreamStreamConfig(config entities.StreamCreateRequest) *jetstream.StreamConfig {
	jsConfig := convert.Convert(config, &jetstream.StreamConfig{}, srcDestToJetStream, convert.WithIgnoreFields("Mirror", "Sources"))
	if config.Mirror != nil {
		jsConfig.Mirror = toStreamSource(config.Mirror)
	}
	jsConfig.Sources = slices.To(config.Sources, toStreamSource)
	return jsConfig
}

// toStreamSource converts the reference to a source or mirrored stream. Its start time goes out in UTC, because the end
// of the year 9999 is past what JSON holds in a time zone ahead of it.
func toStreamSource(src *entities.StreamSource) *jetstream.StreamSource {
	result := convert.Convert(src, &jetstream.StreamSource{})
	if result.OptStartTime != nil {
		result.OptStartTime = new(result.OptStartTime.UTC())
	}
	return result
}

func toJetStreamConsumerConfig(config entities.ConsumerCreateRequest) (*jetstream.ConsumerConfig, error) {
	jsConfig := convert.Convert(config, &jetstream.ConsumerConfig{},
		convert.WithIgnoreFields("OptStartTime"),
	)
	if !config.Ephemeral {
		jsConfig.Durable = jsConfig.Name
	}

	if config.OptStartTime != "" {
		startTime, err := time.Parse(time.RFC3339, config.OptStartTime)
		if err != nil {
			return nil, &errs.NATSValidationError{
				Description: fmt.Sprintf("invalid opt_start_time %q: must be RFC3339", config.OptStartTime),
				Cause:       err,
			}
		}
		jsConfig.OptStartTime = &startTime
	}

	return jsConfig, nil
}

// toConsumerInfo uses a caller-supplied Stream since the SDK doesn't always carry
// the parent stream name.
func toConsumerInfo(info *jetstream.ConsumerInfo, streamName string) *entities.ConsumerInfo {
	result := convert.Convert(info, &entities.ConsumerInfo{}, consumerConvertOpts...)
	rawJSON, _ := json.Marshal(info) //nolint:errcheck // jetstream.ConsumerInfo marshals deterministically
	result.Raw = string(rawJSON)
	result.Stream = streamName
	result.Created = new(info.Created)
	result.TimeStamp = new(info.TimeStamp)
	if info.Config.OptStartTime != nil && result.Config != nil {
		result.Config.OptStartTime = info.Config.OptStartTime.Format(time.RFC3339Nano)
	}
	if info.Paused && info.Config.PauseUntil != nil {
		result.PauseUntil = new(*info.Config.PauseUntil)
	}
	return result
}

// rawMessageOpts maps jetstream.RawStreamMsg → entities.Message. IgnoreZeroValues
// preserves nil-header→nil-map; DataSize/ContentType set explicitly.
var rawMessageOpts = []convert.Option{
	convert.WithCodecs(
		convcodecs.BytesBase64,
		convcodecs.StringSliceJoin,
	),
	convert.WithFieldMappings(map[string]string{
		"Time":   "Timestamp",
		"Data":   "DataBase64",
		"Header": "Headers",
	}),
	convert.WithValueMode(convert.IgnoreZeroValues),
}

// toMessage derives DataSize and ContentType from msg.Data.
func toMessage(msg *jetstream.RawStreamMsg) *entities.Message {
	result := convert.Convert(msg, &entities.Message{}, rawMessageOpts...)
	result.DataSize = len(msg.Data)
	result.ContentType = entities.DetectContentType(msg.Data)
	if len(msg.Header) > 0 {
		result.HeaderValues = msg.Header
	}
	return result
}
