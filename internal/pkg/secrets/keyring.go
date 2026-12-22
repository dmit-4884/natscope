// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/zalando/go-keyring"
)

// maxItemBytes is the most one keychain item holds here. Windows takes 2560 bytes, macOS about 3000 before the base64
// that go-keyring adds.
const maxItemBytes = 2000

// ErrUnavailable is returned when the OS keychain refuses access, for example while it is locked.
var ErrUnavailable = errors.New("the OS keychain is not accessible")

var _ Vault = (*Keyring)(nil)

// Keyring is a Vault in the OS keychain. It remembers what it read: on macOS every read starts a process.
type Keyring struct {
	service string

	mu    sync.Mutex
	known map[string]map[string]string
}

// item is the keychain item of one entity.
type item struct {
	Secrets map[string]string `json:"secrets,omitempty"`
	// Version and Parts say which items hold the JSON of Secrets when it does not fit into this one: see partNames.
	Version string `json:"version,omitempty"`
	Parts   int    `json:"parts,omitempty"`
}

// partNames returns the names of the items that hold the secrets of the item called name together.
func (i item) partNames(name string) []string {
	names := make([]string, i.Parts)
	for part := range names {
		names[part] = fmt.Sprintf("%s/%s/%d", name, i.Version, part)
	}
	return names
}

// NewKeyring returns a vault under the given service name, or ErrUnavailable when the keychain does not take a probe
// item.
func NewKeyring(service string) (*Keyring, error) {
	k := &Keyring{service: service, known: map[string]map[string]string{}}
	const probe = "secret/_probe/_probe"
	if err := k.set(probe, "ok"); err != nil {
		return nil, err
	}
	return k, k.remove(probe)
}

// Put implements [Vault]. The parts of a large set are in place before the entity's item names them, so a failure
// leaves the previous set readable.
func (k *Keyring) Put(ctx context.Context, namespace, id string, secrets map[string]string) error {
	clean := nonEmpty(secrets)
	if len(clean) == 0 {
		return k.Delete(ctx, namespace, id)
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	name := account(namespace, id)
	previous, err := k.item(name)
	if err != nil {
		return err
	}

	next := item{Secrets: clean}
	text, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if len(text) > maxItemBytes {
		if next, err = k.setParts(name, clean); err != nil {
			return err
		}
		if text, err = json.Marshal(next); err != nil {
			return err
		}
	}
	if err := k.set(name, string(text)); err != nil {
		return errors.Join(err, k.remove(next.partNames(name)...))
	}
	k.known[name] = clean
	return k.remove(previous.partNames(name)...)
}

// Get implements [Vault].
func (k *Keyring) Get(_ context.Context, namespace, id string) (map[string]string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	name := account(namespace, id)
	if known, ok := k.known[name]; ok {
		return maps.Clone(known), nil
	}
	stored, err := k.item(name)
	if err != nil {
		return nil, err
	}
	secrets := stored.Secrets
	if stored.Parts > 0 {
		if secrets, err = k.joinParts(stored.partNames(name)); err != nil {
			return nil, err
		}
	}
	if secrets == nil {
		secrets = map[string]string{}
	}
	k.known[name] = secrets
	return maps.Clone(secrets), nil
}

// Delete implements [Vault].
func (k *Keyring) Delete(_ context.Context, namespace, id string) error {
	k.mu.Lock()
	defer k.mu.Unlock()
	name := account(namespace, id)
	previous, err := k.item(name)
	if err != nil {
		return err
	}
	if err := k.remove(name); err != nil {
		return err
	}
	delete(k.known, name)
	return k.remove(previous.partNames(name)...)
}

// item reads an entity's item; a missing one is empty.
func (k *Keyring) item(name string) (item, error) {
	text, err := keyring.Get(k.service, name)
	if errors.Is(err, keyring.ErrNotFound) {
		return item{}, nil
	}
	if err != nil {
		return item{}, unavailable(err)
	}
	var out item
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		return item{}, fmt.Errorf("read keychain item %s: %w", name, err)
	}
	return out, nil
}

// setParts stores secrets in items of their own and returns the item that leads to them.
func (k *Keyring) setParts(name string, secrets map[string]string) (item, error) {
	text, err := json.Marshal(secrets)
	if err != nil {
		return item{}, err
	}
	lead := item{Version: rand.Text()}
	for chunk := range slices.Chunk(text, maxItemBytes) {
		part := fmt.Sprintf("%s/%s/%d", name, lead.Version, lead.Parts)
		if err := k.set(part, string(chunk)); err != nil {
			return item{}, errors.Join(err, k.remove(lead.partNames(name)...))
		}
		lead.Parts++
	}
	return lead, nil
}

func (k *Keyring) joinParts(names []string) (map[string]string, error) {
	var text strings.Builder
	for _, name := range names {
		part, err := keyring.Get(k.service, name)
		if err != nil {
			return nil, unavailable(err)
		}
		text.WriteString(part)
	}
	var out map[string]string
	if err := json.Unmarshal([]byte(text.String()), &out); err != nil {
		return nil, fmt.Errorf("read keychain items %v: %w", names, err)
	}
	return out, nil
}

func (k *Keyring) set(name, value string) error {
	if err := keyring.Set(k.service, name, value); err != nil {
		return unavailable(err)
	}
	return nil
}

// remove deletes items; a missing one is fine.
func (k *Keyring) remove(names ...string) error {
	for _, name := range names {
		if err := keyring.Delete(k.service, name); err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return unavailable(err)
		}
	}
	return nil
}

func unavailable(err error) error {
	return fmt.Errorf("%w: %w", ErrUnavailable, err)
}
