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

  /// A picture of what is seen while a finger is down.
  private func shot(_ name: String, after seconds: TimeInterval, during action: () -> Void) {
    let taken = expectation(description: name)
    DispatchQueue.global().asyncAfter(deadline: .now() + seconds) {
      self.shot(name)
      taken.fulfill()
    }
    action()
    wait(for: [taken], timeout: 10)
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
    _ = find(say("Zurück", "Back"))
    settle()
  }

  private var scenePhoto: XCUIElement {
    let start = say("Vorschau von ", "Preview of ")
    return app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
  }
  private var scene: String { "\(scenePhoto.value ?? "")" }

  /// Sideways over the photo, to the next scene (left) or the one before it (right).
  private func turnScene(left: Bool, hold: TimeInterval = 0) {
    let from = scenePhoto.coordinate(withNormalizedOffset: CGVector(dx: left ? 0.8 : 0.2, dy: 0.45))
    drag(from, left ? -190 : 190, 0, .default, hold: hold)
  }

  private var nameField: XCUIElement { app.textFields[say("Name des Rezepts", "Name of the recipe")].firstMatch }

  /// The three things a person looks for first: each of them is a word on the page where they look, one tap away.
  private func tapWord(_ label: String, line: UInt = #line) {
    let word = app.buttons[label].firstMatch
    XCTAssertTrue(word.waitForExistence(timeout: 8) && word.isHittable, "fehlt: \(label)", line: line)
    word.tap()
  }
  private func edit() {
    tapWord(say("Bearbeiten", "Edit"))
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
  }

  /// The first start: the page that says what this is, and the three examples.
  private func begin() {
    let first = find(say("Mit drei Beispielen beginnen", "Begin with three examples"))
    // The mark of the start still lies over the page for a moment, and takes the tap.
    settle(1.5)
    first.tap()
    _ = dial
    settle()
  }

  /// However it is flicked, the dial knows where it stands: at both ends, after a bounce, and when it is caught.
  func testDial() {
    settle(1.5)
    begin()
    let (first, last) = (say("Stadt am Tag", "City by Day"), say("Klares Schwarz", "Clear Black"))
    func stands(on name: String, _ how: String) {
      settle(0.6)
      XCTAssertTrue("\(dial.value ?? "")".contains(name), "\(how): \(dial.value ?? "")")
    }
    for round in 1...6 {
      dial.swipeUp(velocity: .fast)
      stands(on: last, "\(round) up")
      dial.swipeUp(velocity: round.isMultiple(of: 2) ? .slow : .fast)
      stands(on: last, "\(round) over the end")
      dial.swipeDown(velocity: .fast)
      stands(on: first, "\(round) down")
      dial.swipeDown(velocity: round.isMultiple(of: 2) ? .fast : .slow)
      stands(on: first, "\(round) over the start")
    }
    openRecipe()
  }

  func testRecipes() {
    settle(1.5)
    shot("anfang")
    begin()
    shot("rad")
    XCTAssertTrue("\(dial.value ?? "")".contains(say("Stadt am Tag", "City by Day")), "\(dial.value ?? "")")
    // Held between two names, the picture lies between their looks.
    dial.swipeUp(velocity: .slow)
    settle()
    shot("rad-gedreht")
    XCTAssertFalse("\(dial.value ?? "")".contains(say("Stadt am Tag", "City by Day")))
    dial.swipeDown(velocity: .fast)
    settle()

    // Sideways the light changes, and the recipe stays.
    settle(1.5)
    shot("rad-hinweis")
    let recipe = "\(dial.value ?? "")"
    shot("rad-motiv-dazwischen", after: 1.4) { drag(middle, -150, 0, .slow, hold: 1.6) }
    settle(0.7)
    shot("rad-motiv")
    XCTAssertEqual("\(dial.value ?? "")", recipe)

    openRecipe()
    let chosen = scene
    settle(1.6)
    shot("rezept")
    turnScene(left: true)
    settle(0.7)
    shot("rezept-motiv")
    XCTAssertNotEqual(scene, chosen)
    turnScene(left: false)
    settle(1)
    XCTAssertEqual(scene, chosen)
    // The same without swiping: a tap beside the middle of the dots.
    let dots = CGVector(dx: 0.5, dy: 1)
    scenePhoto.coordinate(withNormalizedOffset: dots).withOffset(CGVector(dx: 40, dy: -20)).tap()
    settle(1.2)
    XCTAssertNotEqual(scene, chosen)
    scenePhoto.coordinate(withNormalizedOffset: dots).withOffset(CGVector(dx: -40, dy: -20)).tap()
    settle(1.2)
    XCTAssertEqual(scene, chosen)
    settle(2)
    shot("rezept-hinweis-halten")
    shot("rezept-gehalten", after: 1.6) { scenePhoto.press(forDuration: 2.2) }
    XCTAssertEqual(scene, chosen)

    // A value is tapped and opens below itself. The photo stays.
    let highlights = row(say("Lichter", "Highlights"))
    scrollTo(highlights)
    highlights.tap()
    settle()
    let scale = find(say("Lichter", "Highlights"))
    let before = "\(scale.value ?? "")"
    // The sign at the end of the scale.
    scale.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    settle(0.4)
    XCTAssertNotEqual("\(scale.value ?? "")", before)
    settle(1.5)
    shot("rezept-lichter")
    XCTAssertTrue(app.buttons[say("Fertig", "Done")].exists && scenePhoto.isHittable)
    // Two taps on the value take it back to where it was made.
    highlights.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)).doubleTap()
    settle()
    XCTAssertEqual(highlights.label, say("Lichter, 0", "Highlights, 0"))
    highlights.tap()
    settle()

    for (name, picture) in [
      (say("Filmsimulation", "Film simulation"), "rezept-film"),
      (say("Weißabgleich", "White balance"), "rezept-weissabgleich"),
    ] {
      let entry = row(name)
      for _ in 0..<4 where !entry.isHittable { app.swipeUp(velocity: .slow) }
      for _ in 0..<4 where !entry.isHittable { find(say("Notizen", "Notes")).swipeDown(velocity: .slow) }
      entry.tap()
      settle()
      let wheel = find(name)
      let before = "\(wheel.value ?? "")"
      drag(wheel.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.6)), 0, -60, .slow)
      settle(1)
      XCTAssertNotEqual("\(wheel.value ?? "")", before)
      shot(picture)
      entry.tap()
      settle()
    }
    let shift = row(say("WB-Verschiebung", "White balance shift"))
    scrollTo(shift)
    shift.tap()
    settle()
    find(say("Rot", "Red")).coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)).tap()
    settle()
    shot("rezept-verschiebung")

    // Nothing gets lost: thrown away, brought back, left in the middle, brought back again.
    find(say("Verwerfen", "Discard")).tap()
    settle()
    shot("rezept-verworfen")
    XCTAssertTrue(find(say("Auf die Kamera", "Send to camera")).exists)
    find(say("Rückgängig", "Undo")).tap()
    _ = find(say("Fertig", "Done"))
    settle()
    find(say("Zurück", "Back")).tap()
    settle()
    shot("rezept-verlassen")
    find(say("Rückgängig", "Undo")).tap()
    settle()
    openRecipe()
    XCTAssertTrue(find(say("Auf die Kamera", "Send to camera")).exists)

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

  /// A new recipe from the first page on, and an edit from the dial. Leaving a new one untouched leaves nothing behind.
  func testNew() {
    tapWord(say("Neues Rezept", "New recipe"))
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    shot("neu")
    find(say("Zurück", "Back")).tap()
    _ = find(say("Mit drei Beispielen beginnen", "Begin with three examples"))
    settle()
    // Thrown away before it was ever done, it is gone as well.
    tapWord(say("Neues Rezept", "New recipe"))
    row(say("Lichter", "Highlights")).tap()
    settle()
    find(say("Lichter", "Highlights")).coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    find(say("Verwerfen", "Discard")).tap()
    _ = find(say("Mit drei Beispielen beginnen", "Begin with three examples"))
    settle(1.5)
    tapWord(say("Neues Rezept", "New recipe"))
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    nameField.tap()
    dismissExplanation()
    nameField.typeText("Harbour Light\n")
    settle()
    shot("neu-benannt")
    tapWord(say("Fertig", "Done"))
    settle()
    find(say("Zurück", "Back")).tap()
    settle(1.2)
    XCTAssertTrue("\(dial.value ?? "")".contains("Harbour Light"), "\(dial.value ?? "")")
    shot("neu-auf-dem-rad")
    edit()
    shot("vom-rad-bearbeiten")
  }

  /// A fresh simulator explains its keyboard first.
  private func dismissExplanation() {
    let explained = app.buttons["Continue"]
    if explained.waitForExistence(timeout: 2) { explained.tap() }
  }

  func testAdd() {
    // From the empty page, without the examples.
    tapWord(say("Rezept importieren", "Import recipe"))
    settle()
    shot("importieren")
    row(say("Text einfügen", "Paste text")).tap()
    let field = app.textViews.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    dismissExplanation()
    field.typeText("Harbour Light\nFilm Simulation: Nostalgic Neg.\nHighlight: -1\nShadow: +1.5\nColor: +2\nGrain: weird")
    settle(1.2)
    shot("text")
    app.swipeUp(velocity: .slow)
    settle()
    find(say("Übernehmen", "Add")).tap()
    // It opens at once, to look at and to change.
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle(1.2)
    XCTAssertEqual("\(nameField.value ?? "")", "Harbour Light")
    shot("uebernommen")
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertTrue("\(dial.value ?? "")".contains("Harbour Light"), "\(dial.value ?? "")")
  }

  /// A recipe file as the Mac app writes it. run.sh opens it from outside once the app is running.
  func testFile() {
    let found = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH 'Morning Walk, '")).firstMatch
    XCTAssertTrue(found.waitForExistence(timeout: 60), "fehlt: Morning Walk")
    settle()
    shot("datei")
    find(say("Übernehmen", "Add")).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    XCTAssertEqual("\(nameField.value ?? "")", "Morning Walk")
  }

  /// The preview on a photo from the library. run.sh puts a sample there.
  func testOwnPhoto() {
    begin()
    openRecipe()
    let own = say("Eigenes Foto", "Your own photo")
    for _ in 0..<7 where scene != own {
      turnScene(left: false)
      settle(1)
    }
    XCTAssertEqual(scene, own)
    settle()
    shot("eigenes-foto-leer")
    find(say("Eigenes Foto wählen", "Choose your own photo")).tap()
    let photo = app.images.matching(NSPredicate(format: "identifier BEGINSWITH 'PXG'")).firstMatch
    if !photo.waitForExistence(timeout: 20) {
      print(app.debugDescription)
      XCTFail("fehlt: Fotos")
    }
    settle()
    photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    _ = find(say("Anderes Foto wählen", "Choose another photo"), 30)
    settle(1.2)
    shot("eigenes-foto")
  }

  /// The app starts with the real camera. Nothing touches Bluetooth, and so nothing asks for it, before someone looks for
  /// a camera.
  func testNoBluetooth() {
    find(say("Einstellungen", "Settings")).tap()
    let simulated = app.switches[say("Simulierte Kamera", "Simulated camera")].firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 8))
    XCTAssertEqual("\(simulated.value ?? "")", "0")
    find(say("Kamera", "Camera")).tap()
    let search = find(say("Schon gekoppelt", "Already paired"))
    settle(2)
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    XCTAssertFalse(system.alerts.firstMatch.exists)
    // A simulator has no Bluetooth: the page has to say so and stay usable.
    search.tap()
    settle(3)
    shot("ohne-bluetooth")
    XCTAssertTrue(search.isEnabled)
  }

  func testSettings() {
    begin()
    find(say("Einstellungen", "Settings")).tap()
    settle()
    shot("einstellungen")
    find(say("Grün", "Green")).tap()
    settle()
    let log = row(say("Verbindungsprotokoll kopieren", "Copy connection log"))
    scrollTo(log)
    log.tap()
    _ = find(say("Kopiert", "Copied"))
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
    begin()
    find(say("Kamera", "Camera")).tap()
    settle()
    shot("kamera-start")
    simulate()
    find(say("Rezepte", "Recipes")).tap()
    settle()
    openRecipe()
    find(say("Auf die Kamera", "Send to camera")).tap()

    find(say("Kamera verbinden", "Connect camera")).tap()
    settle()
    shot("kamera-einschalten")
    find(say("Weiter", "Next")).tap()
    settle()
    shot("kamera-taste")
    find(say("Weiter", "Next")).tap()
    settle()
    shot("kamera-kopplung")
    find(say("Kamera suchen", "Find camera")).tap()
    _ = find(say("Vergleiche die sechs Ziffern", "Compare the six digits"))
    shot("kamera-koppeln")
    // The simulated camera has its menu open at first, as the real one has after pairing.
    _ = find(say("Tippe den Auslöser an", "Please tap the shutter button"), 15)
    settle()
    shot("kamera-ausloeser")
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

  private func simulate() {
    find(say("Einstellungen", "Settings")).tap()
    let simulated = app.switches.firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 5), "ohne simulierte Kamera gebaut")
    scrollTo(simulated)
    if "\(simulated.value ?? "")" == "0" { simulated.tap() }
  }

  private func picture(_ number: Int) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "DSCF\(number)")).firstMatch
  }

  private func pair() {
    find(say("Kamera koppeln", "Pair camera")).tap()
    find(say("Kamera verbinden", "Connect camera")).tap()
    find(say("Weiter", "Next")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    settle()
    find(say("Kamera suchen", "Find camera")).tap()
    _ = find(say("Probe starten", "Start trial"), 30)
  }

  /// From the first start to the grid.
  private func openPhotos() {
    begin()
    simulate()
    find(say("Fotos", "Photos")).tap()
    settle()
    pair()
    find(say("Fotos", "Photos")).tap()
    find(say("Verbinden", "Connect")).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 20))
  }

  private var again: XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", say("Verbinde neu …", "Reconnecting …"))).firstMatch
  }

  /// Somebody hands a picture to another app, stays there, and comes back: everything is as it was, and the next picture
  /// comes without a tap on anything else.
  func testPhotosAway() {
    openPhotos()
    settle(8)
    picture(1074).tap()
    settle(1.6)
    find(say("Zurück", "Back")).tap()
    settle()
    shot("fotos-vorher")
    XCUIDevice.shared.press(.home)
    settle(40)
    app.activate()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 3), "fehlt: das Raster nach der Rückkehr")
    shot("fotos-zurueck")
    picture(1071).tap()
    XCTAssertTrue(again.waitForExistence(timeout: 5), "fehlt: Verbinde neu")
    shot("foto-verbinde-neu")
    XCTAssertTrue(again.waitForNonExistence(timeout: 15))
    settle(1.6)
    shot("foto-nach-der-rueckkehr")
    // A whole file as well.
    find(say("Teilen", "Share")).tap()
    settle()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'JPEG, '")).firstMatch.tap()
    XCTAssertTrue(app.otherElements["ActivityListView"].waitForExistence(timeout: 20), "fehlt: Teilen")
    settle()
    app.swipeDown(velocity: .fast)
    settle(1.5)
    if app.buttons[say("Abbrechen", "Cancel")].exists { app.buttons[say("Abbrechen", "Cancel")].firstMatch.tap() }
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertTrue(picture(1074).exists)
    find(say("Trennen", "Disconnect")).tap()
    _ = find(say("Fotos ohne Kabel", "Photos without a cable"))
  }

  /// The network goes away after 14 seconds, while somebody looks at the pictures.
  private func breakAway(_ kind: String) {
    app.terminate()
    app.launchArguments += ["-photosBreak", kind]
    app.launch()
    openPhotos()
    XCTAssertTrue(again.waitForExistence(timeout: 25), "fehlt: Verbinde neu")
    XCTAssertTrue(picture(1074).exists)
    shot("fotos-verbinde-neu")
    XCTAssertTrue(again.waitForNonExistence(timeout: 15))
    XCTAssertTrue(picture(1074).exists)
  }

  private func readOn() {
    settle(5)
    shot("fotos-danach")
    app.swipeUp()
    XCTAssertTrue(picture(1050).waitForExistence(timeout: 15), "fehlt: was nach dem Abriss gelesen wurde")
  }

  func testPhotosBreak() {
    breakAway("back")
    readOn()
  }

  /// It does not come back by itself: the pictures stay, and one tap tries again.
  func testPhotosGone() {
    breakAway("gone")
    let reopen = find(say("Neu verbinden", "Reconnect"))
    settle()
    shot("fotos-weg-geblieben")
    reopen.tap()
    XCTAssertTrue(reopen.waitForNonExistence(timeout: 5))
    XCTAssertTrue(again.waitForNonExistence(timeout: 15))
    readOn()
  }

  /// From a phone that knows no camera to its pictures in Photos and in the share sheet.
  func testPhotos() {
    let (photos, camera) = (say("Fotos", "Photos"), say("Kamera", "Camera"))
    let (keep, share) = (say("In Fotos sichern", "Save to Photos"), say("Teilen", "Share"))
    begin()
    simulate()
    find(photos).tap()
    settle()
    shot("fotos-erst-koppeln")
    pair()

    find(photos).tap()
    settle()
    shot("fotos-zu")
    find(say("Verbinden", "Connect")).tap()
    settle(0.6)
    shot("fotos-weg")
    settle(1.6)
    shot("fotos-netzwerk")
    _ = find(say("Drücke MENU/OK an der Kamera", "Press MENU/OK on the camera"))
    shot("fotos-ok")
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 15))
    shot("fotos-die-ersten")
    settle(12)
    shot("fotos")
    app.swipeUp(velocity: .fast)
    app.swipeUp(velocity: .fast)
    settle(2.5)
    shot("fotos-weiter-unten")
    app.swipeDown(velocity: .fast)
    app.swipeDown(velocity: .fast)
    app.swipeDown(velocity: .fast)
    settle(1.5)

    // As long as the photos are open nobody can start a transfer.
    find(camera).tap()
    _ = find(say("Die Fotos sind offen", "The photos are open"))
    settle()
    shot("kamera-fotos-offen")
    find(photos).tap()
    settle()

    picture(1074).tap()
    settle(1.6)
    shot("foto")
    app.swipeLeft()
    settle(1.6)
    shot("foto-daneben")
    find(keep).tap()
    // The simulator may remember the permission of an earlier run. Then the note is there at once, and gone again soon.
    let question = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    let kept = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", say("In Fotos gesichert", "Saved to Photos"))).firstMatch
    for _ in 0..<40 where !kept.exists {
      guard question.exists else { settle(0.2); continue }
      settle()
      shot("fotos-erlauben")
      question.buttons.allElementsBoundByIndex.last?.tap()
    }
    XCTAssertTrue(kept.exists, "fehlt: In Fotos gesichert")
    shot("foto-gesichert")
    find(say("Zurück", "Back")).tap()
    settle()

    find(say("Auswählen", "Select")).tap()
    for number in [1074, 1072, 1071] { picture(number).tap() }
    settle()
    shot("fotos-auswahl")
    find(share).tap()
    settle()
    shot("fotos-welche")
    // Somebody changes their mind: what the camera has begun still comes, and then the choice is there again.
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'JPEG + RAW, '")).firstMatch.tap()
    let stop = app.buttons.matching(NSPredicate(format: "label == %@", say("Abbrechen", "Cancel")))
    for _ in 0..<20 where stop.count < 2 { settle(0.1) }
    stop.allElementsBoundByIndex.max { $0.frame.midY < $1.frame.midY }?.tap()
    shot("fotos-abbruch")
    find(share).tap()
    settle()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'JPEG, '")).firstMatch.tap()
    settle(0.8)
    shot("fotos-laden")
    XCTAssertTrue(app.otherElements["ActivityListView"].waitForExistence(timeout: 20), "fehlt: Teilen")
    settle(1.5)
    shot("fotos-teilen")
    app.swipeDown(velocity: .fast)
    settle(1.5)
    if app.buttons[say("Abbrechen", "Cancel")].exists { app.buttons[say("Abbrechen", "Cancel")].firstMatch.tap() }
    find(say("Trennen", "Disconnect")).tap()
    _ = find(say("Fotos ohne Kabel", "Photos without a cable"))
  }

  /// Says when something was done, for frames.mjs.
  private func timed(_ name: String, _ action: () -> Void) {
    settle(1.5)
    let from = Date()
    action()
    print("FRAMES \(name) \(Int(from.timeIntervalSince1970 * 1000)) \(Int(Date().timeIntervalSince1970 * 1000))")
  }

  private func drag(_ from: XCUICoordinate, _ dx: Double, _ dy: Double, _ speed: XCUIGestureVelocity, hold: TimeInterval = 0) {
    from.press(
      forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: dx, dy: dy)), withVelocity: speed,
      thenHoldForDuration: hold)
  }

  /// A place on the screen that is not looked up again: looking for a control holds up the very thread that is measured.
  private func place(_ element: XCUIElement, _ dx: Double, _ dy: Double) -> XCUICoordinate {
    let frame = element.frame
    return app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: frame.minX + frame.width * dx, dy: frame.minY + frame.height * dy))
  }

  private var middle: XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5)) }

  /// The movements that have to be smooth, one after the other. Not part of the walk: `ONLY=testFrames`.
  func testFrames() {
    begin()
    settle(3)
    timed("standing") { settle(3) }
    timed("dial") {
      for _ in 0..<3 {
        drag(middle, 0, -260, .slow)
        drag(middle, 0, 260, .slow)
      }
    }
    timed("dial-scenes") {
      for _ in 0..<4 {
        drag(middle, -220, 0, .default)
        settle()
      }
    }
    timed("open-and-close") {
      for _ in 0..<3 {
        openRecipe()
        find(say("Zurück", "Back")).tap()
        settle()
      }
    }
    openRecipe()
    let photo = place(scenePhoto, 0.8, 0.45)
    timed("recipe-scenes") {
      for _ in 0..<4 {
        drag(photo, -190, 0, .default)
        settle()
      }
    }
    let film = row(say("Filmsimulation", "Film simulation"))
    film.tap()
    settle()
    let wheel = place(find(say("Filmsimulation", "Film simulation")), 0.4, 0.5)
    timed("film-dial") {
      for _ in 0..<3 {
        drag(wheel, 0, -200, .fast)
        settle(1)
        drag(wheel, 0, 200, .fast)
        settle(1)
      }
    }
    film.tap()
    settle()
    let highlights = row(say("Lichter", "Highlights"))
    scrollTo(highlights)
    timed("rows") {
      for _ in 0..<3 {
        highlights.tap()
        settle()
        highlights.tap()
        settle()
      }
    }
    highlights.tap()
    settle()
    let scale = place(find(say("Lichter", "Highlights")), 0.45, 0.5)
    timed("value-scale") {
      for _ in 0..<3 {
        drag(scale, 130, 0, .slow)
        drag(scale, -130, 0, .slow)
      }
    }
    find(say("Zurück", "Back")).tap()
    settle()
    timed("tabs") {
      for _ in 0..<3 {
        find(say("Kamera", "Camera")).tap()
        settle(0.6)
        find(say("Einstellungen", "Settings")).tap()
        settle(0.6)
        find(say("Rezepte", "Recipes")).tap()
        settle(0.6)
      }
    }
    settle(1)
    XCUIDevice.shared.press(.home)
    settle(3)
  }

  /// Nothing but the dial, long enough to look at the app from outside with `sample`. Not part of the walk.
  func testSpin() {
    if app.buttons[say("Mit drei Beispielen beginnen", "Begin with three examples")].waitForExistence(timeout: 3) { begin() }
    openRecipe()
    row(say("Filmsimulation", "Film simulation")).tap()
    settle(2)
    let wheel = find(say("Filmsimulation", "Film simulation"))
      .coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5))
    try? "now".write(toFile: "\(shots ?? NSTemporaryDirectory())/spinning", atomically: true, encoding: .utf8)
    for _ in 0..<5 {
      drag(wheel, 0, -200, .default)
      drag(wheel, 0, 200, .default)
    }
  }

  /// The same in one go, for a film: run.sh records it.
  func testFilm() {
    begin()
    settle(1.5)
    drag(middle, 0, -78, .slow)
    settle(0.9)
    drag(middle, -210, 0, .slow)
    settle(1.2)
    drag(middle, -210, 0, .slow)
    settle(1.2)
    openRecipe()
    settle(0.4)
    turnScene(left: true, hold: 0.3)
    settle(1)
    scenePhoto.press(forDuration: 1.4)
    settle(0.8)
    let highlights = row(say("Lichter", "Highlights"))
    scrollTo(highlights)
    highlights.tap()
    settle()
    let scale = find(say("Lichter", "Highlights")).coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5))
    drag(scale, 120, 0, .slow, hold: 0.4)
    settle(0.8)
    tapWord(say("Fertig", "Done"))
    settle(1)
  }

  /// The places of the bar, for the same kind of film.
  func testFilmPlaces() {
    begin()
    settle(1.5)
    find(say("Kamera", "Camera")).tap()
    settle(1.6)
    find(say("Einstellungen", "Settings")).tap()
    settle(1.4)
    find(say("Rezepte", "Recipes")).tap()
    settle(1.4)
  }
}
