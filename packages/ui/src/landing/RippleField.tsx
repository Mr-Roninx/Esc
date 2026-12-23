import { useEffect, useRef } from 'react'

// Ground plane, in units of the viewing distance
const NEAR = 1.5
const FAR = 5
const ROW_STEP = 1.018
const COLUMN_STEP = 0.036
const CAMERA_HEIGHT = 1.1
const WAVE_HEIGHT = 0.13
const TOP_MARGIN = 90
const SHADES = 16
const SETTLE_MS = 875
const INTRO_SPEED = 0.012

function channels(color: string) {
  return [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16))
}

/** One change at the center, spreading outward. Moves on load and when pointed at, then rests. */
function startRipple(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')
  if (!context) return () => {}

  const style = getComputedStyle(canvas)
  const rest = channels(style.getPropertyValue('--dot').trim())
  const lit = channels(style.getPropertyValue('--lime').trim())
  const shades = Array.from({ length: SHADES }, (_, index) => {
    const mix = index / (SHADES - 1)
    return `rgb(${rest.map((value, i) => Math.round(value + (lit[i] - value) * mix)).join(' ')})`
  })
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')

  let width = 0
  let height = 0
  let focal = 0
  const source = { x: 0.35, depth: 2.5 }
  const target = { ...source }
  // The opening wave travels INTRO_SPEED * SETTLE_MS, so this start leaves a peak at the source
  let phase = still.matches ? 0 : -INTRO_SPEED * SETTLE_MS
  let speed = 0
  let frame = 0
  let last = 0

  const draw = () => {
    context.clearRect(0, 0, width, height)
    const batches: number[][] = shades.map(() => [])
    const offset = (focal * CAMERA_HEIGHT) / FAR - TOP_MARGIN
    for (let depth = FAR; depth > NEAR; depth /= ROW_STEP) {
      const scale = focal / depth
      const reach = Math.ceil(width / 2 / scale / COLUMN_STEP)
      for (let column = -reach; column <= reach; column++) {
        const x = column * COLUMN_STEP
        const distance = Math.hypot(x - source.x, depth - source.depth)
        const wave = Math.cos(distance * 11 - phase)
        const strength = Math.exp(-distance * 1.35)
        const light = strength * (0.35 + 0.65 * Math.max(0, wave))
        const size = (4.2 / depth) * (1 + light * 1.5)
        const y = scale * (CAMERA_HEIGHT - WAVE_HEIGHT * wave * strength) - offset
        if (y > height) continue
        batches[Math.min(SHADES - 1, Math.round(light * 1.5 * (SHADES - 1)))].push(width / 2 + x * scale, y, size)
      }
    }
    batches.forEach((dots, shade) => {
      context.fillStyle = shades[shade]
      context.beginPath()
      for (let i = 0; i < dots.length; i += 3) {
        context.moveTo(dots[i] + dots[i + 2], dots[i + 1])
        context.arc(dots[i], dots[i + 1], dots[i + 2], 0, Math.PI * 2)
      }
      context.fill()
    })
  }

  const step = (now: number) => {
    const elapsed = Math.min(now - last, 40)
    last = now
    phase += speed * elapsed
    speed *= Math.exp(-elapsed / SETTLE_MS)
    const follow = 1 - Math.exp(-elapsed / 160)
    source.x += (target.x - source.x) * follow
    source.depth += (target.depth - source.depth) * follow
    draw()
    frame = speed > 0.0001 ? requestAnimationFrame(step) : 0
  }

  const push = (nextSpeed: number) => {
    speed = Math.max(speed, nextSpeed)
    if (frame) return
    last = performance.now()
    frame = requestAnimationFrame(step)
  }

  const onPointerMove = (event: PointerEvent) => {
    if (still.matches || event.pointerType === 'touch') return
    const box = canvas.getBoundingClientRect()
    const groundY = event.clientY - box.top + (focal * CAMERA_HEIGHT) / FAR - TOP_MARGIN
    if (event.clientY < box.top + TOP_MARGIN) return
    target.depth = Math.min(FAR, Math.max(NEAR, (focal * CAMERA_HEIGHT) / groundY))
    target.x = ((event.clientX - box.left - width / 2) * target.depth) / focal
    push(0.005)
  }

  const resize = new ResizeObserver(() => {
    const ratio = Math.min(window.devicePixelRatio, 2)
    width = canvas.clientWidth
    height = canvas.clientHeight
    focal = Math.max(width * 0.9, 820)
    canvas.width = width * ratio
    canvas.height = height * ratio
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    draw()
  })

  resize.observe(canvas)
  const area = canvas.parentElement ?? canvas
  area.addEventListener('pointermove', onPointerMove)
  if (!still.matches) push(INTRO_SPEED)

  return () => {
    resize.disconnect()
    area.removeEventListener('pointermove', onPointerMove)
    cancelAnimationFrame(frame)
  }
}

/** Fills the bottom of its parent and follows the pointer anywhere over it. */
export function RippleField() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => (canvas.current ? startRipple(canvas.current) : undefined), [])
  return <canvas ref={canvas} className="ripple-field" aria-hidden="true" />
}
