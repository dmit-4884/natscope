// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSidebarLayout_Apply(t *testing.T) {
	t.Parallel()

	arranged := SectionLayout{Pinned: []string{"P1", "P2"}, Order: []string{"C", "A"}}
	tests := []struct {
		name string
		in   SidebarLayoutUpdate
		want SectionLayout
	}{
		{
			name: "a pin goes below the others and leaves the order",
			in:   SidebarLayoutUpdate{Pin: "A"},
			want: SectionLayout{Pinned: []string{"P1", "P2", "A"}, Order: []string{"C"}},
		},
		{name: "a second pin of a name", in: SidebarLayoutUpdate{Pin: "P1"}, want: arranged},
		{
			name: "unpin",
			in:   SidebarLayoutUpdate{Unpin: "P1"},
			want: SectionLayout{Pinned: []string{"P2"}, Order: []string{"C", "A"}},
		},
		{
			name: "a move among the pins",
			in:   SidebarLayoutUpdate{Move: &SidebarMove{Name: "P2", Shown: []string{"P1", "P2"}}},
			want: SectionLayout{Pinned: []string{"P2", "P1"}, Order: []string{"C", "A"}},
		},
		{
			name: "a move gives the shown names a place and keeps the saved order",
			in:   SidebarLayoutUpdate{Move: &SidebarMove{Name: "D", After: "C", Shown: []string{"A", "B", "C", "D"}}},
			want: SectionLayout{Pinned: []string{"P1", "P2"}, Order: []string{"C", "D", "A", "B"}},
		},
		{
			name: "a pinned name among the shown ones stays pinned",
			in:   SidebarLayoutUpdate{Move: &SidebarMove{Name: "A", Shown: []string{"P1", "C", "A"}}},
			want: SectionLayout{Pinned: []string{"P1", "P2"}, Order: []string{"A", "C"}},
		},
		{
			name: "a move below a name that is gone",
			in:   SidebarLayoutUpdate{Move: &SidebarMove{Name: "A", After: "GONE", Shown: []string{"C", "A"}}},
			want: arranged,
		},
		{name: "reset keeps the pins", in: SidebarLayoutUpdate{ResetOrder: true}, want: SectionLayout{Pinned: []string{"P1", "P2"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			layout := SidebarLayout{Streams: arranged, KV: arranged}
			tt.in.Section = SidebarSectionStreams

			layout.Apply(&tt.in)

			assert.Equal(t, tt.want, layout.Streams)
			assert.Equal(t, arranged, layout.KV, "another section stays")
		})
	}
}
