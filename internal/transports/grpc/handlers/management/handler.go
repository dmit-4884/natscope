// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package management provides Connect handlers for JetStream CRUD (streams,
// consumers, KV, object stores); methods split by resource type.
package management

import (
	"net/http"

	"connectrpc.com/connect"

	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
	managementconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management/grpc_nats_managementconnect"
)

// Handler implements the Connect ManagementServiceHandler interface.
type Handler struct {
	streams         natssvc.ClientAs[natsclient.StreamReader]
	streamManager   natssvc.ClientAs[natsclient.StreamManager]
	consumerManager natssvc.ClientAs[natsclient.ConsumerManager]
	kv              natssvc.ClientAs[natsclient.KVReader]
	kvManager       natssvc.ClientAs[natsclient.KVManager]
	objects         natssvc.ClientAs[natsclient.ObjectReader]
	objectManager   natssvc.ClientAs[natsclient.ObjectManager]
	codec           protosvc.Codec
	settings        settingssvc.Service
}

// New creates a new ManagementService handler; codec and settings decode and encode KV values.
func New(
	streams natssvc.ClientAs[natsclient.StreamReader],
	streamManager natssvc.ClientAs[natsclient.StreamManager],
	consumerManager natssvc.ClientAs[natsclient.ConsumerManager],
	kv natssvc.ClientAs[natsclient.KVReader],
	kvManager natssvc.ClientAs[natsclient.KVManager],
	objects natssvc.ClientAs[natsclient.ObjectReader],
	objectManager natssvc.ClientAs[natsclient.ObjectManager],
	codec protosvc.Codec,
	settings settingssvc.Service,
) *Handler {
	return &Handler{
		streams:         streams,
		streamManager:   streamManager,
		consumerManager: consumerManager,
		kv:              kv,
		kvManager:       kvManager,
		objects:         objects,
		objectManager:   objectManager,
		codec:           codec,
		settings:        settings,
	}
}

// HTTPHandler returns the Connect route and handler.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	return managementconnect.NewManagementServiceHandler(h, opts...)
}
