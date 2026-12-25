// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsclient

import (
	"context"
	"io"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// readOnlyClient serves reads from the wrapped client and refuses every write
// with [errs.ErrConnectionReadOnly]. Only the read-only interfaces are
// embedded, so a method added to a writing one does not compile
// until it is refused here.
type readOnlyClient struct {
	ConnectionInfo
	StreamReader
	Subscriber
	ServiceDiscoverer
	StatsReader
	ObjectReader
	KVReader
}

var _ Client = (*readOnlyClient)(nil)

// IsReadOnly reports whether c refuses every write because its connection is read-only.
func IsReadOnly(c Client) bool {
	_, ok := c.(*readOnlyClient)
	return ok
}

func newReadOnlyClient(c Client) *readOnlyClient {
	return &readOnlyClient{
		ConnectionInfo:    c,
		StreamReader:      c,
		Subscriber:        c,
		ServiceDiscoverer: c,
		StatsReader:       c,
		ObjectReader:      c,
		KVReader:          c,
	}
}

func (r *readOnlyClient) CreateStream(context.Context, entities.StreamCreateRequest) (*entities.StreamInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) UpdateStream(context.Context, string, entities.StreamUpdateRequest) (*entities.StreamInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteStream(context.Context, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PurgeStream(context.Context, string, entities.StreamPurgeRequest) (uint64, error) {
	return 0, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) SealStream(context.Context, string) (*entities.StreamInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteMessage(context.Context, string, uint64, bool) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) CreateConsumer(context.Context, string, entities.ConsumerCreateRequest) (*entities.ConsumerInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) UpdateConsumer(context.Context, string, string, entities.ConsumerUpdateRequest) (*entities.ConsumerInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteConsumer(context.Context, string, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PauseConsumer(context.Context, string, string, string) (*entities.ConsumerPauseResponse, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) ResumeConsumer(context.Context, string, string) (*entities.ConsumerPauseResponse, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) ResetConsumer(context.Context, string, string, *uint64) (*entities.ConsumerResetResponse, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) UnpinConsumer(context.Context, string, string, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) Publish(context.Context, string, []byte, map[string][]string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PublishToStream(context.Context, string, []byte, map[string][]string) (*entities.PubAck, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) Request(context.Context, string, []byte, map[string][]string) (*entities.Reply, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) CreateKVBucket(context.Context, entities.KVBucketConfig) (*entities.KVBucketInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) UpdateKVBucket(context.Context, string, entities.KVBucketUpdateRequest) (*entities.KVBucketInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PurgeKVBucket(context.Context, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteKVBucket(context.Context, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PutKVKey(context.Context, string, string, []byte, uint64) (uint64, error) {
	return 0, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) CreateKVKey(context.Context, string, string, []byte, time.Duration) (uint64, error) {
	return 0, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteKVKey(context.Context, string, string, uint64) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PurgeKVKey(context.Context, string, string, uint64) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) CreateObjectBucket(context.Context, entities.ObjectBucketConfig) (*entities.ObjectBucketInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteObjectBucket(context.Context, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) PutObjectStream(context.Context, string, entities.ObjectMeta, io.Reader, int64) (*entities.ObjectInfo, error) {
	return nil, errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) DeleteObject(context.Context, string, string) error {
	return errs.ErrConnectionReadOnly
}

func (r *readOnlyClient) SealObjectBucket(context.Context, string) error {
	return errs.ErrConnectionReadOnly
}
