import { useLayoutEffect, type MouseEvent } from 'react'

// What a click brings up can stand right under the pointer. Then the second half of a double
// click or tap presses something that nobody has read, such as "Grant access". A slow one
// takes up to half a second, and `event.detail` doesn't tell it from two clicks. But it is in
// the same place, so whoever goes on to something else doesn't have to wait.
const settling = 500
const near = 30
let changed = -Infinity
const nowhere = { x: -Infinity, y: -Infinity }
let last = nowhere
const change = () => {
  changed = performance.now()
}

/**
 * Call it with a value that differs whenever something else comes under the pointer, and
 * with undefined while there is nothing.
 */
export function useAppeared(step: unknown) {
  useLayoutEffect(() => {
    if (step === undefined) return
    change()
    // When it goes, what stood behind it is under the pointer.
    return change
  }, [step])
}

/**
 * For the element around everything that calls `useAppeared`. It ignores such a second click,
 * also on a box and its words. A press of the keyboard has no `detail` and counts.
 */
export const ignoresDoubleClicks = {
  onClickCapture(event: MouseEvent) {
    if (!event.detail) return
    const { clientX: x, clientY: y } = event
    const same = Math.hypot(x - last.x, y - last.y) <= near
    last = { x, y }
    if (!same || performance.now() - changed >= settling) return
    event.preventDefault()
    event.stopPropagation()
  },
  // Whoever typed since the last click isn't in the middle of a double click.
  onInputCapture() {
    last = nowhere
  },
}
