import XCTest

/// A walk through every page of the app with the simulated camera, in one language per run. It finds things by what
/// VoiceOver says, so a control without a name fails here. Pictures go to the folder in SHOTS.
final class Tour: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "io.github.teiermobi.furez")
  private let shots = ProcessInfo.processInfo.environment["SHOTS"]
  private let german = ProcessInfo.processInfo.environment["LANGUAGE"] != "en"
  private var number = 0

  override func setUp() {
    continueAfterFailure = false
    app.launchArguments = ["-AppleLanguages", german ? "(de)" : "(en)", "-AppleLocale", german ? "de_DE" : "en_GB"]
    app.launch()
  }

  private func say(_ de: String, _ en: String) -> String { german ? de : en }

  private func shot(_ name: String) {
    number += 1
    guard let shots else { return }
    let file = URL(fileURLWithPath: shots).appendingPathComponent(String(format: "%02d-%@.png", number, name))
    try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
  }

  private func settle(_ seconds: TimeInterval = 0.8) { Thread.sleep(forTimeInterval: seconds) }

  private func find(_ label: String, _ timeout: TimeInterval = 8, line: UInt = #line) -> XCUIElement {
    let element = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    if !element.waitForExistence(timeout: timeout) {
      print(app.debugDescription)
      XCTFail("fehlt: \(label)", line: line)
    }
    return element
  }

  /// Rows say "name, value".
  private func row(_ name: String, _ timeout: TimeInterval = 8, line: UInt = #line) -> XCUIElement {
    let predicate = NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), ")
    let element = app.buttons.matching(predicate).firstMatch
    XCTAssertTrue(element.waitForExistence(timeout: timeout), "fehlt: \(name)", line: line)
    return element
  }

  private func scrollTo(_ element: XCUIElement) {
    for _ in 0..<8 where !element.isHittable { app.swipeUp(velocity: .slow) }
  }

  private var dial: XCUIElement { find(say("Rezeptrad", "Recipe dial")) }

  private func openRecipe() {
    dial.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    _ = find(say("Name des Rezepts", "Name of the recipe"))
    settle()
  }

  func testRecipes() {
    settle(1.5)
    shot("rad")
    XCTAssertTrue("\(dial.value ?? "")".contains(say("Stadt am Tag", "City by Day")), "\(dial.value ?? "")")
    // Held between two names, the picture lies between their looks.
    dial.swipeUp(velocity: .slow)
    settle()
    shot("rad-gedreht")
    XCTAssertFalse("\(dial.value ?? "")".contains(say("Stadt am Tag", "City by Day")))
    dial.swipeDown(velocity: .fast)
    settle()

    openRecipe()
    shot("rezept")
    find(say("Straße", "Street")).tap()
    settle()
    let highlights = row(say("Lichter", "Highlights"))
    scrollTo(highlights)
    highlights.tap()
    // The sign at the end of the scale.
    let scale = find(say("Lichter", "Highlights"))
    let before = "\(scale.value ?? "")"
    scale.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    settle(0.4)
    XCTAssertNotEqual("\(scale.value ?? "")", before)
    settle()
    shot("rezept-lichter")
    highlights.tap()
    let balance = row(say("Weißabgleich", "White balance"))
    balance.tap()
    settle()
    shot("rezept-weissabgleich")
    balance.tap()

    let film = row(say("Filmsimulation", "Film simulation"))
    for _ in 0..<4 where !film.isHittable { app.swipeDown(velocity: .slow) }
    film.tap()
    let films = find(say("Filmsimulation", "Film simulation"))
    settle()
    films.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6)).tap()
    settle()
    shot("film")
    find(say("Zurück", "Back")).tap()
    settle()
    find(say("Änderungen zurücknehmen", "Undo changes")).tap()
    settle()
    XCTAssertFalse(app.buttons[say("Änderungen zurücknehmen", "Undo changes")].exists)

    find(say("Mehr", "More")).tap()
    settle()
    shot("rezept-mehr")
    find(say("Duplizieren", "Duplicate")).tap()
    settle(1.2)
    find(say("Mehr", "More")).tap()
    settle()
    find(say("Löschen", "Delete")).tap()
    settle()
    shot("geloescht")
    find(say("Rückgängig", "Undo")).tap()
    settle()
    XCTAssertTrue("\(dial.value ?? "")".contains(say("Kopie", "copy")), "\(dial.value ?? "")")
  }

  func testAdd() {
    find(say("Rezept hinzufügen", "Add recipe")).tap()
    settle()
    shot("hinzufuegen")
    row(say("Text einfügen", "Paste text")).tap()
    let field = app.textViews.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    // A fresh simulator explains its keyboard first.
    let explained = app.buttons["Continue"]
    if explained.waitForExistence(timeout: 2) { explained.tap() }
    field.typeText("Harbour Light\nFilm Simulation: Nostalgic Neg.\nHighlight: -1\nShadow: +1.5\nColor: +2\nGrain: weird")
    settle(1.2)
    shot("text")
    app.swipeUp(velocity: .slow)
    settle()
    find(say("Übernehmen", "Add")).tap()
    settle(1.2)
    XCTAssertTrue("\(dial.value ?? "")".contains("Harbour Light"), "\(dial.value ?? "")")
    shot("uebernommen")
  }

  /// A recipe file as the Mac app writes it. run.sh opens it from outside once the app is running.
  func testFile() {
    let found = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH 'Morning Walk, '")).firstMatch
    XCTAssertTrue(found.waitForExistence(timeout: 60), "fehlt: Morning Walk")
    settle()
    shot("datei")
    find(say("Übernehmen", "Add")).tap()
    settle(1.2)
    XCTAssertTrue("\(dial.value ?? "")".contains("Morning Walk"), "\(dial.value ?? "")")
  }

  /// The preview on a photo from the library. run.sh puts a sample there.
  func testOwnPhoto() {
    openRecipe()
    find(say("Eigenes", "My photo")).tap()
    let photo = app.images.matching(NSPredicate(format: "identifier BEGINSWITH 'PXG'")).firstMatch
    if !photo.waitForExistence(timeout: 20) {
      print(app.debugDescription)
      XCTFail("fehlt: Fotos")
    }
    settle()
    photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let own = find(say("Eigenes", "My photo"), 20)
    for _ in 0..<40 where !own.isSelected { settle(0.3) }
    XCTAssertTrue(own.isSelected)
    settle(1.2)
    shot("eigenes-foto")
  }

  /// Without the simulated camera nothing touches Bluetooth, and so nothing asks for it, before someone looks for one.
  func testNoBluetooth() {
    find(say("Einstellungen", "Settings")).tap()
    let simulated = app.switches[say("Simulierte Kamera", "Simulated camera")].firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 8))
    simulated.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    settle()
    shot("simulation-aus")
    XCTAssertEqual("\(simulated.value ?? "")", "0")
    find(say("Kamera", "Camera")).tap()
    let search = find(say("Kamera suchen", "Find camera"))
    settle(2)
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    XCTAssertFalse(system.alerts.firstMatch.exists)
    // A simulator has no Bluetooth: the page has to say so and stay usable.
    search.tap()
    settle(3)
    shot("ohne-bluetooth")
    XCTAssertTrue(find(say("Kamera suchen", "Find camera")).isEnabled)
  }

  func testSettings() {
    find(say("Einstellungen", "Settings")).tap()
    settle()
    shot("einstellungen")
    find(say("Grün", "Green")).tap()
    settle()
    row(say("Dank und Lizenzen", "Thanks and licences")).tap()
    settle()
    shot("dank")
    find(say("Zurück", "Back")).tap()
    settle()
    find(say("Rezepte", "Recipes")).tap()
    settle()
    shot("akzent-gruen")
  }

  func testCamera() {
    find(say("Kamera", "Camera")).tap()
    settle()
    shot("kamera-start")
    find(say("Einstellungen", "Settings")).tap()
    let simulated = app.switches.firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 5), "ohne simulierte Kamera gebaut")
    scrollTo(simulated)
    if "\(simulated.value ?? "")" == "0" { simulated.tap() }
    find(say("Rezepte", "Recipes")).tap()
    settle()
    openRecipe()
    find(say("Auf die Kamera", "Send to camera")).tap()

    find(say("Kamera suchen", "Find camera")).tap()
    _ = find(say("Vergleiche die sechs Ziffern", "Compare the six digits"))
    shot("kamera-koppeln")
    let trial = find(say("Probe starten", "Start trial"), 15)
    settle()
    shot("kamera-probe")
    trial.tap()
    settle(1.6)
    shot("kamera-probe-laeuft")
    let cycle = find(say("Kamera aus- und einschalten", "Switch camera off and on"), 25)
    settle()
    shot("kamera-aus")
    cycle.tap()
    let again = find(say("Verbinden und vergleichen", "Connect and compare"))
    settle()
    shot("kamera-an")
    again.tap()
    let slot = row("FS1", 25)
    for _ in 0..<40 where !slot.isEnabled || slot.label.contains("…") { settle(0.3) }
    settle()
    shot("kamera-bereit")
    slot.tap()
    let start = find(say("Jetzt übertragen", "Transfer now"))
    for _ in 0..<40 where !start.isEnabled { settle(0.3) }
    settle()
    shot("uebertragen")
    start.tap()
    settle(1.6)
    shot("uebertragen-laeuft")
    _ = find(say("Liegt auf FS1.", "Now on FS1."), 30)
    settle(1.2)
    shot("uebertragen-fertig")
    find(say("Fertig", "Done")).tap()
    let filled = row("FS1", 25)
    for _ in 0..<40 where filled.label.contains("…") { settle(0.3) }
    XCTAssertTrue(filled.label.contains(say("Stadt am Tag", "City by Day")), filled.label)
    settle()
    shot("kamera-belegt")

    row("Backups").tap()
    settle()
    shot("backups")
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", say("Vor FS1", "Before FS1"))).firstMatch.tap()
    settle()
    shot("zurueckspielen")
    find(say("Jetzt zurückspielen", "Restore now")).tap()
    _ = find(say("Zurückgespielt", "Restored"), 30)
    settle()
    shot("zurueckgespielt")
    find(say("Fertig", "Done")).tap()
    settle()
    find(say("Rezepte", "Recipes")).tap()
    settle()
    shot("rad-am-ende")
  }
}
