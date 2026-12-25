// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"errors"
	"reflect"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
)

// roleOf gets a read-only connection from the service as Role, with the methods of the role.
func roleOf[Role any](t *testing.T, svc *Service, narrow func(natsclient.Client) Role) (client any, methods reflect.Type) {
	t.Helper()
	got, err := As(svc, narrow)(t.Context(), "conn")
	require.NoError(t, err)
	return got, reflect.TypeFor[Role]()
}

// TestAs_NoRoleGetsAroundAReadOnlyConnection asks for a read-only connection in every role. The client behind it has no
// method of its own, so a write that got through would panic.
func TestAs_NoRoleGetsAroundAReadOnlyConnection(t *testing.T) {
	t.Parallel()
	connected := &fakeClient{}
	connected.connected.Store(true)
	svc := New(&fakeDialer{client: connected}, fakeStore{saved: entities.SavedConnection{ReadOnly: true}})

	covered := map[string]bool{}
	check := func(client any, methods reflect.Type, writes bool) {
		t.Helper()
		guarded, ok := client.(natsclient.Client)
		require.True(t, ok && natsclient.IsReadOnly(guarded), "%s comes without the guard of the pool", methods)
		for method := range methods.Methods() {
			covered[method.Name] = true
			if !writes || method.Name == "URL" {
				continue
			}
			call := reflect.ValueOf(client).MethodByName(method.Name)
			args := make([]reflect.Value, call.Type().NumIn())
			for i := range args {
				args[i] = reflect.Zero(call.Type().In(i))
			}
			out := call.Call(args)
			err, _ := out[len(out)-1].Interface().(error)
			assert.True(t, errors.Is(err, errs.ErrConnectionReadOnly), "%s.%s: %v", methods, method.Name, err)
		}
	}
	reading := func(client any, methods reflect.Type) { t.Helper(); check(client, methods, false) }
	writing := func(client any, methods reflect.Type) { t.Helper(); check(client, methods, true) }

	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.StreamReader { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.KVReader { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.ObjectReader { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.StatsReader { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.ServiceDiscoverer { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.Subscriber { return c }))
	reading(roleOf(t, svc, func(c natsclient.Client) natsclient.ConnectionInfo { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.StreamManager { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.ConsumerManager { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.KVManager { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.ObjectManager { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.Publisher { return c }))
	writing(roleOf(t, svc, func(c natsclient.Client) natsclient.Requester { return c }))

	for method := range reflect.TypeFor[natsclient.Client]().Methods() {
		assert.True(t, covered[method.Name], "%s belongs to a role this test does not know", method.Name)
	}
}
