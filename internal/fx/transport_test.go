// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"io"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/fx/fxtest"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"

	httpconfig "github.com/altessa-s/go-atlas/config/http"
	observabilityconfig "github.com/altessa-s/go-atlas/config/observability"
)

// TestNewHTTPServer_WideBindRequiresAllowRemote checks that AllowInsecure alone can't open a wide bind.
func TestNewHTTPServer_WideBindRequiresAllowRemote(t *testing.T) {
	cfg := &appconfig.Config{
		Http:          &httpconfig.Config{ListenAddress: "0.0.0.0:9080"},
		AllowInsecure: true,
		// AllowRemote intentionally left false.
	}

	if _, err := newHTTPServer(cfg, nil, nil); err == nil {
		t.Fatal("newHTTPServer() on a wide bind without AllowRemote, want an error")
	}
}

// TestNewHTTPServer_WideBindRequiresAllowInsecure checks that AllowRemote alone can't open a wide bind.
func TestNewHTTPServer_WideBindRequiresAllowInsecure(t *testing.T) {
	cfg := &appconfig.Config{
		Http:        &httpconfig.Config{ListenAddress: "0.0.0.0:9080"},
		AllowRemote: true,
		// AllowInsecure intentionally left false.
	}

	if _, err := newHTTPServer(cfg, nil, nil); err == nil {
		t.Fatal("newHTTPServer() on a wide bind without AllowInsecure, want an error")
	}
}

// TestNewConnectTransport_RefusalTellsWhatToAdd starts on every interface without a login: the refusal holds the settings and
// the arguments of docker run that solve it.
func TestNewConnectTransport_RefusalTellsWhatToAdd(t *testing.T) {
	t.Parallel()
	cfg := &appconfig.Config{GRPCWebAddress: "0.0.0.0:4280", AllowRemote: true}

	_, err := newConnectTransport(cfg, fxtest.NewLifecycle(t))

	require.ErrorContains(t, err, "refusing to bind 0.0.0.0:4280 without authentication")
	require.ErrorContains(t, err, "ALLOW_INSECURE=true")
	require.ErrorContains(t, err, "docker run -p 127.0.0.1:4280:4280 -e ALLOW_INSECURE=true")
	require.ErrorContains(t, err, "docker run -p 4280:4280 -e WEB_AUTH__USERNAME=<name> -e WEB_AUTH__PASSWORD=<password>")

	cfg.AllowInsecure = true
	_, err = newConnectTransport(cfg, fxtest.NewLifecycle(t))
	require.NoError(t, err)
}

// TestNewHTTPServer_NotConfiguredReturnsNil checks that a missing http section is a no-op.
func TestNewHTTPServer_NotConfiguredReturnsNil(t *testing.T) {
	srv, err := newHTTPServer(&appconfig.Config{}, nil, nil)
	if err != nil {
		t.Fatalf("newHTTPServer() error = %v, want nil", err)
	}
	if srv != nil {
		t.Fatalf("newHTTPServer() = %v, want nil", srv)
	}
}

// TestNewHTTPServer_ServesMetrics checks that /internal/metrics answers with and without a metrics section.
func TestNewHTTPServer_ServesMetrics(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		metrics *observabilityconfig.Metrics
		want    string
	}{
		{name: "metrics section absent", want: "go_goroutines "},
		{
			name: "metrics enabled",
			metrics: &observabilityconfig.Metrics{
				Enabled:     true,
				Type:        observabilityconfig.MetricsTypePrometheus,
				ServiceName: "natscope",
			},
			want: "natscope_build_info{",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			cfg := &appconfig.Config{
				Http:    &httpconfig.Config{ListenAddress: "127.0.0.1:0"},
				Metrics: tt.metrics,
			}
			lc := fxtest.NewLifecycle(t)
			exporter, err := newMetricsExporter(cfg, lc)
			require.NoError(t, err)
			srv, err := newHTTPServer(cfg, lc, exporter)
			require.NoError(t, err)
			lc.RequireStart()
			t.Cleanup(func() { lc.RequireStop() })

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+srv.Listener().Addr().String()+"/internal/metrics", http.NoBody)
			require.NoError(t, err)
			resp, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			defer resp.Body.Close()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Contains(t, string(body), tt.want)
		})
	}
}

// TestNewHTTPServer_ChecksHost checks that a name rebound to a local internal server does not reach it.
func TestNewHTTPServer_ChecksHost(t *testing.T) {
	t.Parallel()
	cfg := &appconfig.Config{Http: &httpconfig.Config{ListenAddress: "127.0.0.1:0"}}
	lc := fxtest.NewLifecycle(t)
	exporter, err := newMetricsExporter(cfg, lc)
	require.NoError(t, err)
	srv, err := newHTTPServer(cfg, lc, exporter)
	require.NoError(t, err)
	lc.RequireStart()
	t.Cleanup(func() { lc.RequireStop() })

	for host, want := range map[string]int{"localhost": http.StatusOK, "evil.example": http.StatusMisdirectedRequest} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+srv.Listener().Addr().String()+"/internal/metrics", http.NoBody)
		require.NoError(t, err)
		req.Host = host
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		assert.Equal(t, want, resp.StatusCode, host)
	}
}
