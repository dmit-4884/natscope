// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
)

// guardedRoute is a request that works with the right credentials from a page of natscope itself.
type guardedRoute struct {
	name, method, path, body string
	want                     int
}

// guardedRoutes prepares what the requests need and returns one for each kind of route the listener serves.
func guardedRoutes(t *testing.T, env *e2eEnv, login *url.Userinfo) []guardedRoute {
	t.Helper()
	store, err := jetStreamFor(t, env.natsURL).CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "FILES"})
	require.NoError(t, err)
	_, err = store.PutString(t.Context(), "o", "content")
	require.NoError(t, err)

	const connections = "/natscope.nats.connections.v1.ConnectionsService/"
	status, answer := sendGuarded(t, env, guardedRoute{
		method: http.MethodPost, path: connections + "CreateConnection", body: `{"name":"files","urls":["` + env.natsURL + `"]}`,
	}, login, "same-origin")
	require.Equal(t, http.StatusOK, status, answer)
	_, id, _ := strings.Cut(answer, `"id":"`)
	id, _, _ = strings.Cut(id, `"`)
	objects := "/api/objects?bucket=FILES&connection=" + id

	return []guardedRoute{
		{name: "RPC", method: http.MethodPost, path: connections + "ListConnections", body: `{}`, want: http.StatusOK},
		{name: "MCP", method: http.MethodPost, path: "/mcp", body: `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, want: http.StatusOK},
		{name: "object download", method: http.MethodGet, path: objects + "&name=o", want: http.StatusOK},
		{name: "object upload", method: http.MethodPut, path: objects + "&name=new", body: "content", want: http.StatusNoContent},
	}
}

func sendGuarded(t *testing.T, env *e2eEnv, route guardedRoute, login *url.Userinfo, site string) (status int, answer string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), route.method, env.baseURL+route.path, strings.NewReader(route.body))
	require.NoError(t, err)
	request.URL.User = login
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	request.Header.Set("Sec-Fetch-Site", site)
	response, err := http.DefaultClient.Do(request)
	require.NoError(t, err)
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	return response.StatusCode, string(body)
}

// TestWebAuth_GuardsEveryRoute checks that nothing the listener serves answers without the right name and password.
func TestWebAuth_GuardsEveryRoute(t *testing.T) {
	env := setupE2EWith(t, func(cfg *appconfig.Config) {
		cfg.WebAuth = &appconfig.WebAuthConfig{Username: "admin", Password: "secret"}
	})
	right := url.UserPassword("admin", "secret")

	for _, route := range guardedRoutes(t, env, right) {
		status, answer := sendGuarded(t, env, route, right, "same-origin")
		assert.Equal(t, route.want, status, "%s with the right credentials: %s", route.name, answer)

		for name, login := range map[string]*url.Userinfo{
			"no credentials": nil,
			"wrong password": url.UserPassword("admin", "guess"),
			"wrong name":     url.UserPassword("guest", "secret"),
		} {
			status, _ = sendGuarded(t, env, route, login, "same-origin")
			assert.Equal(t, http.StatusUnauthorized, status, "%s with %s", route.name, name)
		}
	}
}

// TestOtherSites_ChangeNothing checks that a page of another site cannot make the browser of the user send a write, with a
// password on the listener or without one.
func TestOtherSites_ChangeNothing(t *testing.T) {
	for name, auth := range map[string]*appconfig.WebAuthConfig{
		"without a password": nil,
		"with a password":    {Username: "admin", Password: "secret"},
	} {
		t.Run(name, func(t *testing.T) {
			env := setupE2EWith(t, func(cfg *appconfig.Config) { cfg.WebAuth = auth })
			var login *url.Userinfo
			if auth != nil {
				login = url.UserPassword(auth.Username, auth.Password)
			}
			for _, route := range guardedRoutes(t, env, login) {
				if route.method == http.MethodGet { // changes nothing, and the page cannot read the answer
					continue
				}
				status, _ := sendGuarded(t, env, route, login, "same-origin")
				assert.Equal(t, route.want, status, "%s from natscope itself", route.name)
				status, _ = sendGuarded(t, env, route, login, "cross-site")
				assert.Equal(t, http.StatusForbidden, status, "%s from another site", route.name)
			}
		})
	}
}
