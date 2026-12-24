import { useState, type DragEvent } from 'react'

/** Lets files be dropped on the element that gets `dropProps`. Without it the browser opens a dropped file in place of the page. */
export function useFileDrop(onDrop: (files: DataTransfer) => void, isBlocked = false) {
  const [isDragging, setIsDragging] = useState(false)
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      if (!isBlocked) setIsDragging(true)
    },
    onDragLeave: () => setIsDragging(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setIsDragging(false)
      if (!isBlocked) onDrop(event.dataTransfer)
    },
  }
  return { isDragging, dropProps }
}
