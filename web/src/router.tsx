import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom'
import RootLayout from './components/common/RootLayout'
import ConnectedLayout from './components/common/ConnectedLayout'
import NotFoundPage from './components/common/NotFoundPage'
import RouteErrorPage from './components/common/RouteErrorPage'
import { MainContent } from './components/common/MainContent'
import { LazyRoute } from './components/common/LazyRoute'
import { KeyedByParam } from './components/common/KeyedByParam'
import { lazyPage } from './components/common/lazyPage'
import type { PageHandle } from './components/common/useDocumentTitle'
import StreamView from './components/streams/StreamView'
import { LazyJsonCodeMirror } from './components/common/editor/LazyJsonCodeMirror'
import { LazyServerInfo } from './components/streams/LazyServerInfo'
import ConnectionSelector from './components/connections/ConnectionSelector'
import { ReadOnlyGate } from './components/connections/ReadOnlyGate'
import { streamNameOf } from './utils/paths'

// Stream tab components (eagerly loaded as they're commonly used)
import MessagesTab from './components/streams/MessagesTab'
import StreamsIndexPage from './components/streams/StreamsIndexPage'
import PublishTab from './components/streams/PublishTab'

// Lazy loaded components for better initial bundle size
const CreateStreamPage = lazyPage(() => import('./components/streams/CreateStreamPage'))
const StreamConfigTab = lazyPage(() => import('./components/streams/StreamConfigTab'))
const StreamConsumersTab = lazyPage(() => import('./components/streams/StreamConsumersTab'))
const StreamRelationsTab = lazyPage(() => import('./components/streams/StreamRelationsTab'))
const KVStorePage = lazyPage(() => import('./components/kv/KVStorePage'))
const CreateKVPage = lazyPage(() => import('./components/kv/CreateKVPage'))
const EditKVPage = lazyPage(() => import('./components/kv/EditKVPage'))
const KVOverviewPage = lazyPage(() => import('./components/kv/KVOverviewPage'))
const ObjectStorePage = lazyPage(() => import('./components/objects/ObjectStorePage'))
const CreateObjectBucketPage = lazyPage(() => import('./components/objects/CreateObjectBucketPage'))
const ObjectsOverviewPage = lazyPage(() => import('./components/objects/ObjectsOverviewPage'))
const RequestPage = lazyPage(() => import('./components/request/RequestPage'))
const SubscribePage = lazyPage(() => import('./components/subscribe/SubscribePage'))
const ServicesPage = lazyPage(() => import('./components/services/ServicesPage'))
const BookmarksPage = lazyPage(() => import('./components/bookmarks/BookmarksPage'))
const ConsumersPage = lazyPage(() => import('./components/consumers/ConsumersPage'))

export function preloadRoutes() {
  for (const page of [
    CreateStreamPage,
    StreamConfigTab,
    StreamConsumersTab,
    StreamRelationsTab,
    KVStorePage,
    CreateKVPage,
    EditKVPage,
    KVOverviewPage,
    ObjectStorePage,
    CreateObjectBucketPage,
    ObjectsOverviewPage,
    RequestPage,
    SubscribePage,
    ServicesPage,
    ConsumersPage,
    BookmarksPage,
    LazyJsonCodeMirror,
    LazyServerInfo,
  ]) {
    void page.preload().catch(() => undefined)
  }
}

// Settings pages are eager-loaded: lazy-load + Suspense caused a
// "Loading..." flash on every tab switch.
import SettingsLayout from './components/settings/page/SettingsLayout'
import ConnectionsPage from './components/settings/page/ConnectionsPage'
import ConnectionEditPage from './components/settings/page/ConnectionEditPage'
import ProtoPage from './components/settings/page/ProtoPage'
import ProtoSourceEditPage from './components/settings/page/ProtoSourceEditPage'
import MappingsPage from './components/settings/page/MappingsPage'
import PreferencesPage from './components/settings/page/PreferencesPage'
import WorkspacePage from './components/settings/page/WorkspacePage'
import TemplatesPage from './components/settings/page/TemplatesPage'

const titled = (title: PageHandle['title']): { handle: PageHandle } => ({ handle: { title } })
const streamTitle = (tab: string) => titled((params) => `${streamNameOf(params)} · ${tab}`)
const notFound = { path: '*', element: <NotFoundPage />, ...titled('Page not found') }

/** The settings open from a connection, whose address they keep, and from the start screen. */
const settings: RouteObject = {
  path: 'settings',
  element: <LazyRoute><SettingsLayout /></LazyRoute>,
  children: [
    { index: true, element: <Navigate to="connections" replace /> },
    { path: 'connections', element: <LazyRoute><ConnectionsPage /></LazyRoute>, ...titled('Connections · Settings') },
    { path: 'connections/new', element: <LazyRoute><ConnectionEditPage mode="create" /></LazyRoute>, ...titled('New connection · Settings') },
    { path: 'connections/:id/edit', element: <LazyRoute><ConnectionEditPage mode="edit" /></LazyRoute>, ...titled('Edit connection · Settings') },
    { path: 'proto', element: <LazyRoute><ProtoPage /></LazyRoute>, ...titled('Proto files · Settings') },
    { path: 'proto/new', element: <LazyRoute><ProtoSourceEditPage mode="create" /></LazyRoute>, ...titled('New proto source · Settings') },
    { path: 'proto/:id/edit', element: <LazyRoute><ProtoSourceEditPage mode="edit" /></LazyRoute>, ...titled('Edit proto source · Settings') },
    { path: 'mappings', element: <LazyRoute><MappingsPage /></LazyRoute>, ...titled('Mappings · Settings') },
    { path: 'templates', element: <LazyRoute><TemplatesPage /></LazyRoute>, ...titled('Templates · Settings') },
    { path: 'preferences', element: <LazyRoute><PreferencesPage /></LazyRoute>, ...titled('Preferences · Settings') },
    { path: 'workspace', element: <LazyRoute><WorkspacePage /></LazyRoute>, ...titled('Workspace · Settings') },
    notFound,
  ],
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <ConnectionSelector /> },

      // The frame of the connection pages and of the settings, so what runs in it survives a look at the settings.
      {
        element: <ConnectedLayout />,
        children: [
          {
            path: 'c/:connectionId',
            children: [
              { index: true, element: <Navigate to="streams" replace /> },

              { path: 'streams', element: <StreamsIndexPage />, ...titled('Streams') },
              // Create new stream - must be before :streamName
              {
                path: 'streams/new',
                caseSensitive: true,
                element: <ReadOnlyGate><LazyRoute><CreateStreamPage /></LazyRoute></ReadOnlyGate>,
                ...titled('New stream'),
              },
              {
                path: 'streams/:streamName',
                element: <KeyedByParam param="streamName"><StreamView /></KeyedByParam>,
                children: [
                  { index: true, element: <Navigate to="messages" replace /> },
                  { path: 'messages', element: <MessagesTab />, ...streamTitle('Messages') },
                  { path: 'config', element: <LazyRoute><StreamConfigTab /></LazyRoute>, ...streamTitle('Config') },
                  { path: 'consumers', element: <LazyRoute><StreamConsumersTab /></LazyRoute>, ...streamTitle('Consumers') },
                  { path: 'relations', element: <LazyRoute><StreamRelationsTab /></LazyRoute>, ...streamTitle('Relations') },
                  { path: 'publish', element: <ReadOnlyGate><PublishTab /></ReadOnlyGate>, ...streamTitle('Publish') },
                ],
              },

              { path: 'kv', element: <LazyRoute><KVOverviewPage /></LazyRoute>, ...titled('KV buckets') },
              // Create new KV store - must be before :bucketName
              {
                path: 'kv/new',
                caseSensitive: true,
                element: <ReadOnlyGate><LazyRoute><CreateKVPage /></LazyRoute></ReadOnlyGate>,
                ...titled('New KV bucket'),
              },
              {
                path: 'kv/:bucketName',
                ...titled(({ bucketName }) => `${bucketName} · KV`),
                children: [
                  { index: true, element: <KeyedByParam param="bucketName"><LazyRoute><KVStorePage /></LazyRoute></KeyedByParam> },
                  // Same page for a bucket named "new", see connectionPaths
                  { path: 'view', element: <KeyedByParam param="bucketName"><LazyRoute><KVStorePage /></LazyRoute></KeyedByParam> },
                  { path: 'edit', element: <ReadOnlyGate><KeyedByParam param="bucketName"><LazyRoute><EditKVPage /></LazyRoute></KeyedByParam></ReadOnlyGate> },
                ],
              },

              { path: 'objects', element: <LazyRoute><ObjectsOverviewPage /></LazyRoute>, ...titled('Object buckets') },
              // Create new bucket - must be before :bucketName
              {
                path: 'objects/new',
                caseSensitive: true,
                element: <ReadOnlyGate><LazyRoute><CreateObjectBucketPage /></LazyRoute></ReadOnlyGate>,
                ...titled('New object bucket'),
              },
              {
                path: 'objects/:bucketName',
                ...titled(({ bucketName }) => `${bucketName} · Objects`),
                children: [
                  { index: true, element: <KeyedByParam param="bucketName"><LazyRoute><ObjectStorePage /></LazyRoute></KeyedByParam> },
                  { path: 'view', element: <KeyedByParam param="bucketName"><LazyRoute><ObjectStorePage /></LazyRoute></KeyedByParam> },
                ],
              },

              { path: 'consumers', element: <LazyRoute><ConsumersPage /></LazyRoute>, ...titled('Consumers') },
              { path: 'bookmarks', element: <LazyRoute><BookmarksPage /></LazyRoute>, ...titled('Bookmarks') },
              {
                path: 'request',
                element: <ReadOnlyGate><LazyRoute><RequestPage /></LazyRoute></ReadOnlyGate>,
                ...titled('Request / Reply'),
              },
              { path: 'subscribe', element: <LazyRoute><SubscribePage /></LazyRoute>, ...titled('Subscribe') },
              {
                path: 'services/:name?',
                element: <LazyRoute><ServicesPage /></LazyRoute>,
                ...titled(({ name }) => (name ? `${name} · Services` : 'Services')),
              },
              settings,
              notFound,
            ],
          },

          settings,
        ],
      },

      { ...notFound, element: <MainContent><NotFoundPage /></MainContent> },
    ],
  },
])
