import { useEffect, useState } from 'react'

export function CopyButton({ text, label, children = 'Copy' }: { text: string; label?: string; children?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), 1800)
    return () => clearTimeout(timer)
  }, [state])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <button type="button" className="copy" aria-label={state === 'idle' ? label : undefined} onClick={() => void copy()}>
      <span role="status">{state === 'idle' ? children : state === 'copied' ? 'Copied' : 'Select and copy'}</span>
    </button>
  )
}
