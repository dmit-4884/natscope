// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package objectstransport

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"
)

type fakeObjects struct {
	natsclient.ObjectReader
	natsclient.ObjectManager
	content  string
	openErr  error
	putErr   error
	put      string
	putMeta  entities.ObjectMeta
	putSize  int64
	putWhere [2]string
	// connection is the one the last client for an upload was asked for.
	connection string
}

func (f *fakeObjects) OpenObject(_ context.Context, _, name string) (io.ReadCloser, *entities.ObjectInfo, error) {
	if f.openErr != nil {
		return nil, nil, f.openErr
	}
	return io.NopCloser(strings.NewReader(f.content)), &entities.ObjectInfo{Name: name, Size: uint64(len(f.content))}, nil
}

func (f *fakeObjects) PutObjectStream(_ context.Context, bucket string, meta entities.ObjectMeta, r io.Reader, size int64) (*entities.ObjectInfo, error) {
	if f.putErr != nil {
		return nil, f.putErr
	}
	data, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	f.put, f.putMeta, f.putSize, f.putWhere = string(data), meta, size, [2]string{f.connection, bucket}
	return &entities.ObjectInfo{Name: meta.Name, Size: uint64(len(data))}, nil
}

func (f *fakeObjects) manager(_ context.Context, connectionID string) (natsclient.ObjectManager, error) {
	f.connection = connectionID
	return f, nil
}

func serve(t *testing.T, objects *fakeObjects, method, query, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), method, Path+"?"+query, strings.NewReader(body))
	rec := httptest.NewRecorder()
	New(clienttest.Always[natsclient.ObjectReader](objects), objects.manager).ServeHTTP(rec, req)
	return rec
}

func objectQuery(name string) string {
	return url.Values{"connection": {"conn-1"}, "bucket": {"BIG"}, "name": {name}}.Encode()
}

func TestHandler_DownloadsAnObjectAsAnAttachment(t *testing.T) {
	t.Parallel()

	rec := serve(t, &fakeObjects{content: "payload"}, http.MethodGet, objectQuery("reports/q3 é.bin"), "")

	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, "payload", rec.Body.String())
	assert.Equal(t, "7", rec.Header().Get("Content-Length"))
	assert.Equal(t, "application/octet-stream", rec.Header().Get("Content-Type"))
	assert.Equal(t, `attachment; filename*=utf-8''reports%2Fq3%20%C3%A9.bin`, rec.Header().Get("Content-Disposition"))
}

func TestHandler_UploadsTheRequestBody(t *testing.T) {
	t.Parallel()
	objects := &fakeObjects{}
	query := objectQuery("dump.bin") + "&description=" + url.QueryEscape("nightly dump")

	rec := serve(t, objects, http.MethodPut, query, "big body")

	require.Equal(t, http.StatusNoContent, rec.Code)
	assert.Equal(t, "big body", objects.put)
	assert.Equal(t, int64(len("big body")), objects.putSize)
	assert.Equal(t, entities.ObjectMeta{Name: "dump.bin", Description: "nightly dump"}, objects.putMeta)
	assert.Equal(t, [2]string{"conn-1", "BIG"}, objects.putWhere)
}

func TestHandler_ReportsFailures(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name    string
		objects *fakeObjects
		method  string
		query   string
		code    int
	}{
		{"a missing name", &fakeObjects{}, http.MethodGet, "connection=conn-1&bucket=BIG", http.StatusBadRequest},
		{"an unknown object", &fakeObjects{openErr: errs.ErrObjectNotFound}, http.MethodGet, objectQuery("x"), http.StatusNotFound},
		{"a read-only connection", &fakeObjects{putErr: errs.ErrConnectionReadOnly}, http.MethodPut, objectQuery("x"), http.StatusPreconditionFailed},
		{"another method", &fakeObjects{}, http.MethodDelete, objectQuery("x"), http.StatusMethodNotAllowed},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			rec := serve(t, tc.objects, tc.method, tc.query, "")

			assert.Equal(t, tc.code, rec.Code)
			if tc.code != http.StatusMethodNotAllowed {
				var body struct{ Message string }
				require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
				assert.NotEmpty(t, body.Message)
			}
		})
	}
}

func TestHandler_CreatesOnlyWhenAsked(t *testing.T) {
	t.Parallel()
	for value, want := range map[string]bool{"": false, "&create=false": false, "&create=true": true} {
		objects := &fakeObjects{}
		rec := serve(t, objects, http.MethodPut, objectQuery("o")+value, "x")
		require.Equal(t, http.StatusNoContent, rec.Code)
		assert.Equal(t, want, objects.putMeta.Create, value)
	}

	rec := serve(t, &fakeObjects{}, http.MethodPut, objectQuery("o")+"&create=maybe", "x")
	assert.Equal(t, http.StatusBadRequest, rec.Code)
	rec = serve(t, &fakeObjects{putErr: errs.ErrObjectAlreadyExists}, http.MethodPut, objectQuery("o")+"&create=true", "x")
	assert.Equal(t, http.StatusConflict, rec.Code)
}

func TestHandler_ReplacesTheNamedVersion(t *testing.T) {
	t.Parallel()
	objects := &fakeObjects{}
	rec := serve(t, objects, http.MethodPut, objectQuery("o")+"&replace=NUID1", "x")
	require.Equal(t, http.StatusNoContent, rec.Code)
	assert.Equal(t, "NUID1", objects.putMeta.Replaces)

	rec = serve(t, &fakeObjects{putErr: errs.ErrObjectChanged}, http.MethodPut, objectQuery("o")+"&replace=NUID1", "x")
	assert.Equal(t, http.StatusConflict, rec.Code)
	rec = serve(t, &fakeObjects{}, http.MethodPut, objectQuery("o")+"&replace=NUID1&create=true", "x")
	assert.Equal(t, http.StatusBadRequest, rec.Code)
}

// damagedObject is an object whose content ends with an error instead of an EOF.
type damagedObject struct {
	fakeObjects
	size uint64
	err  error
}

func (d *damagedObject) OpenObject(context.Context, string, string) (io.ReadCloser, *entities.ObjectInfo, error) {
	return io.NopCloser(io.MultiReader(strings.NewReader(d.content), iotest.ErrReader(d.err))), &entities.ObjectInfo{Name: "o", Size: d.size}, nil
}

func TestHandler_ADamagedObjectIsNoSuccess(t *testing.T) {
	t.Parallel()
	large := strings.Repeat("x", 3*contentPartBytes)
	tests := []struct {
		name    string
		content string
		size    int
		err     error
		sent    bool
	}{
		{"small, wrong digest", "payload", 7, errs.ErrObjectDamaged, false},
		{"small, too short", "payload", 8, io.EOF, false},
		{"small, too long", "payload", 6, io.EOF, false},
		{"large, wrong digest", large, len(large), errs.ErrObjectDamaged, true},
		{"large, too short", large, len(large) + 1, io.EOF, true},
		{"large, too long", large, len(large) - 1, io.EOF, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			damaged := &damagedObject{fakeObjects: fakeObjects{content: tt.content}, size: uint64(tt.size), err: tt.err}
			handler := New(clienttest.Always[natsclient.ObjectReader](damaged), damaged.manager)
			for _, http2 := range []bool{false, true} {
				srv := httptest.NewUnstartedServer(handler)
				srv.EnableHTTP2 = http2
				srv.StartTLS()
				t.Cleanup(srv.Close)

				resp, err := srv.Client().Get(srv.URL + Path + "?" + objectQuery("o"))
				require.NoError(t, err)
				defer resp.Body.Close()
				body, err := io.ReadAll(resp.Body)

				if tt.sent {
					require.Error(t, err, "%s: the client got %d bytes", resp.Proto, len(body))
					continue
				}
				require.NoError(t, err)
				assert.Equal(t, http.StatusInternalServerError, resp.StatusCode)
				assert.Contains(t, string(body), "damaged")
				assert.Empty(t, resp.Header.Get("Content-Disposition"))
			}
		})
	}
}

func TestHandler_DownloadsContentOfAnySize(t *testing.T) {
	t.Parallel()
	for _, size := range []int{0, 1, contentPartBytes - 1, contentPartBytes, contentPartBytes + 1, 3 * contentPartBytes} {
		content := strings.Repeat("abcdefgh", size/8+1)[:size]
		rec := serve(t, &fakeObjects{content: content}, http.MethodGet, objectQuery("o"), "")
		require.Equal(t, http.StatusOK, rec.Code, size)
		assert.Equal(t, strconv.Itoa(size), rec.Header().Get("Content-Length"))
		assert.True(t, rec.Body.String() == content, size)
	}
}

func TestHandler_AStalledUploadEnds(t *testing.T) {
	t.Parallel()
	const timeout = 200 * time.Millisecond
	srv := httptest.NewServer(newHandler(clienttest.Always[natsclient.ObjectReader](&fakeObjects{}), (&fakeObjects{}).manager, timeout))
	t.Cleanup(srv.Close)
	body, feed := io.Pipe()
	t.Cleanup(func() { _ = feed.Close() })
	ctx, cancel := context.WithTimeout(t.Context(), 20*timeout)
	defer cancel()
	context.AfterFunc(ctx, func() { _ = feed.CloseWithError(ctx.Err()) })
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, srv.URL+Path+"?"+objectQuery("o"), body)
	require.NoError(t, err)
	go func() { _, _ = feed.Write([]byte("part")) }()

	resp, err := http.DefaultClient.Do(req)

	require.NoError(t, err)
	defer resp.Body.Close()
	assert.Equal(t, http.StatusRequestTimeout, resp.StatusCode)
}
