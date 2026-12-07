import { useLayoutEffect, useRef } from 'react'

type Props = {
  name: string
  region: string
  className?: string
}

/**
 * Territory title above the map: the name stays on one line and shrinks when
 * it's long; the region sits on a fixed line underneath so it doesn't jump.
 */
export function PlaceHeading({ name, region, className = '' }: Props) {
  const nameRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const el = nameRef.current
    if (!el?.parentElement) return
    function fit() {
      el!.style.fontSize = ''
      const overflow = el!.scrollWidth / el!.clientWidth
      if (overflow > 1) {
        el!.style.fontSize = `${(parseFloat(getComputedStyle(el!).fontSize) / overflow) * 0.97}px`
      }
    }
    fit()
    document.fonts.ready.then(fit, () => {})
    const observer = new ResizeObserver(fit)
    observer.observe(el.parentElement)
    return () => observer.disconnect()
  }, [name])

  return (
    <p className={`place ${className}`.trim()}>
      <span ref={nameRef} className="place-name">
        {name}
      </span>
      <span className="place-region">{region}</span>
    </p>
  )
}
