// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"fmt"
	"net/http"
	"time"

	"go.uber.org/fx"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/bsr"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/pkg/weborigin"

	bookmarkssvc "github.com/dmit-4884/natscope/internal/services/bookmarks"
	bookmarksService "github.com/dmit-4884/natscope/internal/services/bookmarks/bookmarks"
	connectionssvc "github.com/dmit-4884/natscope/internal/services/connections"
	connectionsService "github.com/dmit-4884/natscope/internal/services/connections/connections"
	gitfetchersvc "github.com/dmit-4884/natscope/internal/services/gitfetcher"
	gitfetcherService "github.com/dmit-4884/natscope/internal/services/gitfetcher/gitfetcher"
	historysvc "github.com/dmit-4884/natscope/internal/services/history"
	historyService "github.com/dmit-4884/natscope/internal/services/history/history"
	livesvc "github.com/dmit-4884/natscope/internal/services/live"
	liveService "github.com/dmit-4884/natscope/internal/services/live/live"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	mappingsService "github.com/dmit-4884/natscope/internal/services/mappings/mappings"
	messagessvc "github.com/dmit-4884/natscope/internal/services/messages"
	messagesService "github.com/dmit-4884/natscope/internal/services/messages/messages"
	microsvc "github.com/dmit-4884/natscope/internal/services/micro"
	microService "github.com/dmit-4884/natscope/internal/services/micro/micro"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	protoService "github.com/dmit-4884/natscope/internal/services/proto/proto"
	publishsvc "github.com/dmit-4884/natscope/internal/services/publish"
	publishService "github.com/dmit-4884/natscope/internal/services/publish/publish"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
	settingsService "github.com/dmit-4884/natscope/internal/services/settings/settings"
	templatessvc "github.com/dmit-4884/natscope/internal/services/templates"
	templatesService "github.com/dmit-4884/natscope/internal/services/templates/templates"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	workspaceSections "github.com/dmit-4884/natscope/internal/services/workspace/sections"
	workspaceService "github.com/dmit-4884/natscope/internal/services/workspace/workspace"
	connectionsstorage "github.com/dmit-4884/natscope/internal/storages/connections"
	layoutsstorage "github.com/dmit-4884/natscope/internal/storages/layouts"
)

// ServicesModule provides all business logic services.
func ServicesModule() fx.Option {
	return fx.Module("services",
		fx.Provide(newBSRRegistry),
		fx.Provide(fx.Annotate(
			protoService.New,
			fx.As(new(protosvc.Registry)),
			fx.As(new(protosvc.Codec)),
			fx.As(new(protosvc.SourceManager)),
			fx.As(new(protosvc.SourceLister)),
			fx.As(new(protosvc.SourceTransfer)),
		)),
		fx.Provide(fx.Annotate(newConnectionsService, fx.As(new(connectionssvc.Service)))),
		fx.Provide(fx.Annotate(bookmarksService.New, fx.As(new(bookmarkssvc.Service)))),
		fx.Provide(fx.Annotate(mappingsService.New, fx.As(new(mappingssvc.Service)))),
		fx.Provide(fx.Annotate(historyService.New, fx.As(new(historysvc.Service)))),
		fx.Provide(fx.Annotate(settingsService.New, fx.As(new(settingssvc.Service)))),
		fx.Provide(fx.Annotate(templatesService.New, fx.As(new(templatessvc.Service)))),
		fx.Provide(fx.Annotate(gitfetcherService.New, fx.As(new(gitfetchersvc.Service)))),
		fx.Provide(fx.Annotate(liveService.New, fx.As(new(livesvc.Service)))),
		fx.Provide(fx.Annotate(publishService.New, fx.As(new(publishsvc.Service)))),
		fx.Provide(fx.Annotate(messagesService.New, fx.As(new(messagessvc.Service)))),
		fx.Provide(fx.Annotate(microService.New, fx.As(new(microsvc.Service)))),

		// Changed mappings make the live sessions decode anew, like new schemas do.
		fx.Invoke(func(mappingsSvc mappingssvc.Service, liveSvc livesvc.Service) error {
			ms, ok := mappingsSvc.(*mappingsService.Service)
			if !ok {
				return fmt.Errorf("mappings change wiring: Service is %T, want *mappings.Service", mappingsSvc)
			}
			ms.SetOnChangeCallback(func() { liveSvc.BroadcastReload(entities.LiveReloadMappings) })
			return nil
		}),

		// Workspace export/import: each domain registers a Section into the
		// "workspace-sections" group; new domain = implement Section + one line here.
		fx.Provide(AsWorkspaceSection(workspaceSections.NewConnectionsSection)),
		fx.Provide(AsWorkspaceSection(workspaceSections.NewProtoSourcesSection)),
		fx.Provide(AsWorkspaceSection(workspaceSections.NewMappingsSection)),
		fx.Provide(AsWorkspaceSection(workspaceSections.NewTemplatesSection)),
		fx.Provide(AsWorkspaceSection(workspaceSections.NewSettingsSection)),
		fx.Provide(func(db *sqlitedb.DB) workspacesvc.Transactor { return db }),
		fx.Provide(fx.Annotate(
			workspaceService.New,
			fx.ParamTags(`group:"workspace-sections"`),
			fx.As(new(workspacesvc.Service)),
		)),
	)
}

// AsWorkspaceSection annotates a Section constructor so its result lands in the
// workspace-sections group consumed by the workspace coordinator service.
func AsWorkspaceSection(f any) any {
	return fx.Annotate(f, fx.As(new(workspacesvc.Section)), fx.ResultTags(`group:"workspace-sections"`))
}

const bsrRequestTimeout = 2 * time.Minute

// newBSRRegistry creates the Buf Schema Registry client.
func newBSRRegistry() bsr.Registry {
	return bsr.New(&http.Client{Timeout: bsrRequestTimeout, CheckRedirect: weborigin.CheckRedirect})
}

// newConnectionsService lets the service read this host's nats CLI contexts only while Natscope serves the local machine alone.
func newConnectionsService(
	cfg *appconfig.Config,
	storage connectionsstorage.Storage,
	layouts layoutsstorage.Storage,
	natService natssvc.ConnectionManager,
) *connectionsService.Service {
	return connectionsService.New(storage, layouts, natService, readsHostCliContexts(cfg))
}

// readsHostCliContexts is false once the config lets other machines in: a remote bind, extra host names or web auth.
func readsHostCliContexts(cfg *appconfig.Config) bool {
	return !cfg.AllowRemote && len(cfg.AllowedHostsList()) == 0 && !cfg.WebAuth.Enabled()
}
