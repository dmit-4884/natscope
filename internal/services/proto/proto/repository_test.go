// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func TestLiftRepositoryToken(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		repository string
		token      *string
		named      bool
		want       string
		wantToken  *string
	}{
		{"no secret", "https://host/shop.git", nil, false, "https://host/shop.git", nil},
		{"a token of its own", "https://host/shop.git", new("t"), false, "https://host/shop.git", new("t")},
		{"a password moves out", "https://ann:pw@host/shop.git", nil, false, "https://ann@host/shop.git", new("pw")},
		{"a password over http", "http://ann:pw@host/shop.git", nil, false, "http://ann@host/shop.git", new("pw")},
		{"a scheme in capitals", "HTTPS://ann:pw@host/shop.git", nil, false, "https://ann@host/shop.git", new("pw")},
		{"an http scheme in capitals", "HTTP://ann:pw@host/shop.git", nil, false, "http://ann@host/shop.git", new("pw")},
		{"an escaped password", "https://ann:p%40w%2F@host/shop.git", nil, false, "https://ann@host/shop.git", new("p@w/")},
		{"a password without a user", "https://:pw@host/shop.git", nil, false, "https://host/shop.git", new("pw")},
		{"a password replaces the stored token", "https://ann:pw@host/shop.git", nil, true, "https://ann@host/shop.git", new("pw")},
		{"a lone user name is the token", "https://pat@host/shop.git", nil, false, "https://host/shop.git", new("pat")},
		{"a lone user name and an empty token", "https://pat@host/shop.git", new(""), false, "https://host/shop.git", new("pat")},
		{"a user name with an empty password", "https://pat:@host/shop.git", nil, false, "https://host/shop.git", new("pat")},
		{"a user name with a token", "https://ann@host/shop.git", new("t"), false, "https://ann@host/shop.git", new("t")},
		{"a user name with a stored token", "https://ann@host/shop.git", nil, true, "https://ann@host/shop.git", nil},
		{"an empty password keeps the stored token", "https://ann:@host/shop.git", nil, true, "https://ann:@host/shop.git", nil},
		{"an empty user name", "https://@host/shop.git", nil, false, "https://@host/shop.git", nil},
		{"an @ in the path", "https://host/a%40b/shop.git", nil, false, "https://host/a%40b/shop.git", nil},
		{"scp-like", "git@host:team/shop.git", nil, false, "git@host:team/shop.git", nil},
		{"ssh", "ssh://git@host/shop.git", nil, false, "ssh://git@host/shop.git", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			repository, token, err := liftRepositoryToken(tt.repository, tt.token, tt.named)
			require.NoError(t, err)
			assert.Equal(t, tt.want, repository)
			assert.Equal(t, tt.wantToken, token)
		})
	}
}

func TestLiftRepositoryToken_Refuses(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		repository string
		token      *string
		want       string
	}{
		{"nothing", "", nil, "needs the URL"},
		{"a secret in both places", "https://ann:SECRET@host/shop.git", new("t"), "keep one"},
		{"a query", "https://host/shop.git?private_token=SECRET", nil, "no query"},
		{"a query over http in capitals", "HTTP://host/shop.git?private_token=SECRET", nil, "no query"},
		{"a password over ssh", "ssh://git:SECRET@host/shop.git", nil, "ssh agent"},
		{"a password over ssh in capitals", "SSH://git:SECRET@host/shop.git", nil, "ssh agent"},
		{"a password with a slash", "https://ann:12/SECRET@host/shop.git", nil, "%2F"},
		{"a password with a hash", "https://ann:12#SECRET@host/shop.git", nil, "%23"},
		{"a password with a question mark", "https://ann:12?SECRET@host/shop.git", nil, "%3F"},
		{"a password with an @ and a slash", "https://ann:x@y/SECRET@host/shop.git", nil, "%40"},
		{"a password with a slash over ssh", "ssh://git:12/SECRET@host/shop.git", nil, "%2F"},
		{"a URL that does not parse", "https://ann:SEC%RET@host/shop.git", nil, "cannot be read"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, _, err := liftRepositoryToken(tt.repository, tt.token, false)
			require.ErrorIs(t, err, errs.ErrInvalidRequest)
			require.ErrorContains(t, err, tt.want)
			assert.NotContains(t, err.Error(), "SEC")
		})
	}
}

func TestSource_KeepsThePasswordOfItsURLAsTheToken(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)

	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "shop", SourceType: entities.SourceTypeGit, Repository: "https://ann:first@host/shop.git",
	})
	require.NoError(t, err)
	assert.Equal(t, "https://ann@host/shop.git", src.Repository)
	assert.Equal(t, "https://ann:first@host/shop.git", src.AuthenticatedURL())

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: new("https://bob@host/store.git")})
	require.NoError(t, err)
	assert.Equal(t, "https://bob:first@host/store.git", src.AuthenticatedURL(), "the stored token stays, under the new user")

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: new("https://bob:second@host/store.git")})
	require.NoError(t, err)
	assert.Equal(t, "https://bob@host/store.git", src.Repository)
	assert.Equal(t, new("second"), src.Token)

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: new("https://pat@host/store.git"), Token: new("")})
	require.NoError(t, err)
	assert.Equal(t, "https://host/store.git", src.Repository)
	assert.Equal(t, new("pat"), src.Token, "with its token removed, the source takes the user name as one")
}

func TestCreateSource_TakesTheUserOfAnExportedRepository(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	tests := []struct {
		name string
		in   entities.ProtoSourceCreate
		want string
	}{
		{"apart from the URL", entities.ProtoSourceCreate{Repository: "https://host/shop.git", Username: "ann"}, "https://ann@host/shop.git"},
		{"in the URL as well", entities.ProtoSourceCreate{Repository: "https://ann@host/shop.git", Username: "ann"}, "https://ann@host/shop.git"},
		{"of an ssh repository", entities.ProtoSourceCreate{Repository: "git@host:shop.git", Username: "ann"}, "git@host:shop.git"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tt.in.Name, tt.in.SourceType = tt.name, entities.SourceTypeGit
			require.NoError(t, env.svc.ValidateCreateSource(&tt.in))
			src, err := env.svc.CreateSource(t.Context(), &tt.in)
			require.NoError(t, err)
			assert.Equal(t, tt.want, src.Repository)
			assert.Nil(t, src.Token)
		})
	}
}

func TestUpdateSource_KeepsTheUserOfAnUnchangedRepository(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "imported", SourceType: entities.SourceTypeGit, Repository: "https://host/shop.git", Username: "ann",
	})
	require.NoError(t, err)

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Name: new("shop"), Repository: &src.Repository})
	require.NoError(t, err)
	assert.Equal(t, "https://ann@host/shop.git", src.Repository)
	assert.Nil(t, src.Token)

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: &src.Repository, Token: new("pw")})
	require.NoError(t, err)
	assert.Equal(t, "https://ann:pw@host/shop.git", src.AuthenticatedURL())

	src, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: &src.Repository, Token: new("")})
	require.NoError(t, err)
	assert.Equal(t, "https://ann@host/shop.git", src.Repository)
	assert.Nil(t, src.Token, "the token goes, the user stays")
}

// TestUpdateSource_ATokenStaysWithItsServer moves a repository about and looks where its token would go.
func TestUpdateSource_ATokenStaysWithItsServer(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name       string
		sourceType entities.SourceType
		from, to   string
		keeps      bool
	}{
		{"another repository", entities.SourceTypeGit, "https://host/a.git", "https://host/b.git", true},
		{"the default port", entities.SourceTypeGit, "https://host/a.git", "https://HOST:443/a.git", true},
		{"another user", entities.SourceTypeGit, "https://ann@host/a.git", "https://bob@host/a.git", true},
		{"another host", entities.SourceTypeGit, "https://host/a.git", "https://other/a.git", false},
		{"another host under a user", entities.SourceTypeGit, "https://ann@host/a.git", "https://ann@other/a.git", false},
		{"another port", entities.SourceTypeGit, "http://host:1/a.git", "http://host:2/a.git", false},
		{"no encryption", entities.SourceTypeGit, "https://host/a.git", "http://host/a.git", false},
		{"another module", entities.SourceTypeBSR, "buf.build/acme/a", "https://buf.build/acme/b", true},
		{"another registry", entities.SourceTypeBSR, "buf.build/acme/a", "buf.example.com/acme/a", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			env := newTestEnv(t)
			src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
				Name: "s", SourceType: tt.sourceType, Repository: tt.from, Token: new("secret"),
			})
			require.NoError(t, err)

			if tt.sourceType == entities.SourceTypeGit {
				_, err = env.svc.ValidateRepository(t.Context(), entities.RepositoryProbe{SourceType: tt.sourceType, Repository: tt.to, SourceID: src.Id})
				require.NoError(t, err)
				assert.Equal(t, tt.keeps, strings.Contains(env.git.validated[0], "secret"), "the probe takes the token the source will")
			}
			moved, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: &tt.to})
			require.NoError(t, err)
			stored, err := env.svc.GetSource(t.Context(), src.Id)
			require.NoError(t, err)
			assert.Equal(t, moved.Token, stored.Token)
			if tt.keeps {
				assert.Equal(t, new("secret"), stored.Token)
				return
			}
			assert.Nil(t, stored.Token)
			assert.Equal(t, tt.to, stored.Repository)

			fresh, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: &tt.from, Token: new("fresh")})
			require.NoError(t, err)
			assert.Equal(t, new("fresh"), fresh.Token, "a token given along with the repository is for its server")
		})
	}
}

func TestUpdateSource_ALocalSourceTakesNoRepository(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "s", SourceType: entities.SourceTypeLocal, LocalPath: new(t.TempDir()), WatcherEnabled: new(false),
	})
	require.NoError(t, err)

	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: new("https://host/a.git")})
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
}
