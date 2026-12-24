// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcpcmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
)

func TestEndpointFor(t *testing.T) {
	t.Parallel()
	tests := map[string]string{
		"127.0.0.1:4280": "http://127.0.0.1:4280/mcp",
		"0.0.0.0:9090":   "http://127.0.0.1:9090/mcp",
		"[::]:9090":      "http://127.0.0.1:9090/mcp",
		":8080":          "http://127.0.0.1:8080/mcp",
		"[::1]:4280":     "http://[::1]:4280/mcp",
		"localhost:4280": "http://localhost:4280/mcp",
		"":               "http://127.0.0.1:4280/mcp",
	}
	for addr, want := range tests {
		assert.Equal(t, want, endpointFor(addr), addr)
	}
}

// recorder is a server that keeps the requests it gets, and answers with a redirect once it has a target.
type recorder struct {
	*httptest.Server
	redirectTo string
	got        []*http.Request
}

func newRecorder(t *testing.T) *recorder {
	t.Helper()
	rec := &recorder{}
	rec.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec.got = append(rec.got, r)
		if rec.redirectTo != "" && r.URL.Path == "/mcp" {
			http.Redirect(w, r, rec.redirectTo, http.StatusTemporaryRedirect)
		}
	}))
	t.Cleanup(rec.Close)
	return rec
}

func post(t *testing.T, client *http.Client, url string) error {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url, strings.NewReader("{}"))
	require.NoError(t, err)
	resp, err := client.Do(req)
	if err == nil {
		require.NoError(t, resp.Body.Close())
	}
	_, _, mutated := req.BasicAuth()
	assert.False(t, mutated, "the caller's request must not be mutated")
	return err
}

func TestHTTPClient_SendsCredentialsToItsServerOnly(t *testing.T) {
	t.Parallel()
	auth := &appconfig.WebAuthConfig{Username: "admin", Password: "pw"}
	home, other := newRecorder(t), newRecorder(t)
	client, err := newHTTPClient(home.URL+"/mcp", auth)
	require.NoError(t, err)

	require.NoError(t, post(t, client, home.URL+"/mcp"))
	home.redirectTo = home.URL + "/moved"
	require.NoError(t, post(t, client, home.URL+"/mcp"), "a redirect on the same server")
	require.Len(t, home.got, 3)
	for _, r := range home.got {
		user, pass, ok := r.BasicAuth()
		assert.True(t, ok)
		assert.Equal(t, [2]string{"admin", "pw"}, [2]string{user, pass})
	}

	home.redirectTo = other.URL + "/mcp"
	err = post(t, client, home.URL+"/mcp")
	require.ErrorContains(t, err, "redirects to another server, "+other.URL)
	assert.Empty(t, other.got, "nothing is sent there, credentials or not")

	require.NoError(t, post(t, client, other.URL+"/mcp"))
	_, _, ok := other.got[0].BasicAuth()
	assert.False(t, ok)

	open, err := newHTTPClient(home.URL+"/mcp", nil)
	require.NoError(t, err)
	require.ErrorContains(t, post(t, open, home.URL+"/mcp"), "redirects to another server")
}

func TestOriginOf(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		a, b string
		same bool
	}{
		"the default port": {"https://Host/mcp", "https://host:443/x", true},
		"a downgrade":      {"https://host/mcp", "http://host/mcp", false},
		"another port":     {"http://host:4280/mcp", "http://host:4281/mcp", false},
		"a subdomain":      {"http://host/mcp", "http://a.host/mcp", false},
		"IPv6":             {"http://[::1]/mcp", "http://[::1]:80/", true},
	} {
		a, err := url.Parse(tc.a)
		require.NoError(t, err)
		b, err := url.Parse(tc.b)
		require.NoError(t, err)
		assert.Equal(t, tc.same, originOf(a) == originOf(b), name)
	}
}

func TestWithExactNumbers(t *testing.T) {
	t.Parallel()

	const exact = `{"id":9007199254740993}`
	rounded := func() map[string]any { return map[string]any{"id": float64(9007199254740992)} }

	for name, tc := range map[string]struct {
		content []mcp.Content
		want    string
	}{
		"the same JSON as text":  {[]mcp.Content{&mcp.TextContent{Text: exact}}, exact},
		"a text of its own":      {[]mcp.Content{&mcp.TextContent{Text: "1 message"}}, `{"id":9007199254740992}`},
		"no text":                {nil, `{"id":9007199254740992}`},
		"another JSON as a text": {[]mcp.Content{&mcp.TextContent{Text: `{"id":7}`}}, `{"id":9007199254740992}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			res := withExactNumbers(&mcp.CallToolResult{Content: tc.content, StructuredContent: rounded()})
			got, err := json.Marshal(res.StructuredContent)
			require.NoError(t, err)
			assert.Equal(t, tc.want, string(got))
		})
	}
}

func TestBridge_SaysWhyItCannotConnect(t *testing.T) {
	t.Parallel()

	answering := func(status int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) { http.Error(w, http.StatusText(status), status) }
	}
	for name, tc := range map[string]struct {
		handler http.HandlerFunc
		want    string
	}{
		"a password is needed":  {answering(http.StatusUnauthorized), "set webAuth"},
		"MCP is off":            {answering(http.StatusMethodNotAllowed), "set mcp.enabled: true"},
		"another path":          {answering(http.StatusNotFound), "correct the address"},
		"an unknown host name":  {answering(http.StatusMisdirectedRequest), "add it to allowedHosts"},
		"a failing server":      {answering(http.StatusBadGateway), "answered with status 502"},
		"a redirect to another": {http.RedirectHandler("http://192.0.2.1/mcp", http.StatusTemporaryRedirect).ServeHTTP, "redirects to another server, http://192.0.2.1:80"},
		"nothing listens":       {nil, "start it first"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			server := httptest.NewServer(tc.handler)
			t.Cleanup(server.Close)
			if tc.handler == nil {
				server.Close()
			}
			client, err := newHTTPClient(server.URL+"/mcp", nil)
			require.NoError(t, err)

			downstream, _ := mcp.NewInMemoryTransports()
			err = Bridge(t.Context(), server.URL+"/mcp", client, downstream)
			require.ErrorContains(t, err, tc.want)
			if tc.handler != nil {
				assert.NotContains(t, err.Error(), "start it first")
			}
		})
	}
}

func TestBridge_KeepsThePasswordOfTheAddressToItself(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "no", http.StatusUnauthorized)
	}))
	t.Cleanup(server.Close)
	endpoint := strings.Replace(server.URL, "://", "://ann:hunter2@", 1) + "/mcp"
	client, err := newHTTPClient(endpoint, nil)
	require.NoError(t, err)

	downstream, _ := mcp.NewInMemoryTransports()
	err = Bridge(t.Context(), endpoint, client, downstream)
	require.ErrorContains(t, err, "set webAuth")
	assert.NotContains(t, err.Error(), "hunter2")

	_, err = newHTTPClient("http://ann:hunter2@127.0.0.1:port/mcp", nil)
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "hunter2")
}
