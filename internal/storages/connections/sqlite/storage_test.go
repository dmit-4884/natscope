// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"errors"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// passwordSet is what the vault holds for a connection(name).
var passwordSet = map[string]string{"auth.password": "secret password"}

func newStorage(t *testing.T) (*sqlite.Storage, *secrets.Memory) {
	t.Helper()
	vault := secrets.NewMemory()
	return sqlite.New(storagetest.Open(t), vault), vault
}

// connection is a user/password connection to a local server.
func connection(name string) *entities.SavedConnection {
	return entities.SavedConnectionNew(func(c *entities.SavedConnection) {
		c.Name = name
		c.URLs = []string{"nats://localhost:4222"}
		c.Auth = &entities.AuthConfig{
			Method:   entities.AuthMethodUserPass,
			Username: new("admin"),
			Password: new("secret password"),
		}
	})
}

// fullConnection sets every field a client can.
func fullConnection() *entities.SavedConnection {
	return entities.SavedConnectionNew(func(c *entities.SavedConnection) {
		c.Name = "full"
		c.Description = new("every field")
		c.URLs = []string{"nats://b:4222", "nats://a:4222"}
		c.Auth = &entities.AuthConfig{
			Method: entities.AuthMethodCredentials, Username: new("user"), Password: new("password"), Token: new("token"),
			NkeySeed: new("seed"), Credentials: new("credentials"), JWT: new("jwt"),
		}
		c.TLS = &entities.TlsConfig{
			CaCert: new("ca"), ClientCert: new("cert"), ClientKey: new("key"), SkipVerify: true, TlsFirst: true,
		}
		c.Connection = &entities.ConnectionConfig{
			ConnectTimeout: new(7 * time.Second), ConnectionName: new("client"), InboxPrefix: new("_INBOX_me"),
			NoEcho: true, NoRandomize: true, IgnoreDiscoveredServers: true,
			JetstreamDomain: new("hub"), JetstreamAPIPrefix: new("JS.acc.API"),
		}
		c.Reconnect = &entities.ReconnectConfig{
			MaxReconnects: new(int32(-1)), ReconnectWait: new(3 * time.Second), ReconnectBufSize: new(int32(4096)),
			RetryOnFailedConnect: true,
		}
		c.Ping = &entities.PingConfig{PingInterval: new(2 * time.Minute), MaxPingsOutstanding: new(int32(3))}
		c.ReadOnly = true
		c.Label = &entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed}
	})
}

func TestSave_KeepsEveryField(t *testing.T) {
	t.Parallel()
	bare := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
		c.Name = "bare"
		c.URLs = []string{"nats://localhost:4222"}
	})

	for _, in := range []*entities.SavedConnection{fullConnection(), bare} {
		t.Run(in.Name, func(t *testing.T) {
			t.Parallel()
			storage, _ := newStorage(t)
			require.NoError(t, storage.Save(t.Context(), in))

			got, err := storage.Get(t.Context(), in.Id)
			require.NoError(t, err)
			assert.Equal(t, in, got)
		})
	}
}

func TestSave_PutsSecretsIntoVaultAlone(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	in := fullConnection()
	require.NoError(t, storage.Save(t.Context(), in))

	assert.Equal(t, []map[string]string{{
		"auth.password": "password", "auth.token": "token", "auth.nkeySeed": "seed", "auth.credentials": "credentials",
		"auth.jwt": "jwt", "tls.clientKey": "key",
	}}, vault.Sets())

	vault.Clear()
	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, &entities.AuthConfig{Method: entities.AuthMethodCredentials, Username: new("user")}, got.Auth)
	assert.Nil(t, got.TLS.ClientKey)
}

func TestSave_RefusesTakenName(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	require.NoError(t, storage.Save(t.Context(), connection("prod")))

	second := connection("prod")
	require.ErrorIs(t, storage.Save(t.Context(), second), errs.ErrConnectionNameAlreadyInUse)
	assert.Equal(t, []map[string]string{passwordSet}, vault.Sets())
}

func TestSave_StoresAllOrNone(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	a, b := connection("a"), connection("b")
	require.NoError(t, storage.Save(t.Context(), a, b))

	c, again := connection("c"), connection("a")
	require.ErrorIs(t, storage.Save(t.Context(), c, again), errs.ErrConnectionNameAlreadyInUse)

	names, err := storage.ListNames(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b"}, names)
	assert.Equal(t, []map[string]string{passwordSet, passwordSet}, vault.Sets())
}

func TestApply(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	a, b := connection("a"), connection("b")
	require.NoError(t, storage.Save(t.Context(), a, b))
	was := *a

	// The new "b" is another connection than the one it takes the name from.
	next, c := connection("b"), *a
	c.Auth = nil
	before, err := storage.Apply(t.Context(), entities.Changes[*entities.SavedConnection]{
		Save: []*entities.SavedConnection{&c, next}, Delete: []string{b.Id, "gone already"},
	})
	require.NoError(t, err)
	assert.Equal(t, entities.SavedConnections{b, &was}, before)
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.ElementsMatch(t, entities.SavedConnections{&c, next}, all)
	assert.Equal(t, []map[string]string{passwordSet}, vault.Sets(), "the secrets of the new connection alone")

	_, err = storage.Apply(t.Context(), entities.Changes[*entities.SavedConnection]{
		Save: []*entities.SavedConnection{connection("twice"), connection("twice")}, Delete: []string{next.Id},
	})
	require.ErrorIs(t, err, errs.ErrConnectionNameAlreadyInUse)
	kept, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, all, kept, "a refused set changes nothing")
	assert.Equal(t, []map[string]string{passwordSet}, vault.Sets())
}

func TestUpdate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		mutate  func(c *entities.SavedConnection)
		secrets []map[string]string
	}{
		{
			name:    "keeps the secrets of an untouched group",
			mutate:  func(c *entities.SavedConnection) { c.Description = new("renamed") },
			secrets: []map[string]string{{"auth.password": "secret password", "tls.clientKey": "key"}},
		},
		{
			name: "drops the secrets of the previous auth method",
			mutate: func(c *entities.SavedConnection) {
				c.Auth = &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("token")}
			},
			secrets: []map[string]string{{"auth.token": "token", "tls.clientKey": "key"}},
		},
		{
			name:    "drops the secrets of a removed group",
			mutate:  func(c *entities.SavedConnection) { c.Auth, c.TLS = nil, nil },
			secrets: []map[string]string{},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			storage, vault := newStorage(t)
			in := connection("prod")
			in.TLS = &entities.TlsConfig{ClientCert: new("cert"), ClientKey: new("key")}
			require.NoError(t, storage.Save(t.Context(), in))

			updated, err := storage.Update(t.Context(), in.Id, edit(tt.mutate))
			require.NoError(t, err)
			got, err := storage.Get(t.Context(), in.Id)
			require.NoError(t, err)
			assert.Equal(t, updated, got)
			assert.Equal(t, tt.secrets, vault.Sets())
		})
	}
}

func TestUpdate_Fails(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	first, second := connection("first"), connection("second")
	require.NoError(t, storage.Save(t.Context(), first))
	require.NoError(t, storage.Save(t.Context(), second))

	_, err := storage.Update(t.Context(), second.Id, edit(func(c *entities.SavedConnection) { c.Name = "first" }))
	require.ErrorIs(t, err, errs.ErrConnectionNameAlreadyInUse)
	got, err := storage.Get(t.Context(), second.Id)
	require.NoError(t, err)
	assert.Equal(t, "second", got.Name)

	_, err = storage.Update(t.Context(), "missing", edit(func(*entities.SavedConnection) { t.Error("mutate ran") }))
	require.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
}

func TestUpdate_ARefusedChangeSavesNothing(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	in := connection("prod")
	require.NoError(t, storage.Save(t.Context(), in))
	before := vault.Sets()

	refusal := errors.New("refused")
	_, err := storage.Update(t.Context(), in.Id, func(c *entities.SavedConnection) error {
		c.URLs, c.Auth.Password = []string{"nats://elsewhere:4222"}, new("another password")
		return refusal
	})

	require.ErrorIs(t, err, refusal)
	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, in, got)
	assert.Equal(t, before, vault.Sets())
}

// edit is a change of a connection that nothing refuses.
func edit(change func(*entities.SavedConnection)) func(*entities.SavedConnection) error {
	return func(c *entities.SavedConnection) error {
		change(c)
		return nil
	}
}

func TestUpdate_ConcurrentChangesAllStay(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	in := connection("prod")
	require.NoError(t, storage.Save(t.Context(), in))

	const writers = 20
	var group sync.WaitGroup
	for range writers {
		group.Go(func() {
			_, err := storage.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) {
				c.URLs = append(c.URLs, "nats://more:4222")
			}))
			assert.NoError(t, err)
		})
	}
	group.Wait()

	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Len(t, got.URLs, 1+writers)
}

// TestReads_NeverMixTwoVersions updates the server and the password of a connection together while others read it. A
// password next to the server of another version would go to the wrong place.
func TestReads_NeverMixTwoVersions(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	in := connection("prod")
	in.URLs, in.Auth.Password = []string{"nats://v0"}, new("v0")
	require.NoError(t, storage.Save(t.Context(), in))

	done := make(chan struct{})
	var group sync.WaitGroup
	for range 4 {
		group.Go(func() {
			for {
				select {
				case <-done:
					return
				default:
				}
				all, err := storage.ListAll(t.Context())
				if !assert.NoError(t, err) || !assert.Len(t, all, 1) || !assert.NotNil(t, all[0].Auth.Password) {
					return
				}
				if !assert.Equal(t, all[0].URLs[0], "nats://"+*all[0].Auth.Password) {
					return
				}
			}
		})
	}
	for i := range 200 {
		version := "v" + strconv.Itoa(i)
		_, err := storage.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) {
			c.URLs, c.Auth.Password = []string{"nats://" + version}, &version
		}))
		require.NoError(t, err)
	}
	close(done)
	group.Wait()
	assert.Equal(t, []map[string]string{{"auth.password": "v199"}}, vault.Sets())
}

func TestSaveProbe(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	in := connection("prod")
	require.NoError(t, storage.Save(t.Context(), in))
	success := &entities.ConnectionMeta{
		LastTestedAt: time.UnixMilli(1_700_000_000_123).UTC(), LastSuccess: true, LastRTTMs: new(int64(42)),
		ServerVersion: new("2.12"), ServerName: new("n1"), ServerID: new("ID1"), ClusterName: new("cluster"),
		MaxPayload: new(int64(1 << 20)), JetstreamEnabled: new(true), ConnectedURL: new("nats://a:4222"),
	}
	failure := &entities.ConnectionMeta{LastTestedAt: time.UnixMilli(1_700_000_001_000).UTC(), LastError: new("refused")}

	for _, probe := range []*entities.ConnectionMeta{success, failure} {
		require.NoError(t, storage.SaveProbe(t.Context(), in.Id, probe))
		got, err := storage.Get(t.Context(), in.Id)
		require.NoError(t, err)
		assert.Equal(t, probe, got.Meta)
		assert.Equal(t, in.UpdatedAt, got.UpdatedAt, "a probe is not an edit")
	}

	updated, err := storage.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) { c.Name = "renamed" }))
	require.NoError(t, err)
	assert.Equal(t, failure, updated.Meta, "an edit keeps the probe")

	_, err = storage.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) { c.Meta = nil }))
	require.NoError(t, err)
	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Nil(t, got.Meta, "an edit can drop the probe")

	require.ErrorIs(t, storage.SaveProbe(t.Context(), "missing", success), errs.ErrSavedConnectionNotFound)
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage, vault := newStorage(t)
	in := connection("prod")
	require.NoError(t, storage.Save(t.Context(), in))

	require.NoError(t, storage.Delete(t.Context(), in.Id))

	exists, err := storage.Exists(t.Context(), in.Id)
	require.NoError(t, err)
	assert.False(t, exists)
	assert.Empty(t, vault.Sets())
	require.ErrorIs(t, storage.Delete(t.Context(), in.Id), errs.ErrSavedConnectionNotFound)
	require.NoError(t, storage.Save(t.Context(), connection("prod")), "the name is free again")
}

func TestLockedVault_KeepsConnectionAndSecretsTogether(t *testing.T) {
	t.Parallel()
	db, vault := storagetest.Open(t), secrets.NewMemory()
	in := connection("prod")
	require.NoError(t, sqlite.New(db, vault).Save(t.Context(), in))
	locked := sqlite.New(db, storagetest.LockedVault{Vault: vault})

	added := connection("staging")
	require.ErrorIs(t, locked.Save(t.Context(), added), storagetest.ErrVaultLocked)
	exists, err := locked.Exists(t.Context(), added.Id)
	require.NoError(t, err)
	assert.False(t, exists)

	_, err = locked.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) {
		c.Name = "renamed"
		c.Auth.Password = new("another password")
	}))
	require.ErrorIs(t, err, storagetest.ErrVaultLocked)
	require.ErrorIs(t, locked.Delete(t.Context(), in.Id), storagetest.ErrVaultLocked)
	got, err := locked.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, in, got)

	_, err = locked.Update(t.Context(), in.Id, edit(func(c *entities.SavedConnection) { c.Name = "renamed" }))
	require.NoError(t, err, "a change without secrets needs no vault")
}

func TestLists(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)
	start := time.UnixMilli(1_700_000_000_000).UTC()
	for i, name := range []string{"b", "c", "a"} {
		in := connection(name)
		in.CreatedAt = start.Add(time.Duration(i) * time.Second)
		require.NoError(t, storage.Save(t.Context(), in))
	}
	names := func(items entities.SavedConnections) []string {
		out := make([]string, len(items))
		for i, c := range items {
			out[i] = c.Name
			assert.Equal(t, new("secret password"), c.Auth.Password)
		}
		return out
	}

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []string{"b", "c", "a"}, names(all))

	sorted, err := storage.ListNames(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b", "c"}, sorted)

	in := &entities.SavedConnectionsList{Limit: new(int64(2)), IncludeTotalCount: true}
	page, err := storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "c"}, names(page.Items))
	assert.Equal(t, new(int64(3)), page.Total)
	require.NotNil(t, page.NextCursor)

	in.Cursor = *page.NextCursor
	page, err = storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"b"}, names(page.Items))
	assert.Nil(t, page.NextCursor)
}

func TestLostSecrets_StayMarkedUntilEnteredAgain(t *testing.T) {
	t.Parallel()

	edits := []struct {
		name string
		edit func(c *entities.SavedConnection)
		want bool
	}{
		{name: "another name", edit: func(c *entities.SavedConnection) { c.Name = "renamed" }, want: true},
		{name: "the password again", edit: func(c *entities.SavedConnection) { c.Auth.Password = new("again") }},
		{name: "no authentication", edit: func(c *entities.SavedConnection) { c.Auth = nil }},
	}
	for _, tt := range edits {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			storage, vault := newStorage(t)
			saved := connection("prod")
			require.NoError(t, storage.Save(t.Context(), saved))
			got, err := storage.Get(t.Context(), saved.Id)
			require.NoError(t, err)
			assert.False(t, got.SecretsMissing)

			vault.Clear()
			got, err = storage.Get(t.Context(), saved.Id)
			require.NoError(t, err)
			assert.True(t, got.SecretsMissing)

			updated, err := storage.Update(t.Context(), saved.Id, edit(tt.edit))
			require.NoError(t, err)
			assert.Equal(t, tt.want, updated.SecretsMissing)
			got, err = storage.Get(t.Context(), saved.Id)
			require.NoError(t, err)
			assert.Equal(t, tt.want, got.SecretsMissing)
		})
	}
}
