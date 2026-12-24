// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package grpc

import (
	"bytes"
	"io"
	"net"
	"net/http"
	"net/url"
)

// malformedAnswer is what net/http writes, past every handler, to a request it cannot read. A stray percent sign in an
// address makes one. A Go release that words it differently brings the plain answer back; TestTransport_MalformedAddress
// notices.
const malformedAnswer = "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n400 Bad Request"

// malformedListener answers malformed requests with page instead, so a broken address still opens the application.
type malformedListener struct {
	net.Listener

	page []byte
}

func (l *malformedListener) Accept() (net.Conn, error) {
	conn, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	// The concrete type keeps the methods net/http looks for, such as CloseWrite.
	if tcp, ok := conn.(*net.TCPConn); ok {
		return &malformedConn{TCPConn: tcp, page: l.page}, nil
	}
	return conn, nil
}

type malformedConn struct {
	*net.TCPConn

	page []byte
}

func (c *malformedConn) Write(p []byte) (int, error) {
	if string(p) != malformedAnswer {
		return c.TCPConn.Write(p)
	}
	if _, err := c.TCPConn.Write(c.page); err != nil {
		return 0, err
	}
	return len(p), nil
}

// malformedPage is the raw 400 answer that carries the application page with the headers of any other answer, or
// malformedAnswer when the application is not built in.
func (t *Transport) malformedPage() []byte {
	body := bodyRecorder{header: http.Header{}}
	request := &http.Request{Method: http.MethodGet, URL: &url.URL{Path: "/"}, Header: http.Header{}}
	secured(http.HandlerFunc(t.serveIndex)).ServeHTTP(&body, request)
	if body.status != http.StatusOK {
		return []byte(malformedAnswer)
	}

	var raw bytes.Buffer
	answer := http.Response{
		StatusCode:    http.StatusBadRequest,
		ProtoMajor:    1,
		ProtoMinor:    1,
		Header:        body.header,
		Body:          io.NopCloser(&body.Buffer),
		ContentLength: int64(body.Len()),
		Close:         true,
	}
	if err := answer.Write(&raw); err != nil {
		return []byte(malformedAnswer)
	}
	return raw.Bytes()
}

// bodyRecorder is an [http.ResponseWriter] that keeps the answer.
type bodyRecorder struct {
	bytes.Buffer

	header http.Header
	status int
}

func (r *bodyRecorder) Header() http.Header { return r.header }

func (r *bodyRecorder) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
}

func (r *bodyRecorder) Write(p []byte) (int, error) {
	r.WriteHeader(http.StatusOK)
	return r.Buffer.Write(p)
}
