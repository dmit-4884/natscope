// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package objectstransport moves Object Store content over plain HTTP in a stream, so an object is not bound by the
// size of a single Connect message.
package objectstransport

import (
	"encoding/json"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"strconv"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/transports/deadline"
	"github.com/dmit-4884/natscope/internal/transports/errstatus"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	slogx "github.com/altessa-s/go-slogx"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
)

// Path is where the handler is mounted.
const Path = "/api/objects"

// errMissingTarget is the answer to a request that does not name an object.
var errMissingTarget = errors.New("connection, bucket and name are required")

// httpStatuses maps the status codes an object transfer fails with to HTTP statuses.
var httpStatuses = map[codes.Code]int{
	codes.InvalidArgument:    http.StatusBadRequest,
	codes.Unauthenticated:    http.StatusUnauthorized,
	codes.PermissionDenied:   http.StatusForbidden,
	codes.NotFound:           http.StatusNotFound,
	codes.AlreadyExists:      http.StatusConflict,
	codes.Aborted:            http.StatusConflict,
	codes.FailedPrecondition: http.StatusPreconditionFailed,
	codes.ResourceExhausted:  http.StatusTooManyRequests,
	codes.Unavailable:        http.StatusServiceUnavailable,
	codes.DeadlineExceeded:   http.StatusGatewayTimeout,
}

// clientTimeout ends a transfer whose client has not read or sent anything for that long.
const clientTimeout = time.Minute

// Handler downloads an object on GET and uploads one on PUT; the connection, bucket and name query parameters name it.
// A GET with check=<nuid> only tells whether the download of that version would work: a browser that saves a file shows
// nobody the reason of a failure.
// An upload with create=true replaces nothing: it fails with 409 when the bucket has an object of that name. One with
// replace=<nuid> replaces that version, whose description and headers it keeps, and fails with 409 when the bucket holds
// another one. An id=<nuid> names the new version, so the client can look for it when the answer is lost; one the bucket
// holds already fails with 409.
type Handler struct {
	reader  natssvc.ClientAs[natsclient.ObjectReader]
	manager natssvc.ClientAs[natsclient.ObjectManager]
	logger  *slog.Logger
	limited http.Handler
}

// New creates a Handler that downloads with reader and uploads with manager.
func New(reader natssvc.ClientAs[natsclient.ObjectReader], manager natssvc.ClientAs[natsclient.ObjectManager]) *Handler {
	return newHandler(reader, manager, clientTimeout)
}

func newHandler(
	reader natssvc.ClientAs[natsclient.ObjectReader],
	manager natssvc.ClientAs[natsclient.ObjectManager],
	timeout time.Duration,
) *Handler {
	h := &Handler{reader: reader, manager: manager, logger: slog.Default().With(slogx.Module("transport:objects"))}
	h.limited = deadline.Reads(deadline.Writes(http.HandlerFunc(h.serve), timeout), timeout)
	return h
}

// ServeHTTP implements http.Handler.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) { h.limited.ServeHTTP(w, r) }

func (h *Handler) serve(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		h.download(w, r)
	case http.MethodPut:
		h.upload(w, r)
	default:
		w.Header().Set("Allow", "GET, PUT")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
	}
}

// target names the object a request is about.
type target struct {
	connection, bucket, name string
}

func readTarget(r *http.Request) (target, bool) {
	q := r.URL.Query()
	t := target{connection: q.Get("connection"), bucket: q.Get("bucket"), name: q.Get("name")}
	return t, t.connection != "" && t.bucket != "" && t.name != ""
}

func (h *Handler) download(w http.ResponseWriter, r *http.Request) {
	t, ok := readTarget(r)
	if !ok {
		writeMessage(w, http.StatusBadRequest, errMissingTarget.Error())
		return
	}
	client, err := h.reader(r.Context(), t.connection)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	if nuid := r.URL.Query().Get("check"); nuid != "" {
		if err = client.CheckObject(r.Context(), t.bucket, t.name, nuid); err != nil {
			h.fail(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	body, info, err := client.OpenObject(r.Context(), t.bucket, t.name)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	defer body.Close() //nolint:errcheck // read-only stream

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": t.name}))
	w.Header().Set("Content-Length", strconv.FormatUint(info.Size, 10))
	sent := false
	for part, err := range verifiedParts(body, info.Size) {
		if err != nil && !sent {
			w.Header().Del("Content-Disposition")
			w.Header().Del("Content-Length")
			h.fail(w, r, err)
			return
		}
		if err == nil {
			sent = true
			_, err = w.Write(part)
		}
		if err != nil {
			// The client sees that the content is shorter than announced.
			h.logger.WarnContext(r.Context(), "object download cut short", slog.String("bucket", t.bucket), slogx.Error(err))
			return
		}
	}
}

func (h *Handler) upload(w http.ResponseWriter, r *http.Request) {
	t, ok := readTarget(r)
	if !ok {
		writeMessage(w, http.StatusBadRequest, errMissingTarget.Error())
		return
	}
	q := r.URL.Query()
	meta := entities.ObjectMeta{Name: t.name, Description: q.Get("description"), NUID: q.Get("id"), Replaces: q.Get("replace")}
	if create := q.Get("create"); create != "" {
		var err error
		if meta.Create, err = strconv.ParseBool(create); err != nil {
			writeMessage(w, http.StatusBadRequest, "create is true or false")
			return
		}
	}
	if meta.Create && meta.Replaces != "" {
		writeMessage(w, http.StatusBadRequest, "create and replace exclude each other")
		return
	}
	client, err := h.manager(r.Context(), t.connection)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	if _, err := client.PutObjectStream(r.Context(), t.bucket, meta, r.Body, r.ContentLength); err != nil {
		h.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) fail(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, deadline.ErrClientStalled) {
		writeMessage(w, http.StatusRequestTimeout, err.Error())
		return
	}
	st := status.Convert(errstatus.Convert(r.Context(), err))
	code, ok := httpStatuses[st.Code()]
	if !ok {
		code = http.StatusInternalServerError
	}
	writeMessage(w, code, st.Message())
}

func writeMessage(w http.ResponseWriter, code int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(struct { //nolint:errcheck // the status line is already out
		Message string `json:"message"`
	}{Message: message})
}
