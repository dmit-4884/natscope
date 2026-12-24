// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package mcpcmd implements "natscope mcp": a stdio MCP server that relays every tool call to the /mcp endpoint of a
// running natscope, for MCP clients that can only launch a command.
package mcpcmd

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"reflect"
	"strings"
	"sync/atomic"
	"syscall"

	"github.com/MakeNowJust/heredoc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/spf13/cobra"

	"github.com/altessa-s/go-atlas-core/errors"
	"github.com/altessa-s/go-atlas-core/runtime/appinfo"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"

	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

// Command is the "mcp" command.
type Command struct {
	*cobra.Command
}

// New creates the "mcp" command.
func New() *cobra.Command {
	c := &Command{
		Command: &cobra.Command{
			Use:   "mcp",
			Short: "Serve natscope's MCP tools over stdio",
			Long: heredoc.Doc(`
				Serve natscope's MCP tools over stdio, relaying every call to the /mcp endpoint of a
				running natscope server. Use it for MCP clients that can only launch a command.

				Start natscope first: the bridge exits when the server is unreachable. Clients that
				speak Streamable HTTP can skip the bridge and use http://127.0.0.1:4280/mcp directly.
			`),
			Example: heredoc.Doc(`
				# MCP client config for a stdio-only client
				{"mcpServers": {"natscope": {"command": "natscope", "args": ["mcp"]}}}

				# Claude Code over HTTP, no bridge needed
				claude mcp add --transport http natscope http://127.0.0.1:4280/mcp

				# Bridge to a natscope on another address
				natscope mcp --url http://127.0.0.1:9090/mcp
			`),
			SilenceUsage: true,
		},
	}
	c.Flags().String("url", "", "MCP endpoint of the running natscope (default: http://<grpcWebAddress>/mcp from the config)")
	c.Args = cobra.NoArgs
	c.RunE = c.run
	return c.Command
}

func (c *Command) run(cmd *cobra.Command, _ []string) error {
	configFile, _ := cmd.Flags().GetString("config") //nolint:errcheck
	if configFile != "" {
		configFile = appinfo.ExpandPath(configFile)
	}
	if cf := appinfo.GetEnvVar("CONFIG_FILE"); cf != "" {
		configFile = cf
	}
	cfg, err := appconfig.Load(configFile, appconfig.LoggerDefaults(false))
	if err != nil {
		return errors.WrapOperation(err, "load config")
	}

	endpoint, _ := cmd.Flags().GetString("url") //nolint:errcheck
	if endpoint == "" {
		endpoint = endpointFor(cfg.GRPCWebAddress)
	}
	client, err := newHTTPClient(endpoint, cfg.WebAuth)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return Bridge(ctx, endpoint, client, &mcp.StdioTransport{})
}

// Bridge serves the tools of the MCP endpoint at endpoint over downstream until ctx ends or the client disconnects.
func Bridge(ctx context.Context, endpoint string, client *http.Client, downstream mcp.Transport) error {
	answer := &answerRecorder{next: cmp.Or(client.Transport, http.DefaultTransport)}
	recorded := *client
	recorded.Transport = answer
	upstream, err := mcp.NewClient(&mcp.Implementation{Name: "natscope-mcp-bridge", Version: appinfo.Version}, nil).
		Connect(ctx, &mcp.StreamableClientTransport{Endpoint: endpoint, HTTPClient: &recorded, DisableStandaloneSSE: true}, nil)
	if err != nil {
		return connectError(withoutPassword(endpoint), answer.status.Load(), err)
	}
	defer upstream.Close() //nolint:errcheck

	var instructions string
	if res := upstream.InitializeResult(); res != nil {
		instructions = res.Instructions
	}
	srv := mcp.NewServer(
		&mcp.Implementation{Name: "natscope", Title: "Natscope", Version: appinfo.Version},
		&mcp.ServerOptions{Instructions: instructions, Capabilities: &mcp.ServerCapabilities{}},
	)
	for tool, listErr := range upstream.Tools(ctx, nil) {
		if listErr != nil {
			return errors.WrapOperation(listErr, "list natscope tools")
		}
		srv.AddTool(tool, relay(upstream, tool.Name))
	}
	return srv.Run(ctx, downstream)
}

// answerRecorder keeps the status of the latest answer, which the errors of the MCP client name in words only.
type answerRecorder struct {
	next   http.RoundTripper
	status atomic.Int64
}

func (a *answerRecorder) RoundTrip(r *http.Request) (*http.Response, error) {
	resp, err := a.next.RoundTrip(r)
	if err == nil {
		a.status.Store(int64(resp.StatusCode))
	}
	return resp, err
}

// connectError says what to do about a failed connection. status is what the server answered, 0 when it did not. The
// advice goes first, because MCP clients show the beginning of an error.
func connectError(endpoint string, status int64, err error) error {
	switch status {
	case 0:
		return errors.Wrapf(err, "natscope is not reachable at %s; start it first (natscope, or brew services start natscope)", endpoint)
	case http.StatusUnauthorized:
		return errors.Wrapf(err, "natscope at %s refuses the user name and password: set webAuth (WEB_AUTH__USERNAME, "+
			"WEB_AUTH__PASSWORD) for this command to what the server has", endpoint)
	case http.StatusNotFound, http.StatusMethodNotAllowed:
		return errors.Wrapf(err, "%s does not serve MCP: set mcp.enabled: true (MCP__ENABLED=true) in the config of natscope "+
			"and restart it, or correct the address", endpoint)
	case http.StatusMisdirectedRequest:
		return errors.Wrapf(err, "natscope at %s does not answer to this host name: add it to allowedHosts (ALLOWED_HOSTS) in "+
			"the config of natscope and restart it", endpoint)
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		return errors.Wrapf(err, "the redirect of %s was not followed", endpoint)
	default:
		return errors.Wrapf(err, "%s answered with status %d", endpoint, status)
	}
}

// withoutPassword is endpoint for people to read: the program that starts the bridge writes its errors to a log.
func withoutPassword(endpoint string) string {
	u, err := url.Parse(endpoint)
	if err != nil {
		return "the MCP endpoint"
	}
	return u.Redacted()
}

func relay(upstream *mcp.ClientSession, name string) mcp.ToolHandler {
	return func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		params := &mcp.CallToolParams{Name: name}
		if len(req.Params.Arguments) > 0 {
			params.Arguments = req.Params.Arguments
		}
		res, err := upstream.CallTool(ctx, params)
		if err != nil {
			return &mcp.CallToolResult{
				IsError: true,
				Content: []mcp.Content{&mcp.TextContent{Text: "natscope did not answer: " + err.Error()}},
			}, nil
		}
		return withExactNumbers(res), nil
	}
}

// withExactNumbers puts back the digits the SDK client rounded: it decodes structured content into float64, and
// natscope sends the same JSON as text next to it.
func withExactNumbers(res *mcp.CallToolResult) *mcp.CallToolResult {
	if res.StructuredContent == nil || len(res.Content) != 1 {
		return res
	}
	text, ok := res.Content[0].(*mcp.TextContent)
	if !ok {
		return res
	}
	var rounded any
	if err := json.Unmarshal([]byte(text.Text), &rounded); err == nil && reflect.DeepEqual(rounded, res.StructuredContent) {
		res.StructuredContent = json.RawMessage(text.Text)
	}
	return res
}

func endpointFor(addr string) string {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		host, port = "127.0.0.1", "4280"
	}
	if ip := net.ParseIP(host); host == "" || (ip != nil && ip.IsUnspecified()) {
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port) + mcptransport.Path
}

// maxRedirects is how many redirects net/http follows by default.
const maxRedirects = 10

// newHTTPClient returns a client for endpoint that sends the credentials, if any, to its server only and follows no
// redirect to another one.
func newHTTPClient(endpoint string, auth *appconfig.WebAuthConfig) (*http.Client, error) {
	base, err := url.Parse(endpoint)
	if err != nil {
		// The error of the parser quotes the address, which may hold a password.
		if parseErr, ok := err.(*url.Error); ok { //nolint:errorlint // url.Parse returns it as it is
			err = parseErr.Err
		}
		return nil, errors.WrapOperation(err, "parse the MCP endpoint")
	}
	server := originOf(base)
	client := &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if target := originOf(req.URL); target != server {
			return fmt.Errorf("%s redirects to another server, %s: pass its address with --url if you trust it", server, target)
		}
		if len(via) >= maxRedirects {
			return fmt.Errorf("%s redirects more than %d times", server, maxRedirects)
		}
		return nil
	}}
	if auth.Enabled() {
		client.Transport = basicAuth{server: server, user: auth.Username, pass: auth.Password, next: http.DefaultTransport}
	}
	return client, nil
}

// originOf is the scheme, host and port of u.
func originOf(u *url.URL) string {
	port := u.Port()
	if port == "" {
		port = map[string]string{"http": "80", "https": "443"}[u.Scheme]
	}
	return u.Scheme + "://" + net.JoinHostPort(strings.ToLower(u.Hostname()), port)
}

// basicAuth adds the credentials to the requests that go to server.
type basicAuth struct {
	server, user, pass string
	next               http.RoundTripper
}

func (b basicAuth) RoundTrip(r *http.Request) (*http.Response, error) {
	if originOf(r.URL) == b.server {
		r = r.Clone(r.Context())
		r.SetBasicAuth(b.user, b.pass)
	}
	return b.next.RoundTrip(r)
}
