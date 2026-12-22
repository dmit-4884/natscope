// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"net/url"
	"strings"

	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/errs"
)

// liftRepositoryToken moves the password of an http(s) repository URL into the token, which the vault keeps; left in the
// URL it would be stored and exported as plain text. A user name with no password and no token is a token itself, the
// way Git hosts take one; stored tells that the source has a token already, which makes it the name of its user. An ssh
// repository is read with the keys of the ssh agent, so its URL may not hold a password.
func liftRepositoryToken(repository string, token *string, stored bool) (string, *string, error) {
	if repository == "" {
		return "", nil, errs.InvalidRequest("a git source needs the URL of its repository")
	}
	if !strings.Contains(repository, "://") {
		return repository, token, nil // git@host:path
	}
	u, err := url.Parse(repository)
	if err != nil {
		return "", nil, errs.InvalidRequest("the repository URL cannot be read")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		if _, hasPassword := u.User.Password(); hasPassword {
			return "", nil, errs.InvalidRequest("a repository read over ssh takes the keys of the ssh agent, remove the password from its URL")
		}
		return repository, token, nil
	}
	if u.RawQuery != "" {
		return "", nil, errs.InvalidRequest("a repository URL has no query, put the access token into the token field")
	}
	if u.User == nil {
		return repository, token, nil
	}

	user := u.User.Username()
	password, _ := u.User.Password()
	hasToken := ptr.Unwrap(token) != ""
	switch {
	case password != "" && hasToken:
		return "", nil, errs.InvalidRequest("the repository URL and the token field both hold a secret, keep one")
	case password != "":
		u.User = nil
		if user != "" {
			u.User = url.User(user)
		}
		return u.String(), &password, nil
	case user != "" && !hasToken && !stored:
		u.User = nil
		return u.String(), &user, nil
	default:
		return repository, token, nil
	}
}
