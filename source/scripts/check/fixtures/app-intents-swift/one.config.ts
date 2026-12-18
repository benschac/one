import type { OneProjectOptions } from 'one'

export default {
  app: { name: 'IntentSwiftFixture' },
  setupFile: { native: './setup.ts' },
  native: {
    reactNative: false,
    app: {
      ios: {
        bundleId: 'dev.onejs.intentswiftfixture',
        appIntents: {
          swiftPackages: ['./native/FixtureIntents'],
          // sent from Swift by VisitFixturePlace
          identifiers: ['fixture.visit'],
          actions: [
            { id: 'fixture.echo', title: 'Echo Text', textParameterTitle: 'Text' },
          ],
        },
      },
    },
  },
} satisfies OneProjectOptions
