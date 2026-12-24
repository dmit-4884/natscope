// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "slices"

// SectionLayout arranges one sidebar list: Pinned names come first, then
// Order; names in neither follow by name.
type SectionLayout struct {
	// Pinned names, in display order.
	Pinned []string

	// Order holds manually ordered names that are not pinned, in display order.
	Order []string
}

func (s *SectionLayout) pin(name string) {
	if !slices.Contains(s.Pinned, name) {
		s.Pinned = append(s.Pinned, name)
	}
	s.Order = without(s.Order, name)
}

func (s *SectionLayout) unpin(name string) {
	s.Pinned = without(s.Pinned, name)
}

func (s *SectionLayout) move(m *SidebarMove) {
	if slices.Contains(s.Pinned, m.Name) {
		s.Pinned = moved(s.Pinned, m.Name, m.After)
		return
	}
	placed := make(map[string]struct{}, len(s.Pinned)+len(s.Order)+len(m.Shown))
	for _, name := range slices.Concat(s.Pinned, s.Order) {
		placed[name] = struct{}{}
	}
	for _, name := range m.Shown {
		if _, ok := placed[name]; !ok {
			placed[name] = struct{}{}
			s.Order = append(s.Order, name)
		}
	}
	s.Order = moved(s.Order, m.Name, m.After)
}

// moved puts name below after, or on top when after is empty. A name or a place that is gone by now leaves the list alone.
func moved(names []string, name, after string) []string {
	rest := without(names, name)
	at := 0
	if after != "" {
		at = slices.Index(rest, after) + 1
	}
	if len(rest) == len(names) || (after != "" && at == 0) {
		return names
	}
	return slices.Insert(rest, at, name)
}

func without(names []string, name string) []string {
	return slices.DeleteFunc(slices.Clone(names), func(n string) bool { return n == name })
}
