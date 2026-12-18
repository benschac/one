// bun source/scripts/check/ios-intent-delivery.ts (macOS)
import { mock } from 'bun:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type Invocation = {
  executionId: string
  identifier: string
  text?: string
  deadline?: number
}
const completed: unknown[][] = []
const pending: Invocation[] = []
const listeners = new Map<string, (invocation: Invocation) => void>()
let accept: boolean | undefined = true
let end: ((executionId: string, reason: string) => void) | undefined
const service: Record<string, unknown> = {
  addInvocationListener(identifier: string, listener: (invocation: Invocation) => void) {
    listeners.set(identifier, listener)
    return () => listeners.delete(identifier)
  },
  addEndListener(listener: typeof end) {
    end = listener
    return () => (end = undefined)
  },
  claimPending: (identifier: string) =>
    pending.splice(0).filter((invocation) => invocation.identifier === identifier),
  complete(...args: unknown[]) {
    completed.push(args)
    return accept
  },
}
mock.module('../../packages/one-v3/src/platform/serviceDriver.native', () => ({
  isIOS: () => true,
  isAndroid: () => false,
  createNativeService: () => service,
}))
const { AppIntents } =
  await import('../../packages/one-v3/src/platform/app-intents/index.native')
const settle = () => Bun.sleep(0)
const took = () => completed.splice(0)

// the text handler: cold requests are claimed, a string completes, a throw fails
const deadline = Date.now() + 20_000
pending.push(
  { executionId: 'a', identifier: 'echo', text: 'echo', deadline },
  { executionId: 'b', identifier: 'echo', deadline },
)
const echo = (text: string | null) => {
  if (!text) throw new Error('missing')
  return text
}
const remove = AppIntents.defineAction('echo', echo)
await settle()
assert.deepEqual(took(), [
  ['a', true, 'echo'],
  ['b', false, 'missing'],
])
assert.throws(() => AppIntents.defineAction('echo', echo), /already defined/)

// the invocation: identity, deadline, and an answer before the handler returns
const seen: unknown[] = []
let release = () => {}
const removeOpen = AppIntents.defineAction('open', async (text, invocation) => {
  if (text === 'early') {
    seen.push([invocation.id, invocation.identifier, invocation.deadline])
    seen.push(invocation.complete('answered'), invocation.complete('twice'))
    return
  }
  if (text === 'fail') {
    seen.push(invocation.fail('nope'))
    return 'ignored'
  }
  if (text === 'silent') return
  if (text === 'wait') {
    await new Promise<void>((resolve) => {
      invocation.signal.addEventListener('abort', () => resolve())
      release = resolve
    })
    seen.push([invocation.signal.aborted, invocation.ended, invocation.complete('late')])
    return 'late'
  }
  return text ?? ''
})
const open = (invocation: Omit<Invocation, 'identifier'>) =>
  listeners.get('open')!({ identifier: 'open', ...invocation })

open({ executionId: 'c', text: 'early', deadline })
await settle()
assert.deepEqual(seen.splice(0), [['c', 'open', deadline], true, false])
assert.deepEqual(took(), [['c', true, 'answered']])

// native refuses an answer that arrives after the invocation ended
accept = false
open({ executionId: 'd', text: 'early', deadline })
await settle()
assert.deepEqual(seen.splice(0), [['d', 'open', deadline], false, false])
assert.deepEqual(took(), [['d', true, 'answered']])
accept = true

open({ executionId: 'e', text: 'fail', deadline })
open({ executionId: 'f', text: 'silent', deadline })
await settle()
assert.deepEqual(seen.splice(0), [true])
assert.deepEqual(took(), [
  ['e', false, 'nope'],
  ['f', false, 'AppIntents action handler must return a string'],
])

// native ends a run: the signal aborts, and the handler's answer goes nowhere
for (const [executionId, reason] of [
  ['g', 'expired'],
  ['h', 'cancelled'],
]) {
  open({ executionId: executionId!, text: 'wait', deadline })
  await settle()
  end!('other', reason!)
  await settle()
  assert.deepEqual(seen, [])
  end!(executionId!, reason!)
  await settle()
  assert.deepEqual(seen.splice(0), [[true, reason, false]])
}
assert.deepEqual(took(), [])

// a run nothing ended still completes after the handler waits
open({ executionId: 'i', text: 'wait', deadline })
await settle()
release()
await settle()
assert.deepEqual(seen.splice(0), [[false, undefined, true]])
assert.deepEqual(took(), [['i', true, 'late']])

// removing the last handler stops watching for ends
remove()
remove()
assert.ok(end)
removeOpen()
assert.equal(end, undefined)

// a native runtime from before end events and accepted completions
delete service.addEndListener
accept = undefined
const removeOld = AppIntents.defineAction('open', (text, invocation) => {
  seen.push(invocation.deadline >= Date.now() + 19_000, invocation.complete(text ?? ''))
})
open({ executionId: 'j', text: 'old' })
await settle()
assert.deepEqual(seen.splice(0), [true, true])
assert.deepEqual(took(), [['j', true, 'old']])
removeOld()

// Run the coordinator and the Swift dispatch API with the generated Nitro types
// and the bundle's identifiers stubbed, and the limit cut to 0.3 seconds.
const work = mkdtempSync(join(tmpdir(), 'one-intent-'))
try {
  const ios = join(import.meta.dir, '../../packages/one-v3/native/apple/ios')
  const source = await Bun.file(join(ios, 'Nitro/HybridOneAppIntents.swift')).text()
  const main = join(work, 'main.swift')
  await Bun.write(
    main,
    source
      .replace(
        'import NitroModules',
        `
struct AppIntentInvocation {
  let executionId, identifier: String
  let text: String?
  let deadline: Double
}
protocol HybridOneAppIntentsSpec {}
func oneNativeError(_ code: String, _ message: String) -> Error { NSError(domain: code, code: 2) }
`,
      )
      .replace(/Bundle.main.object.+/, '["echo", "missing"]')
      .replace('TimeInterval = 20', 'TimeInterval = 0.3') +
      `
let host = OneAppIntentsCoordinator.shared
var log = [String](), ends = [String](), delivered = [AppIntentInvocation]()

func check(_ ok: Bool, _ what: String) {
  if ok { return }
  print("FAILED: " + what, log, ends)
  exit(1)
}
func pause(_ seconds: Double) async {
  try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
}
func thrown(_ work: Task<String, Error>) async -> OneAppIntentError? {
  do { _ = try await work.value } catch { return error as? OneAppIntentError }
  return nil
}

Task { @MainActor in
  // a request made before the host registers starts it, and waits for a handler
  var starts = 0
  host.perform(identifier: "echo", text: "first") { value, _ in log.append("first=" + (value ?? "nil")) }
  await pause(0.02)
  host.register { starts += 1 }
  check(starts == 1, "a pending request starts the host")
  _ = try! host.addListener("echo") { delivered.append($0) }
  _ = host.addEndListener { id, reason in ends.append(reason + ":" + id) }
  let cold = try! host.claimPending("echo")
  check(cold.count == 1 && cold[0].text == "first" && delivered.isEmpty, "claims the cold request once")
  check(abs(cold[0].deadline - (Date().timeIntervalSince1970 * 1000 + 280)) < 150, "deadline is on the wall clock")
  check(host.complete(cold[0].executionId, success: true, output: "first"), "takes the first completion")
  check(!host.complete(cold[0].executionId, success: false, output: "again"), "refuses a second completion")
  check(log == ["first=first"], "delivers the result")

  // cancelled before a handler has it: the caller hears, JavaScript has nothing to hear
  let early = host.begin(identifier: "missing", text: nil, timeout: 0) { _, error in
    log.append("early=\\(error!.code)")
    check(error!.localizedFailureReason == "Cancelled.", "a cancelled request reads plainly")
  }
  host.cancel(executionId: early)
  await pause(0.02)
  check(log.last == "early=4" && ends.isEmpty, "cancels a request no handler took")
  check((try! host.claimPending("missing")).isEmpty, "a cancelled request is gone")

  // cancelled after delivery: the handler hears, and its completion is refused
  let warm = host.begin(identifier: "echo", text: "x", timeout: 0) { _, error in
    log.append("warm=\\(error!.code)")
  }
  await pause(0.02)
  check(delivered.last?.executionId == warm, "delivers to a running handler")
  host.cancel(executionId: warm)
  await pause(0.02)
  check(log.last == "warm=4" && ends == ["cancelled:" + warm], "cancels a delivered request")
  check(!host.complete(warm, success: true, output: "late"), "refuses completion after cancel")

  // expired after delivery, on a shortened limit
  ends = []
  let slow = host.begin(identifier: "echo", text: nil, timeout: 0.05) { _, error in
    log.append("slow=\\(error!.code) " + error!.localizedDescription)
    check(error!.localizedFailureReason == "The app took too long to respond.", "an expired request reads plainly")
  }
  await pause(0.15)
  check(log.last == "slow=1 E_APP_INTENTS_TIMEOUT: action handler did not finish within 0.05 seconds",
    "reports the shortened limit")
  check(ends == ["expired:" + slow], "tells the handler the request expired")
  check(!host.complete(slow, success: true, output: "late"), "refuses completion after expiry")

  // a handler's failure keeps its code, and reads as the handler wrote it
  host.perform(identifier: "echo", text: "bad") { _, error in
    log.append("bad=\\(error!.code) " + error!.localizedDescription + " / " + (error!.localizedFailureReason ?? "nil"))
  }
  await pause(0.02)
  _ = host.complete(delivered.last!.executionId, success: false, output: "No echo today.")
  check(log.last == "bad=2 E_APP_INTENTS_HANDLER: No echo today. / No echo today.", "a handler failure reads plainly")

  // a timeout cannot extend the limit
  let capped = host.begin(identifier: "missing", text: nil, timeout: 60) { _, error in
    log.append("capped=" + error!.localizedDescription)
  }
  _ = capped
  await pause(0.45)
  check(log.last == "capped=E_APP_INTENTS_TIMEOUT: action handler did not finish within 0.3 seconds",
    "caps a longer timeout")

  // app Swift: the result, and a handler's failure as its own words
  ends = []
  let answered = Task { try await OneAppIntents.dispatch("echo", payload: "hello") }
  await pause(0.02)
  check(delivered.last?.text == "hello", "dispatch delivers the payload")
  check(host.complete(delivered.last!.executionId, success: true, output: "HELLO"), "dispatch completes")
  check((try? await answered.value) == "HELLO", "dispatch returns the output")

  let failing = Task { try await OneAppIntents.dispatch("echo") }
  await pause(0.02)
  _ = host.complete(delivered.last!.executionId, success: false, output: "That place is gone.")
  let failure = await thrown(failing)
  check(failure == .failed("That place is gone."), "dispatch throws the handler's failure")
  check(failure?.localizedDescription == "That place is gone.", "the failure is unprefixed")
  check(String(localized: failure!.localizedStringResource) == "That place is gone.", "and reads the same to the system")

  // the calling task is cancelled, as the system cancels an intent
  let stopped = Task { try await OneAppIntents.dispatch("echo", payload: "stop") }
  await pause(0.02)
  let stoppedId = delivered.last!.executionId
  stopped.cancel()
  check(await thrown(stopped) == .cancelled, "a cancelled task cancels the invocation")
  await pause(0.02)
  check(ends == ["cancelled:" + stoppedId], "and the handler hears it")

  // a task cancelled before it dispatches
  let before = Task { () -> String in
    await pause(0.05)
    return try await OneAppIntents.dispatch("echo", payload: "never")
  }
  before.cancel()
  check(await thrown(before) == .cancelled, "an already cancelled task does not run the handler")

  // cancelled by identifier from elsewhere in app Swift
  ends = []
  let one = Task { try await OneAppIntents.dispatch("echo", payload: "1") }
  let two = Task { try await OneAppIntents.dispatch("echo", payload: "2") }
  await pause(0.02)
  OneAppIntents.cancel("echo")
  let both = [await thrown(one), await thrown(two)]
  check(both == [.cancelled, .cancelled], "cancel(identifier) ends every invocation of it")
  await pause(0.02)
  check(ends.count == 2, "and each handler hears it")

  // expiry and an identifier the app did not list
  let expired = Task { try await OneAppIntents.dispatch("missing", timeout: 0.05) }
  check(await thrown(expired) == .expired, "dispatch expires")
  let unknown = Task { try await OneAppIntents.dispatch("unlisted") }
  check(await thrown(unknown) == .notConfigured("unlisted"), "dispatch rejects an unlisted identifier")
  print("coordinator ok")
  exit(0)
}
RunLoop.main.run(until: Date().addingTimeInterval(10))
print("FAILED: timed out", log, ends)
exit(1)
`,
  )
  const binary = join(work, 'check')
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-module-cache-path',
      work,
      main,
      join(ios, 'OneAppIntentsDispatch.swift'),
      '-o',
      binary,
    ],
    { stdio: 'inherit' },
  )
  execFileSync(binary, { stdio: 'inherit' })
} finally {
  rmSync(work, { recursive: true, force: true })
}
