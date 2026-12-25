// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package publish

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"

	historysvc "github.com/dmit-4884/natscope/internal/services/history"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

// --- Mock services ---
// Each mock embeds the interface as a nil field; unused methods panic if called.

type mockProtoService struct {
	protosvc.Codec
	encodeRawFn func(ctx context.Context, req entities.CodecRequest) ([]byte, error)
}

func (m *mockProtoService) EncodeRaw(ctx context.Context, req entities.CodecRequest) ([]byte, error) {
	return m.encodeRawFn(ctx, req)
}

type mockNATSService struct {
	natssvc.ConnectionManager
	publishFn     func(ctx context.Context, connID, subject string, data []byte, headers map[string][]string) (*entities.PubAck, error)
	corePublishFn func(ctx context.Context, connID, subject string, data []byte, headers map[string][]string) error
	requestFn     func(ctx context.Context, connID, subject string, data []byte, headers map[string][]string) (*entities.Reply, error)
	clientErr     error
	writableErr   error
}

func (m *mockNATSService) EnsureWritable(context.Context, string) error {
	return m.writableErr
}

func (m *mockNATSService) publisher(_ context.Context, connID string) (natsclient.Publisher, error) {
	if m.clientErr != nil {
		return nil, m.clientErr
	}
	return &mockClient{m, connID}, nil
}

func (m *mockNATSService) requester(_ context.Context, connID string) (natsclient.Requester, error) {
	return &mockClient{m, connID}, nil
}

// mockClient hands the calls to the functions of the mock along with the connection it is for.
type mockClient struct {
	*mockNATSService
	connID string
}

func (c *mockClient) URL() string { return "" }

func (c *mockClient) Publish(ctx context.Context, subject string, data []byte, headers map[string][]string) error {
	return c.corePublishFn(ctx, c.connID, subject, data, headers)
}

func (c *mockClient) PublishToStream(ctx context.Context, subject string, data []byte, headers map[string][]string) (*entities.PubAck, error) {
	return c.publishFn(ctx, c.connID, subject, data, headers)
}

func (c *mockClient) Request(ctx context.Context, subject string, data []byte, headers map[string][]string) (*entities.Reply, error) {
	return c.requestFn(ctx, c.connID, subject, data, headers)
}

type recordedHistory struct {
	mu     sync.Mutex
	last   *entities.PublishHistoryCreate
	called int
	err    error
}

type mockHistoryService struct {
	historysvc.Service
	rec *recordedHistory
}

func (m *mockHistoryService) Record(ctx context.Context, in *entities.PublishHistoryCreate) (*entities.PublishHistory, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	m.rec.mu.Lock()
	defer m.rec.mu.Unlock()
	m.rec.last = in
	m.rec.called++
	if m.rec.err != nil {
		return nil, m.rec.err
	}
	return entities.PublishHistoryNew(), nil
}

type mockSettingsService struct {
	settingssvc.Service
	settings entities.UserSettings
}

func (m *mockSettingsService) Get(_ context.Context) (*entities.UserSettings, error) {
	return &m.settings, nil
}

type mockMappingsService struct {
	mappingssvc.Service
	mappings entities.SubjectMappings
}

func (m *mockMappingsService) Resolver(context.Context) *natssubject.MappingResolver {
	return natssubject.NewMappingResolver(m.mappings)
}

// --- Tests ---

func TestPublish_RawJSON(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, subject string, data []byte, _ map[string][]string) (*entities.PubAck, error) {
			assert.Equal(t, "orders.created", subject)
			assert.Equal(t, []byte(`{"id":1}`), data, "raw JSON bytes should be passed through")
			return &entities.PubAck{Stream: "ORDERS", Sequence: 42}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "conn-1",
		Subject:      "orders.created",
		Data:         `{"id":1}`,
	})

	require.NoError(t, err)
	require.Nil(t, resp.Error)
	assert.Equal(t, "ORDERS", resp.Stream)
	assert.Equal(t, uint64(42), resp.Sequence)

	hist.mu.Lock()
	defer hist.mu.Unlock()
	require.Equal(t, 1, hist.called)
	require.NotNil(t, hist.last)
	assert.Equal(t, entities.EncodingTypeJSON, hist.last.EncodingType)
	assert.True(t, hist.last.Success)
	require.NotNil(t, hist.last.Sequence)
	assert.Equal(t, uint64(42), *hist.last.Sequence)
}

func TestPublish_ClientHasGoneButHistoryKeepsTheMessage(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(context.Context, string, string, []byte, map[string][]string) (*entities.PubAck, error) {
			cancel()
			return &entities.PubAck{Stream: "ORDERS", Sequence: 42}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(ctx, &entities.PublishRequest{ConnectionID: "conn-1", Subject: "orders.created", Data: `{"id":1}`})

	require.NoError(t, err)
	assert.Equal(t, 1, hist.called)
}

func TestPublish_CoreGoesOverCoreNATSWithoutHistory(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	var gotSubject string
	var gotData []byte
	var gotHeaders map[string][]string
	natsm := &mockNATSService{
		corePublishFn: func(_ context.Context, _, subject string, data []byte, headers map[string][]string) error {
			gotSubject, gotData, gotHeaders = subject, data, headers
			return nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "conn-1",
		Subject:      "_INBOX.reply",
		Headers:      map[string][]string{"X-Trace": {"t"}},
		Core:         true,
	})

	require.NoError(t, err)
	require.Nil(t, resp.Error)
	assert.Empty(t, resp.Stream)
	assert.Equal(t, "_INBOX.reply", gotSubject)
	assert.Empty(t, gotData, "a core publish may carry no body")
	assert.Equal(t, map[string][]string{"X-Trace": {"t"}}, gotHeaders)
	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Zero(t, hist.called, "ad hoc core publishes stay out of the stream publish history")
}

func TestPublish_CoreDeniedIsASoftFailure(t *testing.T) {
	t.Parallel()

	natsm := &mockNATSService{
		corePublishFn: func(context.Context, string, string, []byte, map[string][]string) error {
			return &errs.NATSPermissionError{Operation: errs.PermissionOperationPublish, Subject: "secret.op"}
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "conn-1", Subject: "secret.op", Data: "x", Core: true})

	require.NoError(t, err)
	require.NotNil(t, resp.Error)
	assert.Equal(t, `no permission to publish to "secret.op"`, *resp.Error)
	assert.Equal(t, &entities.AccessCheck{
		Status:    entities.AccessDenied,
		Operation: errs.PermissionOperationPublish,
		Subject:   "secret.op",
	}, resp.Access, "a refused publish names the missing permission")
}

func TestPublish_FailureTexts(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		err  error
		want string
	}{
		"a timeout leaves the outcome open": {
			err:  errors.Join(errs.ErrNATSTimeout, context.DeadlineExceeded),
			want: "NATS did not confirm the message in time. The stream may still have stored it, so check before you publish it again.",
		},
		"joined errors stay on one line": {
			err:  errors.Join(errors.New("nats: no space left"), errors.New("broken pipe")),
			want: "nats: no space left: broken pipe",
		},
		"a lost connection leaves the outcome open": {
			err:  errors.Join(errs.ErrNATSConnectionClosed, errors.New("broken pipe")),
			want: "The connection to NATS is down. If it broke after the message left, the stream may have stored it, so check before you publish it again.",
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			natsm := &mockNATSService{
				publishFn: func(context.Context, string, string, []byte, map[string][]string) (*entities.PubAck, error) {
					return nil, tt.err
				},
			}
			s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{}, &mockMappingsService{})

			resp, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "conn-1", Subject: "orders.new", Data: "x"})

			require.NoError(t, err)
			assert.Equal(t, &tt.want, resp.Error)
		})
	}
}

func TestPublish_CounterIncrement(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, data []byte, headers map[string][]string) (*entities.PubAck, error) {
			assert.Empty(t, data, "a counter increment carries no body")
			assert.Equal(t, []string{"+5"}, headers["Nats-Incr"])
			return &entities.PubAck{Stream: "HITS", Sequence: 3, Value: "12"}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "conn-1",
		Subject:      "hits.page",
		Headers:      map[string][]string{"Nats-Incr": {"+5"}},
	})

	require.NoError(t, err)
	require.Nil(t, resp.Error)
	require.NotNil(t, resp.CounterValue)
	assert.Equal(t, "12", *resp.CounterValue)
}

func TestPublish_NoCounterValueForPlainMessages(t *testing.T) {
	t.Parallel()

	natsm := &mockNATSService{
		publishFn: func(context.Context, string, string, []byte, map[string][]string) (*entities.PubAck, error) {
			return &entities.PubAck{Stream: "ORDERS", Sequence: 1}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "conn-1", Subject: "orders.x", Data: `{}`})

	require.NoError(t, err)
	assert.Nil(t, resp.CounterValue)
}

func TestPublish_ProtoEncoded(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	encoded := []byte{0x08, 0x01}
	proto := &mockProtoService{
		encodeRawFn: func(_ context.Context, req entities.CodecRequest) ([]byte, error) {
			assert.Equal(t, "api.v1.Order", req.MessageType)
			assert.Equal(t, "src-1", req.SourceID)
			var v map[string]any
			require.NoError(t, json.Unmarshal(req.JSON, &v))
			return encoded, nil
		},
	}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, data []byte, _ map[string][]string) (*entities.PubAck, error) {
			assert.Equal(t, encoded, data, "encoded protobuf bytes should be published")
			return &entities.PubAck{Stream: "ORDERS", Sequence: 7}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, proto, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	msgType := "api.v1.Order"
	sourceID := "src-1"
	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1",
		Subject:      "orders.created",
		Data:         `{"id":1}`,
		MessageType:  &msgType,
		SourceID:     &sourceID,
	})

	require.NoError(t, err)
	require.Nil(t, resp.Error)

	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Equal(t, entities.EncodingTypeProtobuf, hist.last.EncodingType)
	assert.Equal(t, "api.v1.Order", hist.last.MessageType)
	assert.Equal(t, len(encoded), hist.last.PayloadSize, "history must record the encoded payload size, not the JSON source length")
}

func TestPublish_EncodeError(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	encErr := errors.New("bad json")
	proto := &mockProtoService{
		encodeRawFn: func(_ context.Context, _ entities.CodecRequest) ([]byte, error) { return nil, encErr },
	}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			t.Fatal("nats.PublishToStream should not be called on encode error")
			return nil, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, proto, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	msgType := "api.v1.Bad"
	sourceID := "src-1"
	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "not json", MessageType: &msgType, SourceID: &sourceID,
	})

	require.NoError(t, err) // soft failure — Error in body, not transport error
	require.NotNil(t, resp.Error)
	assert.Contains(t, *resp.Error, "bad json")

	hist.mu.Lock()
	defer hist.mu.Unlock()
	require.Equal(t, 1, hist.called, "encode failures must be recorded to history, same as publish failures")
	require.NotNil(t, hist.last)
	assert.False(t, hist.last.Success)
	require.NotNil(t, hist.last.Error)
	assert.Contains(t, *hist.last.Error, "bad json")
}

func TestPublish_CoreEncodeErrorKeepsNoHistory(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	proto := &mockProtoService{
		encodeRawFn: func(_ context.Context, _ entities.CodecRequest) ([]byte, error) { return nil, errors.New("bad json") },
	}
	s := New(&mockNATSService{}, (&mockNATSService{}).publisher, nil, proto, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	msgType := "api.v1.Bad"
	sourceID := "src-1"
	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "not json", MessageType: &msgType, SourceID: &sourceID, Core: true,
	})

	require.NoError(t, err)
	require.NotNil(t, resp.Error)
	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Zero(t, hist.called, "a core publish stays out of the stream publish history, failed or not")
}

func TestPublish_PublishError_RecordedAsFailure(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			return nil, errors.New("stream not found")
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "{}",
	})

	require.NoError(t, err)
	require.NotNil(t, resp.Error)
	assert.Contains(t, *resp.Error, "stream not found")

	hist.mu.Lock()
	defer hist.mu.Unlock()
	require.Equal(t, 1, hist.called, "publish failure must still be recorded to history")
	require.NotNil(t, hist.last)
	assert.False(t, hist.last.Success)
	require.NotNil(t, hist.last.Error)
	assert.Contains(t, *hist.last.Error, "stream not found")
}

func TestPublish_HistoryRecordFailureDoesNotPropagate(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{err: errors.New("disk full")}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			return &entities.PubAck{Stream: "S", Sequence: 1}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "{}",
	})

	require.NoError(t, err, "history failure must not bubble up to the caller")
	assert.Nil(t, resp.Error)
	assert.Equal(t, "S", resp.Stream)
	require.ErrorContains(t, resp.HistoryErr, "disk full", "the caller learns what the history lacks")
}

func TestPublish_RespectsCustomTimeoutFromSettings(t *testing.T) {
	t.Parallel()

	called := make(chan struct{})
	natsm := &mockNATSService{
		publishFn: func(ctx context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			deadline, ok := ctx.Deadline()
			require.True(t, ok, "publish must be called with a deadline")
			require.NotNil(t, deadline)
			close(called)
			return &entities.PubAck{Stream: "S", Sequence: 1}, nil
		},
	}
	timeoutSec := int32(7)
	settings := entities.UserSettings{Publish: &entities.PublishSettings{PublishTimeoutSec: &timeoutSec}}

	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{settings: settings}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "{}",
	})
	require.NoError(t, err)
	<-called
}

func TestPublish_MissingSourceIDForMessageType(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			t.Fatal("nats.PublishToStream should not be called when validation fails up-front")
			return nil, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	msgType := "api.v1.Order"
	resp, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "x", Data: "{}", MessageType: &msgType,
	})
	require.NoError(t, err)
	require.NotNil(t, resp.Error)
	assert.Contains(t, *resp.Error, "choose the proto source")

	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Equal(t, 1, hist.called, "a rejected publish attempt must still be recorded to history")
}

// TestPublish_RejectsWildcardSubject checks that a wildcard subject fails as a transport error.
func TestPublish_RejectsWildcardSubject(t *testing.T) {
	t.Parallel()

	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			t.Fatal("nats.PublishToStream should not be called for an invalid subject")
			return nil, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "orders.*", Data: "{}",
	})
	require.Error(t, err, "a wildcard subject must be a transport error, not a soft failure")
}

// TestPublish_RejectsInvalidHeaderName checks that an invalid header name is rejected before publishing.
func TestPublish_RejectsInvalidHeaderName(t *testing.T) {
	t.Parallel()

	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			t.Fatal("nats.PublishToStream should not be called for an invalid header name")
			return nil, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: &recordedHistory{}}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "c1", Subject: "orders.created", Data: "{}",
		Headers: map[string][]string{"Bad Key": {"v"}},
	})
	require.Error(t, err, "an invalid header name must be a transport error, not a silently incomplete publish")
}

// TestPublish_SkipsHistoryForUnknownConnection checks that a publish to an unknown connection id isn't recorded.
func TestPublish_SkipsHistoryForUnknownConnection(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	proto := &mockProtoService{
		encodeRawFn: func(context.Context, entities.CodecRequest) ([]byte, error) { return nil, errors.New("bad json") },
	}
	natsm := &mockNATSService{clientErr: errs.ErrSavedConnectionNotFound}
	s := New(natsm, natsm.publisher, natsm.requester, proto, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "not-a-connection", Subject: "orders.created", Data: "{}", MessageType: new("api.v1.Order"), SourceID: new("src-1"),
	})
	require.NoError(t, err)

	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Equal(t, 0, hist.called, "no history row should be written for an unknown connection id")
}

func TestPublish_HistoryKeepsTextEncodingHeadersAndDuplicate(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	natsm := &mockNATSService{
		publishFn: func(_ context.Context, _, _ string, _ []byte, _ map[string][]string) (*entities.PubAck, error) {
			return &entities.PubAck{Stream: "ORDERS", Sequence: 7, Duplicate: true}, nil
		},
	}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{
		ConnectionID: "conn-1",
		Subject:      "orders.created",
		Data:         "plain text",
		Headers:      map[string][]string{"Nats-Msg-Id": {"m-1"}},
	})
	require.NoError(t, err)

	hist.mu.Lock()
	defer hist.mu.Unlock()
	require.NotNil(t, hist.last)
	assert.Equal(t, entities.EncodingTypeText, hist.last.EncodingType)
	assert.True(t, hist.last.Duplicate)
	assert.Equal(t, map[string][]string{"Nats-Msg-Id": {"m-1"}}, hist.last.Headers)
}

func TestPublish_ReadOnlyIsRefusedBeforeEncoding(t *testing.T) {
	t.Parallel()

	hist := &recordedHistory{}
	proto := &mockProtoService{
		encodeRawFn: func(context.Context, entities.CodecRequest) ([]byte, error) {
			t.Error("a payload for a read-only connection was encoded")
			return nil, errors.New("bad json")
		},
	}
	natsm := &mockNATSService{writableErr: errs.ErrConnectionReadOnly}
	s := New(natsm, natsm.publisher, natsm.requester, proto, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})
	msgType, sourceID := "api.v1.Order", "src-1"
	req := entities.PublishRequest{ConnectionID: "c1", Subject: "orders.new", Data: "{}", MessageType: &msgType, SourceID: &sourceID}

	_, err := s.Publish(t.Context(), &req)
	require.ErrorIs(t, err, errs.ErrConnectionReadOnly)
	_, err = s.Request(t.Context(), &entities.RequestMessage{PublishRequest: req})
	require.ErrorIs(t, err, errs.ErrConnectionReadOnly)

	hist.mu.Lock()
	defer hist.mu.Unlock()
	assert.Zero(t, hist.called, "a refused publish leaves no history")
}

func TestPublish_NamesTheStreamItIsMeantFor(t *testing.T) {
	t.Parallel()
	publish := func(t *testing.T, headers map[string][]string) (map[string][]string, *entities.PublishHistoryCreate) {
		t.Helper()
		var sent map[string][]string
		hist := &recordedHistory{}
		natsm := &mockNATSService{
			publishFn: func(_ context.Context, _, _ string, _ []byte, headers map[string][]string) (*entities.PubAck, error) {
				sent = headers
				return nil, errors.New("maximum message size exceeded")
			},
		}
		s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})
		result, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "c", Subject: "orders.a", Stream: "ORDERS", Headers: headers})
		require.NoError(t, err)
		require.NotNil(t, result.Error)
		return sent, hist.last
	}

	sent, recorded := publish(t, map[string][]string{"K": {"v"}})
	assert.Equal(t, map[string][]string{"K": {"v"}, "Nats-Expected-Stream": {"ORDERS"}}, sent)
	assert.Equal(t, "ORDERS", recorded.Stream, "a failed publish is found under its stream")
	assert.Equal(t, map[string][]string{"K": {"v"}}, recorded.Headers, "the history has the headers of the user")

	sent, _ = publish(t, map[string][]string{"Nats-Incr": {"+5"}})
	assert.Equal(t, map[string][]string{"Nats-Incr": {"+5"}}, sent, "NATS refuses an increment with it")

	sent, _ = publish(t, map[string][]string{"Nats-Expected-Stream": {"OTHER"}})
	assert.Equal(t, map[string][]string{"Nats-Expected-Stream": {"OTHER"}}, sent)
}

func TestPublish_ToAStreamWithoutAcksIsRecordedAsSent(t *testing.T) {
	t.Parallel()
	hist := &recordedHistory{}
	natsm := &mockNATSService{corePublishFn: func(context.Context, string, string, []byte, map[string][]string) error { return nil }}
	s := New(natsm, natsm.publisher, natsm.requester, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	result, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "c", Subject: "hello.a", Stream: "HELLO", Core: true})

	require.NoError(t, err)
	assert.Nil(t, result.Error)
	assert.Equal(t, "HELLO", result.Stream)
	require.Equal(t, 1, hist.called)
	assert.True(t, hist.last.Success)
	assert.Equal(t, "HELLO", hist.last.Stream)
	assert.Nil(t, hist.last.Sequence)
}

func TestPublish_RefusesAMessageForAnOlderMapping(t *testing.T) {
	t.Parallel()
	mapped := func(change func(*entities.SubjectMapping)) *mockMappingsService {
		return &mockMappingsService{mappings: entities.SubjectMappings{entities.SubjectMappingNew(func(m *entities.SubjectMapping) {
			m.Pattern, m.MessageType, m.SourceID = "billing.*", "billing.v1.Bill", "src"
			change(m)
		})}}
	}
	request := func() *entities.PublishRequest {
		return &entities.PublishRequest{ConnectionID: "c", Subject: "billing.1", MessageType: new("billing.v1.Bill"), SourceID: new("src"), FromMapping: true}
	}
	same := func(*entities.SubjectMapping) {}

	for name, tc := range map[string]struct {
		mappings *mockMappingsService
		request  *entities.PublishRequest
		changed  bool
	}{
		"the same mapping":               {mapped(same), request(), false},
		"another framing":                {mapped(func(m *entities.SubjectMapping) { m.Framing.Kind = entities.FramingGRPC }), request(), true},
		"another type":                   {mapped(func(m *entities.SubjectMapping) { m.MessageType = "billing.v2.Bill" }), request(), true},
		"another schema":                 {mapped(func(m *entities.SubjectMapping) { m.PinnedFingerprint = new("abc") }), request(), true},
		"no mapping any more":            {&mockMappingsService{}, request(), true},
		"a mapping where there was none": {mapped(same), &entities.PublishRequest{ConnectionID: "c", Subject: "billing.1", FromMapping: true}, true},
		"none as before":                 {&mockMappingsService{}, &entities.PublishRequest{ConnectionID: "c", Subject: "billing.1", FromMapping: true}, false},
		"a type of the user's choice":    {&mockMappingsService{}, &entities.PublishRequest{ConnectionID: "c", Subject: "billing.1", MessageType: new("x.Y"), SourceID: new("src")}, false},
	} {
		s := New(nil, nil, nil, nil, nil, nil, tc.mappings)
		err := s.checkMapping(t.Context(), tc.request)
		if _, changed := errors.AsType[*errs.MappingChangedError](err); changed != tc.changed {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// TestPublish_HistoryNamesTheServerThatTookTheMessage edits the connection while the message is on its way.
func TestPublish_HistoryNamesTheServerThatTookTheMessage(t *testing.T) {
	t.Parallel()
	hist := &recordedHistory{}
	natsm := &mockNATSService{publishFn: func(context.Context, string, string, []byte, map[string][]string) (*entities.PubAck, error) {
		return &entities.PubAck{Stream: "S", Sequence: 1}, nil
	}}
	servers := []string{"nats://old", "nats://new"}
	publisher := func(context.Context, string) (natsclient.Publisher, error) {
		client := &serverClient{mockClient{natsm, "conn-1"}, servers[0]}
		servers = servers[1:]
		return client, nil
	}
	s := New(natsm, publisher, nil, &mockProtoService{}, &mockHistoryService{rec: hist}, &mockSettingsService{}, &mockMappingsService{})

	_, err := s.Publish(t.Context(), &entities.PublishRequest{ConnectionID: "conn-1", Subject: "orders.created", Data: "{}"})
	require.NoError(t, err)
	assert.Equal(t, "nats://old", hist.last.ConnectionURL)
}

type serverClient struct {
	mockClient
	url string
}

func (c *serverClient) URL() string { return c.url }
