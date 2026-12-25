// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"net/http"
	"time"

	"go.uber.org/fx"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/bsr"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/pkg/weborigin"

	bookmarkssvc "github.com/dmit-4884/natscope/internal/services/bookmarks"
	bookmarksService "github.com/dmit-4884/natscope/internal/services/bookmarks/bookmarks"
	connectionssvc "github.com/dmit-4884/natscope/internal/services/connections"
	connectionsService "github.com/dmit-4884/natscope/internal/services/connections/connections"
	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
	filewatcherService "github.com/dmit-4884/natscope/internal/services/filewatcher/filewatcher"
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
	natsService "github.com/dmit-4884/natscope/internal/services/nats/nats"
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
		fx.Provide(fx.Annotate(
			newNATSService,
			fx.As(fx.Self()),
			fx.As(new(natssvc.ConnectionManager)),
			fx.As(new(natssvc.RelationsReader)),
			fx.As(new(natssvc.LinkWatcher)),
		)),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.StatsReader { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.StreamReader { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.StreamManager { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.ConsumerManager { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.KVReader { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.KVManager { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.ObjectReader { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.ObjectManager { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.Publisher { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.Requester { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.Subscriber { return c })),
		fx.Provide(clientAs(func(c natsclient.Client) natsclient.ServiceDiscoverer { return c })),
		fx.Provide(fx.Annotate(newFileWatcher, fx.As(new(fwsvc.Service)))),
		fx.Provide(newBSRRegistry),
		fx.Provide(fx.Annotate(
			protoService.New,
			fx.As(new(protosvc.Registry)),
			fx.As(new(protosvc.Codec)),
			fx.As(new(protosvc.SourceManager)),
			fx.As(new(protosvc.SourceLister)),
			fx.As(new(protosvc.SourceTransfer)),
			fx.As(new(protosvc.ReloadNotifier)),
			fx.As(new(protosvc.Builder)),
		)),
		fx.Provide(fx.Annotate(newConnectionsService, fx.As(new(connectionssvc.Service)))),
		fx.Provide(fx.Annotate(bookmarksService.New, fx.As(new(bookmarkssvc.Service)))),
		fx.Provide(fx.Annotate(mappingsService.New, fx.As(new(mappingssvc.Service)), fx.As(new(mappingssvc.ChangeNotifier)))),
		fx.Provide(fx.Annotate(historyService.New, fx.As(new(historysvc.Service)))),
		fx.Provide(fx.Annotate(settingsService.New, fx.As(new(settingssvc.Service)))),
		fx.Provide(fx.Annotate(templatesService.New, fx.As(new(templatessvc.Service)))),
		fx.Provide(fx.Annotate(gitfetcherService.New, fx.As(new(gitfetchersvc.Service)))),
		fx.Provide(fx.Annotate(liveService.New, fx.As(new(livesvc.Service)))),
		fx.Provide(fx.Annotate(publishService.New, fx.As(new(publishsvc.Service)))),
		fx.Provide(fx.Annotate(messagesService.New, fx.As(new(messagessvc.Service)))),
		fx.Provide(fx.Annotate(microService.New, fx.As(new(microsvc.Service)))),

		// Changed mappings and new schemas make the live sessions decode anew.
		fx.Invoke(func(mappings mappingssvc.ChangeNotifier, schemas protosvc.ReloadNotifier, live livesvc.Service) {
			mappings.SetOnChangeCallback(func() { live.BroadcastReload(entities.LiveReloadMappings) })
			schemas.SetOnReloadCallback(func() { live.BroadcastReload(entities.LiveReloadSchemas) })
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

// newNATSService creates a new NATS service with lazy connection support.
func newNATSService(lc fx.Lifecycle, dialer natsclient.Dialer, connStore connectionsstorage.Storage) *natsService.Service {
	svc := natsService.New(dialer, connStore)
	lc.Append(fx.StopHook(svc.Close))
	return svc
}

// clientAs lets a consumer ask for the clients of the NATS service in one role alone.
func clientAs[Role any](narrow func(natsclient.Client) Role) func(*natsService.Service) natssvc.ClientAs[Role] {
	return func(svc *natsService.Service) natssvc.ClientAs[Role] { return natsService.As(svc, narrow) }
}

// newFileWatcher creates and starts the file watcher service.
func newFileWatcher(lc fx.Lifecycle) *filewatcherService.Service {
	svc := filewatcherService.New()
	lc.Append(fx.StartStopHook(svc.Start, svc.Stop))
	return svc
}
