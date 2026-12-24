// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/micro"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

const (
	microDiscoveryTimeout = 2 * time.Second
	microDiscoveryIdle    = 300 * time.Millisecond

	statusHeader       = "Status"
	noRespondersStatus = "503"
)

// MicroInfo collects every NATS Micro instance's answer to $SRV.INFO.
func (c *Client) MicroInfo(ctx context.Context) ([]entities.MicroReport, error) {
	return c.gatherMicro(ctx, micro.InfoVerb, parseMicroInfo)
}

// MicroStats collects every NATS Micro instance's answer to $SRV.STATS.
func (c *Client) MicroStats(ctx context.Context) ([]entities.MicroReport, error) {
	return c.gatherMicro(ctx, micro.StatsVerb, parseMicroStats)
}

type microReply struct {
	data []byte
	rtt  time.Duration
}

func (c *Client) gatherMicro(
	ctx context.Context,
	verb micro.Verb,
	parse func([]byte) (entities.MicroReport, bool),
) ([]entities.MicroReport, error) {
	subject, err := micro.ControlSubject(verb, "", "")
	if err != nil {
		return nil, wrapErr(err)
	}
	replies, err := c.gather(ctx, subject)
	if err != nil {
		return nil, widenInboxDenial(wrapErr(err), c.inboxPrefix())
	}
	reports := make([]entities.MicroReport, 0, len(replies))
	for _, reply := range replies {
		if report, ok := parse(reply.data); ok {
			report.RTT = reply.rtt
			reports = append(reports, report)
		}
	}
	return reports, nil
}

func (c *Client) gather(ctx context.Context, subject string) ([]microReply, error) {
	ctx, cancel := corecontext.WithMaxTimeout(ctx, microDiscoveryTimeout)
	defer cancel()

	var replies []microReply
	inbox := c.conn.NewRespInbox()
	err := c.permWatch.WatchInbox(ctx, []string{subject}, inbox, func(ctx context.Context) error {
		sub, err := c.conn.SubscribeSync(inbox)
		if err != nil {
			return err
		}
		defer sub.Unsubscribe() //nolint:errcheck // one-shot inbox

		sent := time.Now()
		if err := c.conn.PublishRequest(subject, inbox, nil); err != nil {
			return err
		}
		for {
			waitCtx, waitCancel := ctx, context.CancelFunc(func() {})
			if len(replies) > 0 {
				waitCtx, waitCancel = corecontext.WithMaxTimeout(ctx, microDiscoveryIdle)
			}
			msg, err := sub.NextMsgWithContext(waitCtx)
			waitCancel()
			switch {
			case err == nil:
			case coreerrs.IsContextCanceled(ctx.Err()):
				return ctx.Err()
			case errors.Is(err, context.DeadlineExceeded) && len(replies) == 0:
				// Silence is an empty list only as long as the server itself answers.
				_, pingErr := c.ping()
				return pingErr
			case errors.Is(err, context.DeadlineExceeded), errors.Is(err, nats.ErrNoResponders):
				return nil
			case errors.Is(err, nats.ErrSlowConsumer):
				continue
			default:
				return err
			}
			if msg.Header.Get(statusHeader) == noRespondersStatus {
				return nil
			}
			replies = append(replies, microReply{data: msg.Data, rtt: time.Since(sent)})
		}
	})
	if err != nil {
		return nil, err
	}
	return replies, nil
}

func parseMicroInfo(data []byte) (entities.MicroReport, bool) {
	var info micro.Info
	if err := json.Unmarshal(data, &info); err != nil || info.Name == "" || info.Type != micro.InfoResponseType {
		return entities.MicroReport{}, false
	}
	report := *convert.Convert(info.ServiceIdentity, &entities.MicroReport{})
	report.Description = info.Description
	report.Endpoints = slices.To(info.Endpoints, func(e micro.EndpointInfo) entities.MicroEndpoint {
		return *convert.Convert(e, &entities.MicroEndpoint{})
	})
	report.Raw = string(data)
	return report, true
}

type statsReply struct {
	micro.ServiceIdentity
	Type      string                `json:"type"`
	Started   string                `json:"started"`
	Endpoints []*endpointStatsReply `json:"endpoints"`
}

type endpointStatsReply struct {
	Name                  string  `json:"name"`
	Subject               string  `json:"subject"`
	QueueGroup            string  `json:"queue_group"`
	NumRequests           flexInt `json:"num_requests"`
	NumErrors             flexInt `json:"num_errors"`
	LastError             string  `json:"last_error"`
	ProcessingTime        flexInt `json:"processing_time"`
	AverageProcessingTime flexInt `json:"average_processing_time"`
}

type flexInt int64

func (n *flexInt) UnmarshalJSON(data []byte) error {
	var f float64
	if err := json.Unmarshal(data, &f); err != nil {
		return err
	}
	*n = flexInt(f)
	return nil
}

func parseMicroStats(data []byte) (entities.MicroReport, bool) {
	var stats statsReply
	if err := json.Unmarshal(data, &stats); err != nil || stats.Name == "" || stats.Type != micro.StatsResponseType {
		return entities.MicroReport{}, false
	}
	report := *convert.Convert(stats.ServiceIdentity, &entities.MicroReport{})
	if started, err := time.Parse(time.RFC3339Nano, stats.Started); err == nil {
		report.Started = started
	}
	for _, e := range stats.Endpoints {
		if e == nil {
			continue
		}
		endpoint := convert.Convert(e, &entities.MicroEndpoint{})
		endpoint.Stats = convert.Convert(e, &entities.MicroEndpointStats{})
		report.Endpoints = append(report.Endpoints, *endpoint)
	}
	report.Raw = string(data)
	return report, true
}
