// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// ConnectionHealth is a health probe result for a saved connection.
type ConnectionHealth struct {
	Id string

	// URL is the server the connection is on now, without credentials; empty while there is none.
	URL string

	Status         string
	RTT            string
	Error          string
	IsConnected    bool
	IsReconnecting bool
	ServerVersion  string
}
