import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Whether a box that scrolls holds more than it shows, and whether more follows below. It
 * notices when the box or what is in it changes its size, and also when `text` changes.
 */
export function useMoreBelow(box: RefObject<HTMLElement | null>, text?: string) {
  const [long, setLong] = useState(false)
  const [more, setMore] = useState(false)
  useLayoutEffect(() => {
    const node = box.current!
    const check = () => {
      const hidden = node.scrollHeight - node.clientHeight
      setLong(hidden > 4)
      setMore(hidden - node.scrollTop > 4)
    }
    check()
    node.addEventListener('scroll', check, { passive: true })
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    // A box at its full height stays as it is when its content grows.
    for (const each of [node, ...node.children]) sizes?.observe(each)
    return () => {
      node.removeEventListener('scroll', check)
      sizes?.disconnect()
    }
  }, [box, text])
  return { long, more }
}

/**
 * Stands below the box and keeps its room when it doesn't show, so nothing moves. Whoever
 * hears the page gets all of the text anyway.
 */
export const MoreBelow = ({ more }: { more: boolean }) => (
  <small className="ds-more" data-more={more} aria-hidden="true">
    More below
  </small>
)
