// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import "time"

// displayRate lets a number of messages per second pass, with a burst of one second. It goes by the time of the messages,
// so messages read later, all at once, pass as they would have when they were published.
type displayRate struct {
	// cost is the time a message uses up, credit the time saved for the next ones. No limit costs nothing.
	cost, credit time.Duration
	last         time.Time
}

func newDisplayRate(perSecond int32) *displayRate {
	if perSecond <= 0 {
		return &displayRate{}
	}
	return &displayRate{cost: time.Second / time.Duration(perSecond), credit: time.Second}
}

func (r *displayRate) allow(at time.Time) bool {
	if r.last.IsZero() {
		r.last = at
	}
	if at.After(r.last) {
		r.credit = min(time.Second, r.credit+at.Sub(r.last))
		r.last = at
	}
	if r.credit < r.cost {
		return false
	}
	r.credit -= r.cost
	return true
}

const (
	// speedWindow is the time the speed is an average of, speedFirst how long it is measured before it is told.
	speedWindow = 10
	speedFirst  = 3
)

// speedMeter measures messages and bytes per second. What a session first catches up on says nothing about the speed,
// so it starts once the session has.
type speedMeter struct {
	started bool
	current speedSample
	samples []speedSample // one per tick, oldest first
}

type speedSample struct {
	messages, bytes int
	took            time.Duration
}

func (m *speedMeter) add(bytes int) {
	if m.started {
		m.current.messages++
		m.current.bytes += bytes
	}
}

// tick closes a sample; took is the time since the previous tick.
func (m *speedMeter) tick(took time.Duration) {
	if !m.started {
		return
	}
	m.current.took = took
	m.samples = append(m.samples, m.current)
	m.current = speedSample{}
	if len(m.samples) > speedWindow {
		m.samples = m.samples[1:]
	}
}

// speed is nil until enough has been measured.
func (m *speedMeter) speed() (messages, bytes *float64) {
	if len(m.samples) < speedFirst {
		return nil, nil
	}
	var total speedSample
	for _, s := range m.samples {
		total.messages += s.messages
		total.bytes += s.bytes
		total.took += s.took
	}
	seconds := total.took.Seconds()
	return new(float64(total.messages) / seconds), new(float64(total.bytes) / seconds)
}
