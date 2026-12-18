import AppIntents

// App-owned data. One knows nothing about it.
struct FixturePlace: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Place"
  static let defaultQuery = FixturePlaces()

  let id: String
  let name: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

  static let all = [
    FixturePlace(id: "harbor", name: "Harbor"),
    FixturePlace(id: "summit", name: "Summit"),
    // the JavaScript handler never answers for these two
    FixturePlace(id: "slow", name: "Slow"),
    FixturePlace(id: "cancel", name: "Cancel"),
  ]
}

struct FixturePlaces: EnumerableEntityQuery {
  func entities(for identifiers: [String]) async throws -> [FixturePlace] {
    FixturePlace.all.filter { identifiers.contains($0.id) }
  }
  func allEntities() async throws -> [FixturePlace] { FixturePlace.all }
  func suggestedEntities() async throws -> [FixturePlace] { FixturePlace.all }
}

// Handled in Swift alone.
struct OpenFixturePlace: AppIntent {
  static let title: LocalizedStringResource = "Open Place"

  @Parameter(title: "Place") var target: FixturePlace

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    .result(value: target.name, dialog: "Opened \(target.name)")
  }
}
