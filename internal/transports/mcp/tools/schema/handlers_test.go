// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package schema

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
)

func TestViews(t *testing.T) {
	t.Parallel()

	names := map[string]string{"s1": "acme", "s2": "acme next"}
	conflict := toConflictView(&entities.SchemaConflict{
		Kind: entities.ConflictSameShape, Severity: entities.SeverityInfo, Symbol: "a.B",
		First: entities.SchemaRef{SourceID: "s1", File: "a.proto"}, Second: entities.SchemaRef{SourceID: "s2", Revision: "v2", File: "a.proto"},
	}, names)
	assert.Equal(t, "same_shape", conflict.Kind)
	assert.Equal(t, "info", conflict.Severity)
	assert.Equal(t, "s2", conflict.Second.SourceID)
	assert.Equal(t, "v2", conflict.Second.Revision)
	assert.Equal(t, "acme", conflict.First.SourceName)
	assert.Equal(t, "acme next", conflict.Second.SourceName)

	res := convert.Convert(&entities.ValidationResult{Violations: []*entities.ValidationViolation{
		{FieldPath: "id", Message: "value is required", ConstraintId: "required"},
	}}, &validateOutput{})
	assert.False(t, res.Valid)
	assert.Equal(t, []violationView{{FieldPath: "id", Message: "value is required", ConstraintId: "required"}}, res.Violations)

	pinned := "v1.2.0"
	mapping := toMappingView(&entities.SubjectMapping{
		Pattern: "orders.*", MessageType: "o.v1.Order", SourceID: "s1", PinnedFingerprint: &pinned, Framing: entities.Framing{Kind: entities.FramingGRPC},
	}, names)
	assert.Equal(t, &mappingView{
		Pattern: "orders.*", MessageType: "o.v1.Order", SourceID: "s1", SourceName: "acme", PinnedFingerprint: &pinned, FramingKind: "grpc",
	}, mapping)
}
