// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// apiAnswer is what every answer of the JetStream API may be: a refusal. Embed it in the type of the answer.
type apiAnswer struct {
	Error *jetstream.APIError `json:"error,omitempty"`
}

func (a *apiAnswer) refusal() *jetstream.APIError { return a.Error }

// callAPI calls a method of the JetStream API, such as "STREAM.LIST", where the SDK does not or drops a part of the answer.
// It reads the answer into answer and returns it as it came.
func (c *Client) callAPI(ctx context.Context, method string, body []byte, answer interface{ refusal() *jetstream.APIError }) ([]byte, error) {
	msg, err := c.request(ctx, c.apiSubject(method), body)
	if err != nil {
		return nil, wrapErr(err)
	}
	if err := json.Unmarshal(msg.Data, answer); err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "read the answer to "+method))
	}
	if refusal := answer.refusal(); refusal != nil {
		return nil, wrapErr(refusal)
	}
	return msg.Data, nil
}

// pageFrom is the request for the page of a list that begins at offset.
func pageFrom(offset int) []byte { return fmt.Appendf(nil, `{"offset":%d}`, offset) }

// apiSubject returns a JetStream API subject on the client's API prefix, e.g. apiSubject("STREAM.LIST").
func (c *Client) apiSubject(suffix string) string {
	return cmp.Or(c.api, defaultAPIPrefix) + "." + suffix
}

// request performs a raw JetStream API request bounded by the default timeout
// (core NATS requests have no SDK-side default) and watched for out-of-band
// permissions violations.
func (c *Client) request(ctx context.Context, subject string, data []byte) (*nats.Msg, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, defaultTimeout)
	defer cancel()
	return c.permWatch.Request(ctx, c.conn, subject, data, apiSubjects(c.api, subject))
}
