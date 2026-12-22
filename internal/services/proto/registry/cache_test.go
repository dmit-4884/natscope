// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package registry

import (
	"context"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"
)

type stubDescriptors struct {
	byTag    map[string]*entities.ProtoDescriptor
	byFP     map[string]*entities.ProtoDescriptor
	tagCalls map[string]int
	fpCalls  int
}

func newStub() *stubDescriptors {
	return &stubDescriptors{
		byTag:    map[string]*entities.ProtoDescriptor{},
		byFP:     map[string]*entities.ProtoDescriptor{},
		tagCalls: map[string]int{},
	}
}

func (s *stubDescriptors) Get(_ context.Context, sourceID, revision string) (*entities.ProtoDescriptor, error) {
	key := sourceID + "\x00" + revision
	s.tagCalls[key]++
	d, ok := s.byTag[key]
	if !ok {
		return nil, errs.ErrProtoDescriptorNotFound
	}
	return d, nil
}

func (s *stubDescriptors) GetByFingerprint(_ context.Context, sourceID, fp string) (*entities.ProtoDescriptor, error) {
	s.fpCalls++
	d, ok := s.byFP[fp]
	if !ok || d.SourceID != sourceID {
		return nil, errs.ErrProtoDescriptorNotFound
	}
	return d, nil
}

func descriptorSetBytes(t *testing.T, pkg, msg string) []byte {
	t.Helper()
	file := &descriptorpb.FileDescriptorProto{
		Name:        new(msg + ".proto"),
		Package:     new(pkg),
		MessageType: []*descriptorpb.DescriptorProto{{Name: new(msg)}},
		Syntax:      new("proto3"),
	}
	set := &descriptorpb.FileDescriptorSet{File: []*descriptorpb.FileDescriptorProto{file}}
	data, err := proto.Marshal(set)
	require.NoError(t, err)
	return data
}

func (s *stubDescriptors) put(sourceID, revision string, data []byte) *entities.ProtoDescriptor {
	d := &entities.ProtoDescriptor{SourceID: sourceID, Revision: revision, DescriptorSet: data, Fingerprint: fingerprint(data)}
	s.byTag[sourceID+"\x00"+revision] = d
	if len(data) > 0 {
		s.byFP[d.Fingerprint] = d
	}
	return d
}

func fingerprint(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return hash.SHA256HexBytes(data)
}

func TestGetOrBuild_Validation(t *testing.T) {
	t.Parallel()
	c := NewCache(newStub())

	_, err := c.GetOrBuild(t.Context(), "", "v1")
	assert.ErrorIs(t, err, errs.ErrMappingSourceNotFound)

	_, err = c.GetOrBuild(t.Context(), "src", "")
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)
}

func TestGetOrBuild_DescriptorNotFound(t *testing.T) {
	t.Parallel()
	c := NewCache(newStub())

	_, err := c.GetOrBuild(t.Context(), "src", "v1")
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)
}

func TestGetOrBuild_EmptyDescriptorSet(t *testing.T) {
	t.Parallel()
	stub := newStub()
	stub.put("src", "v1", nil) // descriptor exists but carries no bytes
	c := NewCache(stub)

	_, err := c.GetOrBuild(t.Context(), "src", "v1")
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)
}

func TestGetOrBuild_MissThenHit(t *testing.T) {
	t.Parallel()
	stub := newStub()
	data := descriptorSetBytes(t, "test.pkg", "Thing")
	stub.put("src", "v1", data)
	c := NewCache(stub)

	snap, err := c.GetOrBuild(t.Context(), "src", "v1")
	require.NoError(t, err)
	assert.Equal(t, "src", snap.SourceID)
	assert.Equal(t, "v1", snap.Revision)
	assert.Equal(t, fingerprint(data), snap.Fingerprint)
	assert.Contains(t, snap.Schema.Messages, "test.pkg.Thing")

	// Second call is served from cache: same pointer, no extra lookup.
	again, err := c.GetOrBuild(t.Context(), "src", "v1")
	require.NoError(t, err)
	assert.Same(t, snap, again)
	assert.Equal(t, 1, stub.tagCalls["src\x00v1"])
}

// heldDescriptors lets a test act between the load of a descriptor and the use of it.
type heldDescriptors struct {
	*stubDescriptors
	loaded func()
}

func (h *heldDescriptors) Get(ctx context.Context, sourceID, revision string) (*entities.ProtoDescriptor, error) {
	d, err := h.stubDescriptors.Get(ctx, sourceID, revision)
	if loaded := h.loaded; loaded != nil {
		h.loaded = nil
		loaded()
	}
	return d, err
}

func TestInvalidateSource_AParseItOvertookIsNotUsedAgain(t *testing.T) {
	t.Parallel()
	stub := &heldDescriptors{stubDescriptors: newStub()}
	old := stub.put("src", "local", descriptorSetBytes(t, "test.pkg", "Old"))
	delete(stub.byFP, old.Fingerprint)
	c := NewCache(stub)
	stub.loaded = func() {
		stub.put("src", "local", descriptorSetBytes(t, "test.pkg", "New"))
		c.InvalidateSource("src")
	}

	_, err := c.GetOrBuild(t.Context(), "src", "local")
	require.NoError(t, err)

	snap, err := c.GetOrBuild(t.Context(), "src", "local")
	require.NoError(t, err)
	assert.Contains(t, snap.Schema.Messages, "test.pkg.New")
	_, err = c.GetByFingerprint(t.Context(), "src", old.Fingerprint)
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing, "the replaced schema is gone for a pin as well")
}

func TestInvalidateSource_DropsOnlyThatSource(t *testing.T) {
	t.Parallel()
	stub := newStub()
	stub.put("src-A", "v1", descriptorSetBytes(t, "a.pkg", "A"))
	stub.put("src-B", "v1", descriptorSetBytes(t, "b.pkg", "B"))
	c := NewCache(stub)

	_, err := c.GetOrBuild(t.Context(), "src-A", "v1")
	require.NoError(t, err)
	_, err = c.GetOrBuild(t.Context(), "src-B", "v1")
	require.NoError(t, err)

	c.InvalidateSource("src-A")

	// src-A rebuilt, src-B still cached.
	_, err = c.GetOrBuild(t.Context(), "src-A", "v1")
	require.NoError(t, err)
	_, err = c.GetOrBuild(t.Context(), "src-B", "v1")
	require.NoError(t, err)
	assert.Equal(t, 2, stub.tagCalls["src-A\x00v1"])
	assert.Equal(t, 1, stub.tagCalls["src-B\x00v1"])
}

func TestGetByFingerprint_Validation(t *testing.T) {
	t.Parallel()
	c := NewCache(newStub())

	_, err := c.GetByFingerprint(t.Context(), "src", "")
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)

	_, err = c.GetByFingerprint(t.Context(), "", "somehash")
	assert.ErrorIs(t, err, errs.ErrMappingSourceIDRequired)
}

func TestGetByFingerprint_CachedHitNoStorage(t *testing.T) {
	t.Parallel()
	stub := newStub()
	data := descriptorSetBytes(t, "test.pkg", "Thing")
	stub.put("src", "v1", data)
	c := NewCache(stub)

	built, err := c.GetOrBuild(t.Context(), "src", "v1")
	require.NoError(t, err)

	got, err := c.GetByFingerprint(t.Context(), "src", built.Fingerprint)
	require.NoError(t, err)
	assert.Same(t, built, got)
	assert.Equal(t, 0, stub.fpCalls, "cached fingerprint must not hit storage")
}

func TestGetByFingerprint_StorageLookup(t *testing.T) {
	t.Parallel()
	stub := newStub()
	data := descriptorSetBytes(t, "test.pkg", "Thing")
	stub.put("src", "v1", data)
	c := NewCache(stub)

	got, err := c.GetByFingerprint(t.Context(), "src", fingerprint(data))
	require.NoError(t, err)
	assert.Equal(t, "src", got.SourceID)
	assert.Equal(t, "v1", got.Revision)
	assert.Equal(t, 1, stub.fpCalls)
}

func TestGetByFingerprint_CrossSourceRefused(t *testing.T) {
	t.Parallel()
	stub := newStub()
	data := descriptorSetBytes(t, "test.pkg", "Thing")
	// Fingerprint resolves to src-A, but caller asks for src-B.
	stub.put("src-A", "v1", data)
	c := NewCache(stub)

	_, err := c.GetByFingerprint(t.Context(), "src-B", fingerprint(data))
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)
}

func TestGetByFingerprint_NotFound(t *testing.T) {
	t.Parallel()
	c := NewCache(newStub())

	_, err := c.GetByFingerprint(t.Context(), "src", "unknownhash")
	assert.ErrorIs(t, err, errs.ErrMappingDescriptorMissing)
}

func TestCache_KeysOfOneSourceAreNotThoseOfAnother(t *testing.T) {
	t.Parallel()
	c := NewCache(newStub())
	assert.NotEqual(t, c.key("src", "a:b"), c.key("src:a", "b"))
}

func TestCache_EvictsOldestBeyondLimit(t *testing.T) {
	t.Parallel()
	stub := newStub()
	c := NewCache(stub)
	ctx := t.Context()

	total := maxCachedSnapshots + 10
	for i := range total {
		tag := "v" + strconv.Itoa(i)
		stub.put("src", tag, descriptorSetBytes(t, "pkg", "M"+strconv.Itoa(i)))
		_, err := c.GetOrBuild(ctx, "src", tag)
		require.NoError(t, err)
	}

	size := c.entries.Len()
	oldestStillCached := c.entries.Has(c.key("src", "v0"))
	newestCached := c.entries.Has(c.key("src", "v"+strconv.Itoa(total-1)))

	assert.LessOrEqual(t, size, maxCachedSnapshots, "cache must stay bounded")
	assert.False(t, oldestStillCached, "the oldest snapshot must be evicted first")
	assert.True(t, newestCached, "the most recent snapshot must survive")
}

func TestCache_EvictedEntryIsRebuiltNotLost(t *testing.T) {
	t.Parallel()
	stub := newStub()
	c := NewCache(stub)
	ctx := t.Context()

	for i := range maxCachedSnapshots + 5 {
		tag := "v" + strconv.Itoa(i)
		stub.put("src", tag, descriptorSetBytes(t, "pkg", "M"+strconv.Itoa(i)))
		_, err := c.GetOrBuild(ctx, "src", tag)
		require.NoError(t, err)
	}

	before := stub.tagCalls["src\x00v0"]
	snap, err := c.GetOrBuild(ctx, "src", "v0")

	require.NoError(t, err)
	require.NotNil(t, snap)
	assert.Greater(t, stub.tagCalls["src\x00v0"], before,
		"an evicted snapshot must be rebuilt from storage, not dropped")
}
