import { stringifyJson } from '@/utils/json'
import { CopyButton } from '@/components/ui'

interface JsonViewerProps {
  data: unknown
  title?: string
}

export default function JsonViewer({ data, title }: JsonViewerProps) {
  const jsonString = typeof data === 'string' ? data : stringifyJson(data, 2)

  return (
    <div className="bg-surface-inverse rounded-lg overflow-hidden">
      {title && (
        <div className="px-4 py-2 bg-gray-800 border-b border-gray-700 flex items-center justify-between">
          <h3 className="text-sm font-medium text-gray-200">{title}</h3>
          <CopyButton value={jsonString} variant="button" size="sm" className="bg-gray-700 text-gray-200 hover:bg-gray-600" />
        </div>
      )}
      <pre className="p-4 overflow-auto min-h-96 max-h-[800px] resize-y text-sm">
        <code className="text-gray-100 font-mono">{jsonString}</code>
      </pre>
    </div>
  )
}
