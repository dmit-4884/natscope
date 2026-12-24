// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// SidebarSection is a list of the sidebar; values match proto enum natscope.nats.connections.v1.SidebarSection.
type SidebarSection int32

const (
	SidebarSectionUnspecified SidebarSection = 0
	SidebarSectionStreams     SidebarSection = 1
	SidebarSectionKV          SidebarSection = 2
	SidebarSectionObjects     SidebarSection = 3
)

// SidebarLayoutUpdate is one change to one list of the sidebar; exactly one of Pin, Unpin, Move and ResetOrder is set.
type SidebarLayoutUpdate struct {
	// ConnectionID is the saved connection whose layout changes.
	ConnectionID string
	Section      SidebarSection

	Pin        string
	Unpin      string
	Move       *SidebarMove
	ResetOrder bool
}

// SidebarMove moves Name within its group to the place below After, or to the top when After is empty.
type SidebarMove struct {
	Name  string
	After string

	// Shown holds the names of the group as the user saw them. Those without a place in the saved order get one.
	Shown []string
}

// Apply makes the change of in.
func (l *SidebarLayout) Apply(in *SidebarLayoutUpdate) {
	var section *SectionLayout
	switch in.Section {
	case SidebarSectionStreams:
		section = &l.Streams
	case SidebarSectionKV:
		section = &l.KV
	case SidebarSectionObjects:
		section = &l.Objects
	default:
		return
	}

	switch {
	case in.Pin != "":
		section.pin(in.Pin)
	case in.Unpin != "":
		section.unpin(in.Unpin)
	case in.Move != nil:
		section.move(in.Move)
	case in.ResetOrder:
		section.Order = nil
	}
}
