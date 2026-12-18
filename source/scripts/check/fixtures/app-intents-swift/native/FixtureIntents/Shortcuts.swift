import AppIntents

// The app's one provider. One generates none beside it.
struct FixtureShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenFixturePlace(),
      phrases: [
        "Open a place in \(.applicationName)",
        "Open \(\.$target) in \(.applicationName)",
      ],
      shortTitle: "Open Place",
      systemImageName: "mappin"
    )
    AppShortcut(
      intent: VisitFixturePlace(),
      phrases: [
        "Visit a place in \(.applicationName)",
        "Visit \(\.$target) in \(.applicationName)",
      ],
      shortTitle: "Visit Place",
      systemImageName: "figure.walk"
    )
  }
}
