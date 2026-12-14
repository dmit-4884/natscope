// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package logconsole

import (
	"cmp"
	"io"
	"log/slog"

	"github.com/altessa-s/go-atlas/config/observability"
	"github.com/altessa-s/go-slogx/console"

	slogfactory "github.com/altessa-s/go-atlas/factory/ext/slogx"
)

// Format is the logger outputFormat value that selects this handler.
const Format observabilityconfig.LogFormat = "console"

const (
	timeFormat      = "15:04:05"
	defaultAppGroup = "app"
)

// Register installs the console format into the go-atlas logger factory.
func Register() {
	slogfactory.RegisterHandler(Format, NewHandler)
}

// NewHandler is a slogfactory.HandlerFactory for the console format.
func NewHandler(w io.Writer, cfg *observabilityconfig.Logger, opts *slog.HandlerOptions) slog.Handler {
	consoleOpts := []console.Option{
		console.WithFormat(console.FormatText),
		console.WithTimeFormat(timeFormat),
		console.WithColor(IsTerminal(w) && (cfg == nil || cfg.Colorized)),
	}
	if opts != nil {
		if opts.Level != nil {
			consoleOpts = append(consoleOpts, console.WithLevel(opts.Level))
		}
		consoleOpts = append(consoleOpts,
			console.WithReplaceAttr(opts.ReplaceAttr),
			console.WithAddSource(opts.AddSource))
	}

	sink, err := console.New(w, consoleOpts...)
	if err != nil {
		// console.New fails only on a nil writer, which has nowhere to write to.
		return slog.DiscardHandler
	}

	appGroup := defaultAppGroup
	if cfg != nil {
		appGroup = cmp.Or(cfg.AppGroupName, defaultAppGroup)
	}

	return &handler{Handler: sink, appGroup: appGroup}
}

type handler struct {
	slog.Handler
	appGroup string
}

func (h *handler) WithAttrs(attrs []slog.Attr) slog.Handler {
	kept := make([]slog.Attr, 0, len(attrs))
	for _, attr := range attrs {
		if attr.Key == h.appGroup && attr.Value.Kind() == slog.KindGroup {
			continue
		}
		kept = append(kept, attr)
	}
	return &handler{Handler: h.Handler.WithAttrs(kept), appGroup: h.appGroup}
}

func (h *handler) WithGroup(name string) slog.Handler {
	return &handler{Handler: h.Handler.WithGroup(name), appGroup: h.appGroup}
}
