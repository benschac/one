import { One } from 'one'

let shown = ''
const listeners = new Set<() => void>()
export const snapshot = () => shown
export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function show(text: string) {
  shown = text
  for (const listener of listeners) listener()
}

// a generated action
One.AppIntents.defineAction('fixture.echo', (text) => text ?? '')

// sent from Swift by VisitFixturePlace. the payload is the place's id.
One.AppIntents.defineAction('fixture.visit', async (place, invocation) => {
  if (place === 'slow' || place === 'cancel') {
    // never answers: the run ends when it expires or Swift cancels it
    await new Promise<void>((resolve) =>
      invocation.signal.addEventListener('abort', () => resolve()),
    )
    show(`${place} ${invocation.ended}`)
    return ''
  }
  show(`Visited ${place}`)
  return `Visited ${place}`
})
