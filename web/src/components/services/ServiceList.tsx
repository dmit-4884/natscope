import { NavLink } from 'react-router-dom'
import type { MicroService } from '@/api/discovery'
import { plural } from '@/utils/plural'
import { useConnectionPaths } from '@/contexts/connection'
import { HealthBadge } from './HealthBadge'
import { healthOf, sumWindows, type EndpointWindow } from './serviceRates'
import { formatErrorShare, formatRequestRate } from './servicesUtils'

interface Props {
  services: MicroService[]
  windows: EndpointWindow[] | null
  statsShown: boolean
}

export function ServiceList({ services, windows, statsShown }: Props) {
  const paths = useConnectionPaths()
  return (
    <nav aria-label="Services" className="py-1">
      <ul>
        {services.map((service) => {
          const window = windows ? sumWindows(windows, (w) => w.service === service.name) : undefined
          return (
            <li key={service.name}>
              <NavLink
                to={paths.service(service.name)}
                className={({ isActive }) =>
                  `group block w-full text-left px-4 py-2.5 border-l-2 transition-colors ${
                    isActive ? 'bg-accent-light border-l-accent' : 'border-l-transparent hover:bg-surface-secondary'
                  }`
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-sm font-medium text-content-primary group-aria-[current=page]:text-accent-text"
                    title={service.name}
                  >
                    {service.name}
                  </span>
                  {statsShown && <HealthBadge health={healthOf(window)} compact />}
                </div>
                <div className="mt-0.5 text-xs text-content-tertiary truncate">
                  {plural(service.instances.length, 'instance')} · {plural(service.endpoints.length, 'endpoint')}
                  {service.versions.length > 0 && ` · v${service.versions.join(', v')}`}
                </div>
                {statsShown && (
                  <div className="mt-0.5 text-xs text-content-secondary tabular-nums">
                    {!window
                      ? 'Measuring…'
                      : window.requests === 0
                        ? 'No requests right now'
                        : `${formatRequestRate(window)} · ${formatErrorShare(window)} errors`}
                  </div>
                )}
              </NavLink>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
