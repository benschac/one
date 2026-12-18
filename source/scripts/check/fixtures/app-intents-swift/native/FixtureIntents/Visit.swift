import AppIntents

// Hands its work to the JavaScript handler for "fixture.visit". The
// identifier generates no action of its own.
struct VisitFixturePlace: AppIntent {
  static let title: LocalizedStringResource = "Visit Place"

  @Parameter(title: "Place") var target: FixturePlace

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let place = target.id
    if place == "cancel" {
      // app Swift ends the run it started
      Task {
        try? await Task.sleep(nanoseconds: 1_500_000_000)
        OneAppIntents.cancel("fixture.visit")
      }
    }
    // a slow place gets four seconds, not the usual twenty
    let reply = try await OneAppIntents.dispatch(
      "fixture.visit", payload: place, timeout: place == "slow" ? 4 : nil)
    return .result(value: reply, dialog: IntentDialog(stringLiteral: reply))
  }
}
