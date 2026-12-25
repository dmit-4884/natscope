// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"net/url"
	"strings"

	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"
)

// checkNoStrayAt refuses a URL whose path may hold a part of a password.
func checkNoStrayAt(repository string) error {
	u, err := url.Parse(repository)
	if err != nil || !strings.Contains(repository, "://") || !natsutil.HasStrayAt(u) {
		return nil //nolint:nilerr // whoever reads the URL says that it does not parse
	}
	return errs.InvalidRequest("the repository URL has an @ behind its host: " +
		"write / ? # and @ in a password as %%2F %%3F %%23 and %%40, and @ in a path as %%40")
}

// liftRepositoryToken moves the password of an http(s) repository URL into the token, which the vault keeps; left in the
// URL it would be stored and exported as plain text. A user name with no password and no token is a token itself, the
// way Git hosts take one; named tells that it is known to be the name of a user. An ssh
// repository is read with the keys of the ssh agent, so its URL may not hold a password.
func liftRepositoryToken(repository string, token *string, named bool) (string, *string, error) {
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
	if err := checkNoStrayAt(repository); err != nil {
		return "", nil, err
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
	case user != "" && !hasToken && !named:
		u.User = nil
		return u.String(), &user, nil
	default:
		return repository, token, nil
	}
}

// sameUser reports whether two repository URLs name the same user.
func sameUser(a, b string) bool {
	first, errA := url.Parse(a)
	second, errB := url.Parse(b)
	return errA == nil && errB == nil && first.User.Username() == second.User.Username()
}

// withUsername makes username the user of an http(s) repository URL and leaves any other URL alone.
func withUsername(repository, username string) string {
	u, err := url.Parse(repository)
	if username == "" || err != nil || u.Scheme != "http" && u.Scheme != "https" {
		return repository
	}
	if password, hasPassword := u.User.Password(); hasPassword {
		u.User = url.UserPassword(username, password)
	} else {
		u.User = url.User(username)
	}
	return u.String()
}
