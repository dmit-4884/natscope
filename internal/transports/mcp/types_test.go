// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcptransport_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

type loadedTypes struct {
	protosvc.Registry
	types []entities.SchemaType
}

func (l loadedTypes) ListTypes(context.Context, string) ([]entities.SchemaType, error) {
	return l.types, nil
}

type savedSources struct {
	protosvc.SourceManager
	sources entities.ProtoSources
}

func (s savedSources) ListAllSources(context.Context) (entities.ProtoSources, error) {
	return s.sources, nil
}

func TestSchemas_LookupType(t *testing.T) {
	t.Parallel()

	var types []entities.SchemaType
	for _, name := range []string{"Address", "Bill", "Customer", "GetOrderRequest", "GetOrderResponse", "Item", "Order"} {
		types = append(types, entities.SchemaType{FullName: "acme.orders.v1." + name, Kind: entities.SchemaTypeMessage, SourceID: "s1"})
	}
	types = append(types, entities.SchemaType{FullName: "acme.orders.v1.Item", Kind: entities.SchemaTypeMessage, SourceID: "s2"})
	schemas := mcptransport.NewSchemas(loadedTypes{types: types}, savedSources{sources: entities.ProtoSources{
		{BaseEntity: entities.BaseEntity{Id: "s1"}, Name: "acme"}, {BaseEntity: entities.BaseEntity{Id: "s2"}, Name: "acme next"},
	}})

	found, err := schemas.LookupType(t.Context(), ".acme.orders.v1.Item", "s2")
	require.NoError(t, err)
	assert.Equal(t, "s2", found.SourceID)

	_, err = schemas.LookupType(t.Context(), "acme.orders.v1.Item", "")
	require.ErrorContains(t, err, "acme (s1) or acme next (s2)")

	_, err = schemas.LookupType(t.Context(), "Order", "")
	require.ErrorContains(t, err, "similar: acme.orders.v1.Order, acme.orders.v1.GetOrderRequest, acme.orders.v1.GetOrderResponse, acme.orders.v1.Address")

	_, err = schemas.LookupType(t.Context(), "acme.orders.v1.Nope", "")
	require.ErrorContains(t, err, "list_message_types shows the loaded ones")
}
