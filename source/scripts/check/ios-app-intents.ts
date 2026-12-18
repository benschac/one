// Run with the runtime's pinned Bun. Pass a node_modules directory containing
// one, @one/native-compiler and @one/runtime-iphonesimulator-arm64.
// The Swift intents fixture needs a runtime kit that ships
// OneSwiftPackages.swiftinterface. Published kits lack it (issue 1477), and
// that part is then reported as skipped.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { iosHostLinkVariants } from '../../packages/peach-engine/core-abi/build/ios-host-sources'

const host = await Bun.file(
  join(import.meta.dir, '../../packages/peach-engine/core-abi/ios/host.mm'),
).text()
assert.deepEqual(iosHostLinkVariants(host, [], []), [
  { requires: [], excludes: ['oneHeadless'], flags: [] },
  { requires: ['oneHeadless'], excludes: [], flags: ['-DPEACH_ONE_HEADLESS=1'] },
])

const modules = resolve(process.argv[2])
const compiler = join(modules, '@one/native-compiler/bin/one-native.js')

type Metadata = {
  actions: Record<
    string,
    {
      title: { key: string }
      openAppWhenRun: boolean
      parameters: { title: { key: string } }[]
    }
  >
  entities: Record<string, unknown>
  queries: Record<string, unknown>
  autoShortcuts: { phraseTemplates: { key: string }[] }[]
  autoShortcutProviderMangledName: string
}

// a copy of a fixture app, built where nothing else is
function open(fixture: string, app: string) {
  const root = mkdtempSync(join(tmpdir(), 'one-intents-'))
  cpSync(join(import.meta.dir, 'fixtures', fixture), root, {
    recursive: true,
    // an editor leaves its Swift index in a package's .build
    filter: (source) => basename(source) !== '.build',
  })
  symlinkSync(modules, join(root, 'node_modules'))
  const output = join(root, '.one/native/ios-simulator')
  const bundle = join(output, app + '.app')
  const metadata = join(bundle, 'Metadata.appintents')
  const actions = join(metadata, 'extract.actionsdata')
  return {
    root,
    output,
    actions,
    build: () =>
      execFileSync(process.execPath, [compiler, 'ios-simulator'], {
        cwd: root,
        stdio: 'inherit',
      }),
    // a build that must stop, and what it said
    refused() {
      const run = spawnSync(process.execPath, [compiler, 'ios-simulator'], {
        cwd: root,
        encoding: 'utf8',
      })
      assert.notEqual(run.status, 0)
      return run.stdout + run.stderr
    },
    identifiers: (): string[] =>
      JSON.parse(
        execFileSync('plutil', [
          '-extract',
          'OneAppIntentIdentifiers',
          'json',
          '-o',
          '-',
          join(bundle, 'Info.plist'),
        ]).toString(),
      ),
    read: (): Promise<Metadata> => Bun.file(actions).json(),
    // Siri hears a phrase only after training has archived it
    trained: () => statSync(join(metadata, 'nlu/nlu.lzfse')).size > 0,
    compiled: (name: string) => statSync(join(output, 'app-native', name)).mtimeMs,
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}
const phrases = (data: Metadata) =>
  data.autoShortcuts
    .flatMap((shortcut) => shortcut.phraseTemplates.map((p) => p.key))
    .sort()

// Actions declared in config. One generates their intents and their provider.
const generated = open('app-intents', 'IntentFixture')
try {
  generated.build()
  const compiled = generated.compiled('PeachApp.o')
  assert.deepEqual(generated.identifiers(), ['fixture.echo', 'fixture.show'])
  const checkActions = async () => {
    const data = await generated.read()
    assert.equal(data.actions.OneAppIntent0.openAppWhenRun, false)
    assert.equal(data.actions.OneAppIntent0.parameters[0].title.key, 'Text')
    assert.equal(data.actions.OneAppIntent1.openAppWhenRun, true)
    assert.equal(data.autoShortcuts.length, 2)
    // the generated provider, OneAppShortcuts in the app's module
    assert.match(data.autoShortcutProviderMangledName, /PeachApp.*Shortcuts/)
    assert.deepEqual(phrases(data), [
      'Echo text in ${applicationName}',
      'Show destination in ${applicationName}',
    ])
    assert.ok(generated.trained())
  }
  await checkActions()
  // an action shows its result as a dialog unless it turns that off
  const swift = readFileSync(
    join(generated.output, 'app-shell-intents/OneAppIntents.swift'),
    'utf8',
  )
  const intent = (index: number) =>
    swift.split(`struct OneAppIntent${index}: AppIntent`)[1].split('\n}')[0]
  assert.match(intent(0), /ProvidesDialog/)
  assert.doesNotMatch(intent(1), /ProvidesDialog|IntentDialog/)
  generated.build()
  assert.equal(generated.compiled('PeachApp.o'), compiled)
  rmSync(join(generated.output, 'app-shell-intents/PeachApp.swiftconstvalues'))
  rmSync(generated.actions)
  generated.build()
  assert.ok(generated.compiled('PeachApp.o') > compiled)
  await checkActions()
} finally {
  generated.close()
}

// Intents the app wrote in Swift: an entity, its query, two intents and the
// app's provider, beside one generated action and one identifier Swift sends.
const kit = join(modules, '@one/runtime-iphonesimulator-arm64/kit')
if (!existsSync(join(kit, 'OneSwiftPackages.swiftinterface'))) {
  console.log(
    'SKIPPED the Swift intents fixture: this runtime kit has no OneSwiftPackages.swiftinterface (issue 1477)',
  )
} else {
  const owned = open('app-intents-swift', 'IntentSwiftFixture')
  try {
    owned.build()
    // the identifier Swift sends is delivered, and generates no action
    assert.deepEqual(owned.identifiers(), ['fixture.echo', 'fixture.visit'])
    const data = await owned.read()
    assert.deepEqual(Object.keys(data.actions).sort(), [
      'OneAppIntent0',
      'OpenFixturePlace',
      'VisitFixturePlace',
    ])
    assert.equal(data.actions.OneAppIntent0.title.key, 'Echo Text')
    assert.equal(data.actions.VisitFixturePlace.parameters[0].title.key, 'Place')
    assert.deepEqual(Object.keys(data.entities), ['FixturePlace'])
    assert.deepEqual(Object.keys(data.queries), ['FixturePlaces'])
    // iOS reads one provider. It is the app's, with every phrase it declares.
    assert.match(data.autoShortcutProviderMangledName, /FixtureIntents.*Shortcuts/)
    assert.deepEqual(phrases(data), [
      'Open ${target} in ${applicationName}',
      'Open a place in ${applicationName}',
      'Visit ${target} in ${applicationName}',
      'Visit a place in ${applicationName}',
    ])
    assert.ok(owned.trained())
    const objects = ['PeachApp.o', 'OneSwiftPackage_FixtureIntents.o']
    const compiled = objects.map(owned.compiled)
    owned.build()
    assert.deepEqual(objects.map(owned.compiled), compiled)
    // a generated action cannot declare a phrase beside the app's provider
    const config = join(owned.root, 'one.config.ts')
    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace(
        "textParameterTitle: 'Text'",
        "textParameterTitle: 'Text', shortcutPhrase: 'Echo text in {app}'",
      ),
    )
    assert.match(
      owned.refused(),
      /"fixture\.echo" declares a shortcut phrase, but the app has its own AppShortcutsProvider/,
    )
  } finally {
    owned.close()
  }
}
console.log('app intents ok')
