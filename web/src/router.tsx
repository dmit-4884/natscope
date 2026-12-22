import { createBrowserRouter, Navigate } from 'react-router-dom'
import RootLayout from './components/common/RootLayout'
import ConnectedLayout from './components/common/ConnectedLayout'
import NotFoundPage from './components/common/NotFoundPage'
import { LazyRoute } from './components/common/LazyRoute'
import { KeyedByParam } from './components/common/KeyedByParam'
import { lazyPage } from './components/common/lazyPage'
import StreamView from './components/streams/StreamView'
import ConnectionSelector from './components/connections/ConnectionSelector'
import { ReadOnlyGate } from './components/connections/ReadOnlyGate'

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
const ObjectsTab = lazyPage(() => import('./components/management/objects/ObjectsTab'))
const ObjectsOverviewPage = lazyPage(() => import('./components/objects/ObjectsOverviewPage'))
const RequestPage = lazyPage(() => import('./components/request/RequestPage'))
const SubscribePage = lazyPage(() => import('./components/subscribe/SubscribePage'))
const ServicesPage = lazyPage(() => import('./components/services/ServicesPage'))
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
    ObjectsTab,
    ObjectsOverviewPage,
    RequestPage,
    SubscribePage,
    ServicesPage,
    ConsumersPage,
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

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    children: [
      // Root - connection selector
      { index: true, element: <ConnectionSelector /> },

      // Connected state routes (pathless layout — guards via localStorage)
      {
        element: <ConnectedLayout />,
        children: [
          // Streams
          {
            path: 'streams',
            children: [
              { index: true, element: <StreamsIndexPage /> },
              // Create new stream - must be before :streamName
              { path: 'new', element: <ReadOnlyGate><LazyRoute><CreateStreamPage /></LazyRoute></ReadOnlyGate> },
              {
                path: ':streamName',
                element: <KeyedByParam param="streamName"><StreamView /></KeyedByParam>,
                children: [
                  { index: true, element: <Navigate to="messages" replace /> },
                  { path: 'messages', element: <MessagesTab /> },
                  { path: 'config', element: <LazyRoute><StreamConfigTab /></LazyRoute> },
                  { path: 'consumers', element: <LazyRoute><StreamConsumersTab /></LazyRoute> },
                  { path: 'relations', element: <LazyRoute><StreamRelationsTab /></LazyRoute> },
                  { path: 'publish', element: <ReadOnlyGate><PublishTab /></ReadOnlyGate> },
                  // Redirect old 'info' route to 'config'
                  { path: 'info', element: <Navigate to="../config" replace /> },
                ]
              }
            ]
          },

          // KV Stores
          {
            path: 'kv',
            children: [
              { index: true, element: <LazyRoute><KVOverviewPage /></LazyRoute> },
              // Create new KV store - must be before :bucketName
              { path: 'new', element: <ReadOnlyGate><LazyRoute><CreateKVPage /></LazyRoute></ReadOnlyGate> },
              // KV store view
              { path: ':bucketName', element: <KeyedByParam param="bucketName"><LazyRoute><KVStorePage /></LazyRoute></KeyedByParam> },
              // Same page for a bucket named "new", see bucketPath
              { path: ':bucketName/view', element: <KeyedByParam param="bucketName"><LazyRoute><KVStorePage /></LazyRoute></KeyedByParam> },
              { path: ':bucketName/edit', element: <ReadOnlyGate><KeyedByParam param="bucketName"><LazyRoute><EditKVPage /></LazyRoute></KeyedByParam></ReadOnlyGate> },
            ]
          },

          // Object Store
          {
            path: 'objects',
            children: [
              { index: true, element: <LazyRoute><ObjectsOverviewPage /></LazyRoute> },
              // Create new bucket - must be before :bucketName
              { path: 'new', element: <ReadOnlyGate><LazyRoute><ObjectsTab createMode /></LazyRoute></ReadOnlyGate> },
              // Object store view
              { path: ':bucketName', element: <KeyedByParam param="bucketName"><LazyRoute><ObjectsTab /></LazyRoute></KeyedByParam> },
              { path: ':bucketName/view', element: <KeyedByParam param="bucketName"><LazyRoute><ObjectsTab /></LazyRoute></KeyedByParam> },
            ]
          },

          { path: 'consumers', element: <LazyRoute><ConsumersPage /></LazyRoute> },

          // Request / Reply
          { path: 'request', element: <ReadOnlyGate><LazyRoute><RequestPage /></LazyRoute></ReadOnlyGate> },
          { path: 'subscribe', element: <LazyRoute><SubscribePage /></LazyRoute> },
          { path: 'services/:name?', element: <LazyRoute><ServicesPage /></LazyRoute> },

          // Settings (full-page version of the modal)
          {
            path: 'settings',
            element: <LazyRoute><SettingsLayout /></LazyRoute>,
            children: [
              { index: true, element: <Navigate to="connections" replace /> },
              { path: 'connections', element: <LazyRoute><ConnectionsPage /></LazyRoute> },
              { path: 'connections/new', element: <LazyRoute><ConnectionEditPage mode="create" /></LazyRoute> },
              { path: 'connections/:id/edit', element: <LazyRoute><ConnectionEditPage mode="edit" /></LazyRoute> },
              { path: 'proto', element: <LazyRoute><ProtoPage /></LazyRoute> },
              { path: 'proto/new', element: <LazyRoute><ProtoSourceEditPage mode="create" /></LazyRoute> },
              { path: 'proto/:id/edit', element: <LazyRoute><ProtoSourceEditPage mode="edit" /></LazyRoute> },
              { path: 'mappings', element: <LazyRoute><MappingsPage /></LazyRoute> },
              { path: 'templates', element: <LazyRoute><TemplatesPage /></LazyRoute> },
              { path: 'preferences', element: <LazyRoute><PreferencesPage /></LazyRoute> },
              { path: 'workspace', element: <LazyRoute><WorkspacePage /></LazyRoute> },
            ],
          },

          // Legacy routes - redirect to new paths
          { path: 'storage', element: <Navigate to="/objects" replace /> },
          { path: 'storage/kv', element: <Navigate to="/kv" replace /> },
          { path: 'storage/objects', element: <Navigate to="/objects" replace /> },
          { path: 'management', element: <Navigate to="/objects" replace /> },
          { path: 'management/streams', element: <Navigate to="/streams" replace /> },
          { path: 'management/consumers', element: <Navigate to="/consumers" replace /> },
          { path: 'management/kv', element: <Navigate to="/kv" replace /> },
          { path: 'management/objects', element: <Navigate to="/objects" replace /> },
          { path: 'buckets', element: <Navigate to="/objects" replace /> },
        ]
      },

      // Legacy /c/:connectionId routes - redirect to new flat paths
      { path: 'c/:connectionId/streams/*', element: <Navigate to="/streams" replace /> },
      { path: 'c/:connectionId/kv/*', element: <Navigate to="/kv" replace /> },
      { path: 'c/:connectionId/objects/*', element: <Navigate to="/objects" replace /> },
      { path: 'c/:connectionId', element: <Navigate to="/streams" replace /> },

      // 404 for unknown routes at root level
      { path: '*', element: <NotFoundPage fullScreen /> },
    ]
  }
])
