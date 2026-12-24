// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"cmp"
	"context"
	"regexp"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"
)

const (
	autoDetectMinScore = 85
	maxLearnedSubjects = 1000
	detectCandidates   = 2
	minVariableToken   = 8
)

var (
	uuidToken    = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	numericToken = regexp.MustCompile(`^[0-9]+$`)
)

// candidate is a type of a snapshot that a payload decodes as, inside framing.
type candidate struct {
	protoutils.Candidate

	snap    *registry.Snapshot
	framing entities.Framing
	message []byte
}

func (c candidate) typeName() string { return string(c.Message.FullName()) }

// DetectTypes ranks the message types of one source, or of every enabled source, by how well data decodes as each.
func (s *Service) DetectTypes(ctx context.Context, data []byte, sourceID string, limit int) ([]entities.TypeCandidate, error) {
	snaps, err := s.snapshotsFor(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	ranked := rankTypes(snaps, data, limit, false)
	out := make([]entities.TypeCandidate, 0, limit)
	for _, c := range ranked[:min(len(ranked), limit)] {
		out = append(out, entities.TypeCandidate{
			SourceID:       c.snap.SourceID,
			SourceRevision: c.snap.Revision,
			MessageType:    c.typeName(),
			Framing:        c.framing,
			Score:          c.Score,
			UnknownBytes:   c.UnknownBytes,
			Decoded:        c.snap.Schema.Decode(c.Message, c.message).JSON,
		})
	}
	return out, nil
}

// rankTypes ranks the types of snaps by how well data decodes as each, bare or inside a framing whose header it has.
func rankTypes(snaps []*registry.Snapshot, data []byte, perSource int, declaredOnly bool) []candidate {
	var out []candidate
	for _, w := range append([]protoutils.Wrapped{{Message: data}}, protoutils.FindFramings(data)...) {
		for _, snap := range snaps {
			for _, c := range snap.Schema.DetectTypes(w.Message, snap.Descriptor.MessageTypes, perSource, declaredOnly) {
				out = append(out, candidate{Candidate: c, snap: snap, framing: w.Framing, message: w.Message})
			}
		}
	}
	slices.SortStableFunc(out, func(a, b candidate) int {
		return cmp.Or(cmp.Compare(b.Score, a.Score), cmp.Compare(a.typeName(), b.typeName()), cmp.Compare(a.snap.SourceID, b.snap.SourceID))
	})
	return out
}

func (s *Service) snapshotsFor(ctx context.Context, sourceID string) ([]*registry.Snapshot, error) {
	if sourceID == "" {
		return s.activeSnapshots(ctx), nil
	}
	snap, err := s.snapshotForSource(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	return []*registry.Snapshot{snap}, nil
}

// decodeDetected decodes data as the type its subject was found to carry, or detects one; nil when no type is a clear fit.
// Only finds are remembered: a payload that fits nothing says nothing about the next one on its subject.
func (d *decoder) decodeDetected(ctx context.Context, subject string, data []byte) *entities.DecodeResult {
	key := generalizeSubject(subject)
	if known, ok := d.service.learned.Get(key); ok {
		if r := d.decodeLearned(ctx, known, data); r != nil {
			return r
		}
	}
	best, ok := confident(rankTypes(d.active(), data, detectCandidates, true))
	if !ok {
		return nil
	}
	found := learnedType{sourceID: best.snap.SourceID, messageType: best.typeName(), framing: best.framing}
	d.service.learned.Put(key, found)
	return decodeLearned(best.snap, found, data)
}

// learned reports whether the type of a subject is known.
func (d *decoder) learned(subject string) bool {
	_, ok := d.service.learned.Get(generalizeSubject(subject))
	return ok
}

// confident returns the best candidate when it takes every byte, scores high and no other type does as well.
func confident(candidates []candidate) (candidate, bool) {
	if len(candidates) == 0 || candidates[0].UnknownBytes > 0 || candidates[0].Score < autoDetectMinScore {
		return candidate{}, false
	}
	top := candidates[0]
	for _, c := range candidates[1:] {
		if c.typeName() != top.typeName() || c.framing.Kind != top.framing.Kind {
			return top, c.Score < top.Score
		}
	}
	return top, true
}

func (d *decoder) decodeLearned(ctx context.Context, known learnedType, data []byte) *entities.DecodeResult {
	snap, err := d.snapshot(ctx, &entities.SubjectMapping{SourceID: known.sourceID})
	if err != nil {
		return nil
	}
	return decodeLearned(snap, known, data)
}

// decodeLearned decodes data as a detected type; nil when the type does not take every field of it.
func decodeLearned(snap *registry.Snapshot, known learnedType, data []byte) *entities.DecodeResult {
	r := decodeWith(snap, data, known.messageType, known.framing)
	if r.Decoded == nil || r.Error != "" || slices.ContainsFunc(r.Issues, func(i entities.DecodeIssue) bool {
		return i.Kind == entities.IssueUnknownField || i.Kind == entities.IssueWrongType
	}) {
		return nil
	}
	r.Auto, r.Framing = true, known.framing
	return r
}

func generalizeSubject(subject string) string {
	tokens := strings.Split(subject, ".")
	for i, t := range tokens {
		if numericToken.MatchString(t) || uuidToken.MatchString(t) ||
			(len(t) >= minVariableToken && strings.ContainsAny(t, "0123456789")) {
			tokens[i] = "*"
		}
	}
	return strings.Join(tokens, ".")
}

type learnedType struct {
	sourceID    string
	messageType string
	framing     entities.Framing
}
