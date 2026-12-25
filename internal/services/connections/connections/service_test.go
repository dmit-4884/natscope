// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
)

// --- Mocks ---

type mockStorage struct {
	saveErr    error
	getResult  *entities.SavedConnection
	getErr     error
	listResult *entities.List[entities.SavedConnections]
	listErr    error
	updateErr  error
	deleteErr  error

	saveCalled   bool
	saveInput    *entities.SavedConnection
	getCalled    bool
	getID        string
	updateCalled bool
	updateInput  *entities.SavedConnection
	probe        *entities.ConnectionMeta
	deleteCalled bool
	deleteID     string
	exists       bool
	names        []string
	applied      entities.Changes[*entities.SavedConnection]
	before       entities.SavedConnections
}

func (m *mockStorage) Save(_ context.Context, in ...*entities.SavedConnection) error {
	m.saveCalled = true
	m.saveInput = in[0]
	return m.saveErr
}
func (m *mockStorage) Apply(_ context.Context, in entities.Changes[*entities.SavedConnection]) (entities.SavedConnections, error) {
	m.applied = in
	return m.before, m.saveErr
}
func (m *mockStorage) Get(_ context.Context, id string) (*entities.SavedConnection, error) {
	m.getCalled = true
	m.getID = id
	return m.getResult, m.getErr
}
func (m *mockStorage) List(_ context.Context, _ *entities.SavedConnectionsList) (*entities.List[entities.SavedConnections], error) {
	return m.listResult, m.listErr
}

// Update loads getResult, applies mutate and returns updateErr, like the real storage's transaction.
func (m *mockStorage) Update(
	_ context.Context,
	_ string,
	mutate func(*entities.SavedConnection) error,
) (*entities.SavedConnection, error) {
	m.updateCalled = true
	if m.getErr != nil {
		return nil, m.getErr
	}
	existing := m.getResult
	if existing == nil {
		existing = entities.SavedConnectionNew()
	}
	if err := mutate(existing); err != nil {
		return nil, err
	}
	m.updateInput = existing
	if m.updateErr != nil {
		return nil, m.updateErr
	}
	return existing, nil
}
func (m *mockStorage) SaveProbe(ctx context.Context, _ string, probe *entities.ConnectionMeta) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	m.probe = probe
	return nil
}
func (m *mockStorage) ListAll(context.Context) (entities.SavedConnections, error) {
	return m.listResult.Items, m.listErr
}
func (m *mockStorage) ListNames(context.Context) ([]string, error) { return m.names, m.listErr }
func (m *mockStorage) Delete(_ context.Context, id string) error {
	m.deleteCalled = true
	m.deleteID = id
	return m.deleteErr
}
func (m *mockStorage) Exists(_ context.Context, _ string) (bool, error) {
	return m.exists, nil
}

// mockLayouts is an in-memory sidebar layout store.
type mockLayouts struct {
	layouts   map[string]*entities.SidebarLayout
	updateErr error
}

func (m *mockLayouts) Get(_ context.Context, connectionID string) (*entities.SidebarLayout, error) {
	if l, ok := m.layouts[connectionID]; ok {
		return l, nil
	}
	return nil, errs.ErrSidebarLayoutNotFound
}

func (m *mockLayouts) Update(
	ctx context.Context,
	connectionID string,
	mutate func(*entities.SidebarLayout),
) (*entities.SidebarLayout, error) {
	if m.updateErr != nil {
		return nil, m.updateErr
	}
	existing, err := m.Get(ctx, connectionID)
	if err != nil {
		existing = &entities.SidebarLayout{ConnectionID: connectionID}
	}
	mutate(existing)
	if m.layouts == nil {
		m.layouts = map[string]*entities.SidebarLayout{}
	}
	m.layouts[connectionID] = existing
	return existing, nil
}

// mockNATSService embeds natssvc.ConnectionManager — the only role
// connections.Service depends on — and overrides the two methods it exercises.
type mockNATSService struct {
	natssvc.ConnectionManager

	disconnected []string

	testResult *entities.TestConnectionResult
	testErr    error
	testInput  *entities.TestConnectionRequest
	onTest     func()
}

func (m *mockNATSService) DisconnectFromPool(id string) {
	m.disconnected = append(m.disconnected, id)
}

func (m *mockNATSService) TestConnection(_ context.Context, in *entities.TestConnectionRequest) (*entities.TestConnectionResult, error) {
	m.testInput = in
	if m.onTest != nil {
		m.onTest()
	}
	return m.testResult, m.testErr
}

// Compile-time interface check
var _ natssvc.ConnectionManager = (*mockNATSService)(nil)

// --- Tests ---

func TestService_Create(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		input   *entities.SavedConnectionCreate
		saveErr error
		wantErr error
	}{
		{
			name: "Success",
			input: &entities.SavedConnectionCreate{
				Name: "test-conn",
				URLs: []string{"nats://localhost:4222"},
			},
		},
		{
			name: "StorageError_DuplicateName",
			input: &entities.SavedConnectionCreate{
				Name: "dup-name",
				URLs: []string{"nats://localhost:4222"},
			},
			saveErr: errs.ErrConnectionNameAlreadyInUse,
			wantErr: errs.ErrConnectionNameAlreadyInUse,
		},
		{
			name: "StorageError_Generic",
			input: &entities.SavedConnectionCreate{
				Name: "test",
				URLs: []string{"nats://localhost:4222"},
			},
			saveErr: errors.New("db error"),
			wantErr: errors.New("db error"),
		},
		{
			// Regression: buf.validate min_len=1 passes on the raw request, but
			// the normalizer trims "   " to "". The service must reject it
			// instead of persisting an empty name.
			name: "WhitespaceOnlyName_Rejected",
			input: &entities.SavedConnectionCreate{
				Name: "   ",
				URLs: []string{"nats://localhost:4222"},
			},
			wantErr: errs.ErrConnectionNameRequired,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			store := &mockStorage{saveErr: tt.saveErr}
			svc := New(store, &mockLayouts{}, nil, true)

			result, err := svc.Create(t.Context(), tt.input)

			if tt.wantErr != nil {
				require.Error(t, err)
				if errors.Is(tt.wantErr, errs.ErrConnectionNameAlreadyInUse) {
					assert.ErrorIs(t, err, errs.ErrConnectionNameAlreadyInUse)
				}
				if errors.Is(tt.wantErr, errs.ErrConnectionNameRequired) {
					assert.ErrorIs(t, err, errs.ErrConnectionNameRequired)
					assert.False(t, store.saveCalled, "storage.Save must not be called for an invalid name")
				}
				assert.Nil(t, result)
			} else {
				require.NoError(t, err)
				require.NotNil(t, result)
				assert.NotEmpty(t, result.Id)
				assert.True(t, store.saveCalled, "storage.Save should be called")
			}
		})
	}
}

func TestService_Get(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		conn := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.Name = "found"
		})
		store := &mockStorage{getResult: conn}
		svc := New(store, &mockLayouts{}, nil, true)

		result, err := svc.Get(t.Context(), conn.Id)
		require.NoError(t, err)
		assert.Equal(t, "found", result.Name)
	})

	t.Run("NotFound", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{getErr: errs.ErrSavedConnectionNotFound}
		svc := New(store, &mockLayouts{}, nil, true)

		result, err := svc.Get(t.Context(), "nonexistent")
		assert.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
		assert.Nil(t, result)
	})
}

func TestService_List(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		expected := &entities.List[entities.SavedConnections]{
			Items:      entities.SavedConnections{{Id: "1"}},
			NextCursor: new("next"),
		}
		store := &mockStorage{listResult: expected}
		svc := New(store, &mockLayouts{}, nil, true)

		result, err := svc.List(t.Context(), &entities.SavedConnectionsList{})
		require.NoError(t, err)
		assert.Len(t, result.Items, 1)
		require.NotNil(t, result.NextCursor)
		assert.Equal(t, "next", *result.NextCursor)
	})

	t.Run("StorageError", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{listErr: errors.New("db error")}
		svc := New(store, &mockLayouts{}, nil, true)

		_, err := svc.List(t.Context(), &entities.SavedConnectionsList{})
		assert.Error(t, err)
	})
}

func TestService_Update(t *testing.T) {
	t.Parallel()

	t.Run("a new name and label keep the NATS connection", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name, c.URLs = "local", []string{"nats://a:4222"} })
		natsSvc := &mockNATSService{}
		svc := New(&mockStorage{getResult: existing}, &mockLayouts{}, natsSvc, true)

		updated, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{
			Id: existing.Id, Name: new("moved"), Label: &entities.ConnectionLabel{Text: "STAGE"},
		})

		require.NoError(t, err)
		assert.Equal(t, "moved", updated.Name)
		assert.Empty(t, natsSvc.disconnected)
	})

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.Name = "old"
			c.URLs = []string{"nats://old:4222"}
			c.Meta = &entities.ConnectionMeta{LastError: new("old:4222 refused")}
		})
		store := &mockStorage{getResult: existing}
		natsSvc := &mockNATSService{}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		result, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{
			Id:   existing.Id,
			Name: new("new"),
			URLs: []string{"nats://new:4222"},
		})

		require.NoError(t, err)
		require.NotNil(t, result)
		assert.Equal(t, "new", result.Name)
		assert.True(t, store.updateCalled)
		assert.Nil(t, result.Meta, "the last test was of the old server")
		assert.Equal(t, []string{existing.Id}, natsSvc.disconnected, "the next call connects with the new settings")
	})

	t.Run("another server does not get the stored password", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.URLs = []string{"nats://home:4222"}
			c.Auth = &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("ann"), Password: new("stored")}
		})
		natsSvc := &mockNATSService{}
		svc := New(&mockStorage{getResult: existing}, &mockLayouts{}, natsSvc, true)
		update := func(url string) error {
			_, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: existing.Id, URLs: []string{url}})
			return err
		}

		require.ErrorIs(t, update("nats://away:4222"), errs.ErrConnectionSecretsForSavedServers)
		assert.Empty(t, natsSvc.disconnected, "the live connection goes on")

		require.NoError(t, update("nats://ann:typed@away:4222"), "a password in the address is entered anew")
		assert.Equal(t, []string{"nats://away:4222"}, existing.URLs)
		assert.Equal(t, new("typed"), existing.Auth.Password)
	})

	t.Run("GetFails_NotFound", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{getErr: errs.ErrSavedConnectionNotFound}
		svc := New(store, &mockLayouts{}, nil, true)

		_, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: "x"})
		assert.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
	})

	t.Run("UpdateFails", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew()
		store := &mockStorage{
			getResult: existing,
			updateErr: errs.ErrSavedConnectionNotFound,
		}
		svc := New(store, &mockLayouts{}, nil, true)

		_, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: existing.Id})
		assert.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
	})
}

func TestService_Delete(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew()
		store := &mockStorage{getResult: existing}
		natsSvc := &mockNATSService{}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		err := svc.Delete(t.Context(), existing.Id)
		require.NoError(t, err)
		assert.True(t, store.deleteCalled)
		assert.Equal(t, existing.Id, store.deleteID)
		assert.Equal(t, []string{existing.Id}, natsSvc.disconnected)
	})

	t.Run("StorageError", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{deleteErr: errors.New("db error")}
		svc := New(store, &mockLayouts{}, nil, true)

		err := svc.Delete(t.Context(), "conn-1")
		assert.Error(t, err)
	})

}

func TestService_Import(t *testing.T) {
	t.Parallel()
	saved := func(name string) *entities.SavedConnection {
		return entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name, c.URLs = name, []string{"nats://h:4222"} })
	}
	renamed, moved, deleted := saved("renamed"), saved("moved"), saved("deleted")
	store, nats := &mockStorage{before: entities.SavedConnections{renamed, moved, deleted}}, &mockNATSService{}
	svc := New(store, &mockLayouts{}, nats, true)
	label, urls := *renamed, *moved
	label.Description, urls.URLs = new("new"), []string{"nats://elsewhere:4222"}
	changes := entities.Changes[*entities.SavedConnection]{Save: []*entities.SavedConnection{&label, &urls}, Delete: []string{deleted.Id}}

	finish, err := svc.Import(t.Context(), changes)
	require.NoError(t, err)
	assert.Equal(t, changes, store.applied)
	assert.Empty(t, nats.disconnected, "nothing is closed before the commit")
	finish()
	assert.Equal(t, []string{moved.Id, deleted.Id}, nats.disconnected)

	store.saveErr = errors.New("disk full")
	_, err = svc.Import(t.Context(), changes)
	require.ErrorIs(t, err, store.saveErr)
}

// TestService_CountsTheServersOfAList checks the limit of the contract on entries that hold several servers.
func TestService_CountsTheServersOfAList(t *testing.T) {
	t.Parallel()
	entry := func(count int) []string { return []string{strings.Repeat("nats://h,", count)} }
	svc := New(&mockStorage{}, &mockLayouts{}, &mockNATSService{}, true)

	_, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{Name: "c", URLs: entry(maxServers)})
	require.NoError(t, err)
	_, err = svc.Create(t.Context(), &entities.SavedConnectionCreate{Name: "c", URLs: entry(maxServers + 1)})
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
	_, err = svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: "c", URLs: entry(maxServers + 1)})
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
}

func TestService_Duplicate(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		existing := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.Name = "original"
			c.URLs = []string{"nats://localhost:4222"}
			c.Auth = &entities.AuthConfig{
				Method: entities.AuthMethodToken,
				Token:  new("secret"),
			}
		})
		store := &mockStorage{getResult: existing}
		svc := New(store, &mockLayouts{}, nil, true)

		result, err := svc.Duplicate(t.Context(), existing.Id, "copy")
		require.NoError(t, err)
		require.NotNil(t, result)
		assert.Equal(t, "copy", result.Name)
		assert.Equal(t, existing.URLs, result.URLs)
		assert.Equal(t, existing.Auth, result.Auth)
		assert.NotEqual(t, existing.Id, result.Id)
		assert.True(t, store.saveCalled)
	})

	t.Run("SourceNotFound", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{getErr: errs.ErrSavedConnectionNotFound}
		svc := New(store, &mockLayouts{}, nil, true)

		_, err := svc.Duplicate(t.Context(), "nonexistent", "copy")
		assert.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
	})
}

func TestService_TestConnection(t *testing.T) {
	t.Parallel()

	stored := func() *entities.SavedConnection {
		return entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.URLs = []string{"nats://home:4222"}
			c.Auth = &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("ann"), Password: new("stored")}
		})
	}
	typed := func(user string, password *string) *entities.AuthConfig {
		return &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: &user, Password: password}
	}
	for name, tc := range map[string]struct {
		urls         []string
		auth         *entities.AuthConfig
		wantAuth     *entities.AuthConfig
		refused      bool
		wantRecorded bool
	}{
		"as it is saved":                       {[]string{"nats://home:4222"}, typed("ann", nil), typed("ann", new("stored")), false, true},
		"without the credentials":              {[]string{"nats://home:4222"}, nil, typed("ann", new("stored")), false, true},
		"a password typed anew":                {[]string{"nats://home:4222"}, typed("ann", new("typed")), typed("ann", new("typed")), false, false},
		"no authentication":                    {[]string{"nats://home:4222"}, &entities.AuthConfig{}, nil, false, false},
		"another server, all typed":            {[]string{"nats://away:4222"}, typed("ann", new("typed")), typed("ann", new("typed")), false, false},
		"another server, the stored password":  {[]string{"nats://away:4222"}, typed("ann", nil), nil, true, false},
		"another server without a word of it":  {[]string{"nats://away:4222"}, nil, nil, true, false},
		"one more server, the stored password": {[]string{"nats://home:4222", "nats://away:4222"}, typed("ann", nil), nil, true, false},
	} {
		t.Run("ConnectionID_TestsWhatTheFormHolds/"+name, func(t *testing.T) {
			t.Parallel()
			store := &mockStorage{getResult: stored()}
			natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}}
			svc := New(store, &mockLayouts{}, natsSvc, true)

			_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{ConnectionID: "c", URLs: tc.urls, Auth: tc.auth})
			if tc.refused {
				require.ErrorIs(t, err, errs.ErrConnectionSecretsForSavedServers)
				assert.Nil(t, natsSvc.testInput)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.urls, natsSvc.testInput.URLs)
			assert.Equal(t, tc.wantAuth, natsSvc.testInput.Auth)
			assert.Equal(t, tc.wantRecorded, store.probe != nil)
		})
	}

	t.Run("ConnectionID_LostCredentialsCanBeTypedAnew", func(t *testing.T) {
		t.Parallel()
		lost := stored()
		lost.Auth.Password, lost.SecretsMissing = nil, true
		natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}}
		svc := New(&mockStorage{getResult: lost}, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{ConnectionID: "c", Auth: typed("ann", nil)})
		require.ErrorIs(t, err, errs.ErrConnectionSecretsMissing)
		_, err = svc.TestConnection(t.Context(), &entities.TestConnectionRequest{ConnectionID: "c", Auth: typed("ann", new("typed"))})
		require.NoError(t, err)
		_, err = svc.TestConnection(t.Context(), &entities.TestConnectionRequest{ConnectionID: "c", Auth: &entities.AuthConfig{}})
		require.NoError(t, err, "a login without credentials needs none")
	})

	t.Run("ConnectionID_KeepsTheEditedConnectionSettings", func(t *testing.T) {
		t.Parallel()
		saved := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.URLs = []string{"nats://trusted:4222"}
			c.Connection = &entities.ConnectionConfig{JetstreamDomain: new("hub"), ConnectTimeout: new(5 * time.Second)}
		})
		store := &mockStorage{getResult: saved}
		natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{
			ConnectionID: saved.Id,
			URLs:         []string{"nats://edited:4222"},
			Connection:   &entities.ConnectionConfig{JetstreamDomain: new("leaf"), ConnectTimeout: new(2 * time.Second)},
		})

		require.NoError(t, err)
		require.NotNil(t, natsSvc.testInput.Connection)
		assert.Equal(t, "leaf", *natsSvc.testInput.Connection.JetstreamDomain)
		assert.Equal(t, new(2*time.Second), natsSvc.testInput.ConnectTimeout)
		assert.Equal(t, []string{"nats://edited:4222"}, natsSvc.testInput.URLs)
		assert.Nil(t, store.probe, "a test of unsaved settings is not the saved connection's result")
	})

	t.Run("ConnectionID_TheSavedSettingsRecordTheResult", func(t *testing.T) {
		t.Parallel()
		saved := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.URLs = []string{"nats://trusted:4222"}
			c.Connection = &entities.ConnectionConfig{JetstreamDomain: new("hub")}
		})
		store := &mockStorage{getResult: saved}
		natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{
			ConnectionID: saved.Id,
			Connection:   &entities.ConnectionConfig{JetstreamDomain: new("hub"), InboxPrefix: new("")},
		})

		require.NoError(t, err)
		assert.NotNil(t, store.probe)
	})

	t.Run("ConnectionID_RecordsTheResultWhenTheClientHasGone", func(t *testing.T) {
		t.Parallel()
		ctx, cancel := context.WithCancel(t.Context())
		store := &mockStorage{getResult: entities.SavedConnectionNew()}
		natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}, onTest: cancel}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(ctx, &entities.TestConnectionRequest{ConnectionID: store.getResult.Id})

		require.NoError(t, err)
		assert.NotNil(t, store.probe)
	})

	t.Run("NoConnectionID_SkipsOverlayAndRecord", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		natsSvc := &mockNATSService{
			testResult: &entities.TestConnectionResult{Success: true},
		}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{
			URLs: []string{"nats://ad-hoc:4222"},
		})

		require.NoError(t, err)
		require.NotNil(t, natsSvc.testInput)
		assert.Equal(t, []string{"nats://ad-hoc:4222"}, natsSvc.testInput.URLs)
		assert.False(t, store.getCalled, "no stored config lookup without ConnectionID")
		assert.Nil(t, store.probe, "no Meta write without ConnectionID")
	})
}

// TestService_LiftsURLCredentials pins the security invariant: credentials
// embedded in a server URL never reach the database. They are moved into the
// auth config, whose secrets go to the vault.
func TestService_LiftsURLCredentials(t *testing.T) {
	t.Parallel()

	t.Run("Create_UserPassword", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		conn, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
			Name: "c",
			URLs: []string{"nats://bob:s3cr3t@h1:4222"},
		})

		require.NoError(t, err)
		assert.Equal(t, []string{"nats://h1:4222"}, conn.URLs)
		require.NotNil(t, conn.Auth)
		assert.Equal(t, entities.AuthMethodUserPass, conn.Auth.Method)
		assert.Equal(t, "bob", *conn.Auth.Username)
		assert.Equal(t, "s3cr3t", *conn.Auth.Password)

		require.NotNil(t, store.saveInput)
		assert.NotContains(t, store.saveInput.URLsString(), "s3cr3t",
			"the persisted document must not carry the secret in its URLs")
	})

	t.Run("Create_BareTokenBecomesTokenAuth", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		conn, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
			Name: "c",
			URLs: []string{"nats://tok3n@h1:4222"},
		})

		require.NoError(t, err)
		assert.Equal(t, []string{"nats://h1:4222"}, conn.URLs)
		require.NotNil(t, conn.Auth)
		assert.Equal(t, entities.AuthMethodToken, conn.Auth.Method)
		assert.Equal(t, "tok3n", *conn.Auth.Token)
	})

	t.Run("Create_CleanURLLeavesAuthUntouched", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		conn, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
			Name: "c",
			URLs: []string{"nats://h1:4222"},
			Auth: &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("explicit")},
		})

		require.NoError(t, err)
		assert.Equal(t, []string{"nats://h1:4222"}, conn.URLs)
		require.NotNil(t, conn.Auth)
		assert.Equal(t, "explicit", *conn.Auth.Token)
	})

	t.Run("Create_ConflictWithExplicitAuth", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		_, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
			Name: "c",
			URLs: []string{"nats://bob:s3cr3t@h1:4222"},
			Auth: &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("explicit")},
		})

		require.ErrorIs(t, err, errs.ErrConnectionURLCredentialsConflict)
		assert.False(t, store.saveCalled, "nothing may be persisted on conflict")
	})

	t.Run("Create_MixedCredentialsAcrossURLs", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		_, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
			Name: "c",
			URLs: []string{"nats://bob:s3cr3t@h1:4222", "nats://eve:hunter2@h2:4222"},
		})

		require.ErrorIs(t, err, errs.ErrConnectionURLCredentialsMixed)
		assert.False(t, store.saveCalled, "nothing may be persisted on mixed credentials")
	})

	t.Run("Update_LiftsIntoAuth", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{
			getResult: connWith(func(c *entities.SavedConnection) {
				c.Name = "c"
				c.URLs = []string{"nats://old:4222"}
			}),
		}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		conn, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{
			Id:   "id",
			URLs: []string{"nats://bob:s3cr3t@h1:4222"},
		})

		require.NoError(t, err)
		assert.Equal(t, []string{"nats://h1:4222"}, conn.URLs)
		require.NotNil(t, conn.Auth)
		assert.Equal(t, "s3cr3t", *conn.Auth.Password)

		require.NotNil(t, store.updateInput)
		assert.NotContains(t, store.updateInput.URLsString(), "s3cr3t")
	})

	t.Run("Update_NilURLsIsStillNoChange", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{
			getResult: connWith(func(c *entities.SavedConnection) {
				c.Name = "c"
				c.URLs = []string{"nats://kept:4222"}
			}),
		}
		svc := New(store, &mockLayouts{}, &mockNATSService{}, true)

		conn, err := svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: "id"})

		require.NoError(t, err)
		assert.Equal(t, []string{"nats://kept:4222"}, conn.URLs)
	})

	t.Run("TestConnection_AdHocURLIsCleaned", func(t *testing.T) {
		t.Parallel()
		store := &mockStorage{}
		natsSvc := &mockNATSService{testResult: &entities.TestConnectionResult{Success: true}}
		svc := New(store, &mockLayouts{}, natsSvc, true)

		_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{
			URLs: []string{"nats://bob:s3cr3t@h1:4222"},
		})

		require.NoError(t, err)
		require.NotNil(t, natsSvc.testInput)
		assert.Equal(t, []string{"nats://h1:4222"}, natsSvc.testInput.URLs)
		require.NotNil(t, natsSvc.testInput.Auth)
		assert.Equal(t, "s3cr3t", *natsSvc.testInput.Auth.Password)
	})
}

// connWith builds a saved connection for storage mocks.
func connWith(init func(*entities.SavedConnection)) *entities.SavedConnection {
	return entities.SavedConnectionNew(init)
}

func TestService_ValidateCreateChecksWhatCreateWouldWithoutSaving(t *testing.T) {
	t.Parallel()
	bad := map[string]*entities.SavedConnectionCreate{
		"blank name":        {Name: "  ", URLs: []string{"nats://h:4222"}},
		"long label":        {Name: "c", URLs: []string{"nats://h:4222"}, Label: &entities.ConnectionLabel{Text: "seventeen-chars-x", Color: entities.LabelColorRed}},
		"credentials twice": {Name: "c", URLs: []string{"nats://u:p@h:4222"}, Auth: &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("t")}},
	}
	for name, in := range bad {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			storage := &mockStorage{}
			svc := New(storage, &mockLayouts{}, &mockNATSService{}, true)

			require.Error(t, svc.ValidateCreate(in))
			assert.False(t, storage.saveCalled)
		})
	}

	storage := &mockStorage{}
	svc := New(storage, &mockLayouts{}, &mockNATSService{}, true)
	require.NoError(t, svc.ValidateCreate(&entities.SavedConnectionCreate{Name: "c", URLs: []string{"nats://h:4222"}}))
	assert.False(t, storage.saveCalled)
}

func TestService_RejectsALabelTheFormWouldNot(t *testing.T) {
	t.Parallel()
	bad := map[string]*entities.ConnectionLabel{
		"too long":       {Text: "seventeen-chars-x", Color: entities.LabelColorRed},
		"bidi override":  {Text: "pr‮od", Color: entities.LabelColorRed},
		"control char":   {Text: "pr\x07od", Color: entities.LabelColorRed},
		"unknown colour": {Text: "PROD", Color: entities.LabelColor(99)},
	}
	for name, label := range bad {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			svc := New(&mockStorage{}, &mockLayouts{}, &mockNATSService{}, true)

			_, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{Name: "c", URLs: []string{"nats://h:4222"}, Label: label})
			require.ErrorIs(t, err, errs.ErrConnectionLabelInvalid)
			_, err = svc.Update(t.Context(), &entities.SavedConnectionUpdate{Id: "c1", Label: label})
			require.ErrorIs(t, err, errs.ErrConnectionLabelInvalid)
		})
	}

	svc := New(&mockStorage{}, &mockLayouts{}, &mockNATSService{}, true)
	_, err := svc.Create(t.Context(), &entities.SavedConnectionCreate{
		Name: "c", URLs: []string{"nats://h:4222"}, Label: &entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed},
	})
	require.NoError(t, err)
}

func TestLostSecrets_StopEveryUse(t *testing.T) {
	t.Parallel()
	lost := &entities.SavedConnection{
		Name: "prod", URLs: []string{"nats://h"}, SecretsMissing: true,
		// The password is still there, the client key is not.
		Auth: &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("ann"), Password: new("stored")},
		TLS:  &entities.TlsConfig{ClientCert: new("cert")},
	}
	svc := New(&mockStorage{getResult: lost}, &mockLayouts{}, &mockNATSService{}, false)

	_, err := svc.TestConnection(t.Context(), &entities.TestConnectionRequest{ConnectionID: "c"})
	require.ErrorIs(t, err, errs.ErrConnectionSecretsMissing)
	_, err = svc.Duplicate(t.Context(), "c", "copy")
	require.ErrorIs(t, err, errs.ErrConnectionSecretsMissing)
}
