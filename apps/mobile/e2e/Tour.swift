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
    if !element.waitForExistence(timeout: timeout) {
      print(app.debugDescription)
      XCTFail("fehlt: \(name)", line: line)
    }
    return element
  }

  private func scrollTo(_ element: XCUIElement) {
    for _ in 0..<8 where !element.isHittable { app.swipeUp(velocity: .slow) }
  }

  /// The photo with the name of its recipe below it.
  private var dial: XCUIElement { find(say("Rezept", "Recipe")) }

  /// One swipe over the photo: on to the next recipe, or back.
  private func wipe(on: Bool = true, _ velocity: XCUIGestureVelocity = .fast) {
    drag(middle, on ? -200 : 200, 0, velocity)
  }

  /// The small photo in the corner of the large one.
  private var corner: XCUICoordinate {
    let (frame, gap) = (dial.frame, app.frame.height < 700 ? 14.0 : 22.0)
    return app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: frame.maxX - 14 - 27, dy: frame.maxY - 78 - gap - 14 - 27))
  }

  /// A small photo in the row below, counted from the left edge of the screen.
  private func tile(_ seat: Int) -> XCUICoordinate {
    let (small, frame) = (app.frame.height < 700, dial.frame)
    let size = small ? 56.0 : 64.0
    return app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: 28 + Double(seat) * (size + 8) + size / 2, dy: frame.maxY + 6 + size / 2))
  }

  /// What leads to more recipes stands behind one sign.
  private var plus: XCUIElement { row(say("Rezept hinzufügen", "Add a recipe")) }
  private func addNew() {
    plus.tap()
    settle()
    row(say("Neues Rezept", "New recipe")).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
  }
  /// It stands beside the own recipes, one tap away.
  private func openCollection() {
    row(say("Sammlung", "Collection")).tap()
  }

  private func openRecipe() {
    middle.tap()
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

  /// The first start, with nothing in it yet.
  @discardableResult private func emptyPage() -> XCUIElement {
    let first = find(say("Mit drei Beispielen beginnen", "Begin with three examples"))
    // The mark of the start still lies over the page for a moment, and takes the tap.
    settle(1.5)
    return first
  }
  /// The page that says what this is, and the three examples.
  private func begin() {
    let first = emptyPage()
    first.tap()
    settle()
    if first.exists && first.isHittable { first.tap() }
    _ = dial
    settle()
  }

  private var stands: String { "\(dial.value ?? "")" }

  /// One swipe is one recipe: also at both ends, over and over.
  func testWipe() {
    settle(1.5)
    begin()
    let names = [say("Stadt am Tag", "City by Day"), say("Weiches Portrait", "Soft Portrait"), say("Klares Schwarz", "Clear Black")]
    func rests(on at: Int, _ how: String, line: UInt = #line) {
      settle(0.6)
      XCTAssertTrue(stands.contains(names[at]), "\(how): \(stands)", line: line)
    }
    for round in 1...3 {
      for (at, on) in [(1, true), (2, true), (2, true), (1, false), (0, false), (0, false)] {
        wipe(on: on)
        rests(on: at, "round \(round)")
      }
    }
    // Pulled slowly over the whole photo it is one as well, and less than a quarter of it is none.
    let width = Double(app.frame.width)
    let right = app.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.35))
    drag(right, -0.85 * width, 0, .slow, hold: 0.3)
    rests(on: 1, "pulled")
    drag(right, -0.18 * width, 0, .slow, hold: 0.4)
    rests(on: 1, "nudged")
    // Up and down nothing happens.
    drag(middle, 0, -200, .fast)
    rests(on: 1, "upwards")
    // A tap on a small photo leads there, past the one in between as well.
    tile(0).tap()
    rests(on: 0, "first tile")
    shot("wisch-ueber-zwei", after: 0.2) { tile(2).tap() }
    rests(on: 2, "last tile")
    // Two quick swipes are two.
    wipe(on: false, XCUIGestureVelocity(rawValue: 4000))
    wipe(on: false, XCUIGestureVelocity(rawValue: 4000))
    rests(on: 0, "twice")
    // The small photo in the corner changes the light, and nothing else.
    let before = sky
    corner.tap()
    settle(1.2)
    shot("anderes-licht")
    XCTAssertNotEqual(sky, before)
    rests(on: 0, "another light")
    tile(2).tap()
    rests(on: 2, "tapped")
    openRecipe()
    XCTAssertEqual("\(nameField.value ?? "")", names[2])
  }

  /// run.sh opens a file with forty recipes from outside.
  private func beginWithMany() {
    let accept = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", say("Alle ", "Add all "))).firstMatch
    XCTAssertTrue(accept.waitForExistence(timeout: 60), "fehlt: Übernehmen")
    settle()
    accept.tap()
    _ = dial
    settle(2)
  }

  /// Thirty hard flicks are thirty recipes.
  func testFlicks() {
    beginWithMany()
    func number() -> Int { Int(stands.prefix { $0 != "," }.filter(\.isNumber)) ?? -1 }
    // The list stands on the recipe of the photo, and the photo on the one that was opened there.
    XCTAssertEqual(turnView(), say("Liste", "List"))
    settle(1.5)
    shot("liste-viele")
    for _ in 0..<8 where !row("Sample 01").isHittable { app.swipeDown(velocity: .fast) }
    settle()
    row("Sample 01").tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertTrue(row("Sample 01").isHittable && row("Sample 01").isSelected)
    XCTAssertEqual(turnView(), say("Foto", "Photo"))
    settle(0.6)
    XCTAssertEqual(number(), 1)
    var seen = [number()]
    // Between 2000 and 7000 points a second, over a third to three quarters of the screen.
    for flick in 0..<30 {
      let speed = XCUIGestureVelocity(rawValue: CGFloat([2000, 3500, 5000, 7000][flick % 4]))
      let far = Double(app.frame.width) * [0.35, 0.5, 0.75][flick % 3]
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.45))
      // A thumb goes a little up or down.
      drag(from, -far, far * [0, 0.25, -0.25, 0, 0.35][flick % 5], speed)
      settle(0.5)
      seen.append(number())
    }
    print("WISCHE \(seen)")
    XCTAssertEqual(seen, Array(1...31))
    var back = [number()]
    for _ in 0..<10 {
      drag(app.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.4)), 260, 0, XCUIGestureVelocity(rawValue: 5000))
      settle(0.5)
      back.append(number())
    }
    print("ZURUECK \(back)")
    XCTAssertEqual(back, Array((21...31).reversed()))
    let before = number()
    shot("foto-viele")
    turnView()
    settle()
    shot("liste-weiter-unten")
    XCTAssertTrue(row("Sample \(before)").isHittable && row("Sample \(before)").isSelected)
    // Scrolled on and with another recipe opened, the way back leads to the very same place.
    app.swipeUp(velocity: .slow)
    settle(1.5)
    let last = row("Sample 40")
    let there = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sample '")).allElementsBoundByIndex
      .filter(\.isHittable)
    let some = there[there.count / 2].label.components(separatedBy: ",")[0]
    let place = row(some).frame.minY
    row(some).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertEqual(row(some).frame.minY, place, accuracy: 1)
    XCTAssertTrue(row(some).isSelected)
    // The last one stands free above the bar.
    for _ in 0..<8 where !last.isHittable { app.swipeUp(velocity: .fast) }
    app.swipeUp(velocity: .fast)
    settle(1.5)
    shot("liste-ende")
    XCTAssertLessThan(last.frame.maxY, app.frame.maxY - (app.frame.height < 700 ? 49 : 83))
  }

  /// One button for both views. It says where it leads.
  private var viewSwitch: XCUIElement {
    app.buttons.matching(
      NSPredicate(format: "label IN %@", [say("Als Liste", "As a list"), say("Als Foto", "As a photo")])
    ).firstMatch
  }
  /// What is seen now.
  private var seenAs: String {
    viewSwitch.label == say("Als Foto", "As a photo") ? say("Liste", "List") : say("Foto", "Photo")
  }

  @discardableResult private func turnView() -> String {
    viewSwitch.tap()
    settle(0.6)
    return seenAs
  }

  /// The photo and the list are two views of the same recipes.
  func testViews() {
    XCTAssertFalse(viewSwitch.exists, "ohne Rezept gibt es nichts umzuschalten")
    begin()
    let (day, portrait, black) = (
      say("Stadt am Tag", "City by Day"), say("Weiches Portrait", "Soft Portrait"),
      say("Klares Schwarz", "Clear Black")
    )
    let edit = app.buttons[say("Bearbeiten", "Edit")].firstMatch
    let new = plus
    XCTAssertEqual(seenAs, say("Foto", "Photo"))
    XCTAssertGreaterThanOrEqual(viewSwitch.frame.height, 44)
    let (switchPlace, newPlace) = (viewSwitch.frame, new.frame)
    // The same spot leads there and back, over and over.
    let spot = place(viewSwitch, 0.5, 0.5)
    for round in 0..<4 {
      spot.tap()
      settle(0.6)
      let listed = round % 2 == 0
      XCTAssertEqual(seenAs, listed ? say("Liste", "List") : say("Foto", "Photo"))
      XCTAssertEqual(edit.exists, !listed)
      XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(black), ")).firstMatch.exists, listed)
      XCTAssertEqual(viewSwitch.frame, switchPlace)
      XCTAssertEqual(new.frame, newPlace)
    }
    settle(1)
    shot("ansicht-foto")
    shot("ansicht-dazwischen", after: 0.32) { spot.tap() }
    settle(1.2)
    shot("ansicht-liste")
    XCTAssertTrue(row(day).isSelected)
    XCTAssertFalse(row(black).isSelected)

    // A tap opens a recipe, back leads to the list, and the photo stands on the same one.
    row(black).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    XCTAssertEqual("\(nameField.value ?? "")", black)
    find(say("Zurück", "Back")).tap()
    settle(1)
    XCTAssertEqual(seenAs, say("Liste", "List"))
    XCTAssertTrue(row(black).isSelected)
    shot("liste-danach")
    spot.tap()
    settle()
    XCTAssertTrue(stands.contains(black), stands)
    // And the other way round.
    wipe(on: false)
    settle()
    XCTAssertTrue(stands.contains(portrait), stands)
    spot.tap()
    settle()
    XCTAssertTrue(row(portrait).isSelected)

    // The next start knows the view, and the recipe.
    app.terminate()
    app.launch()
    XCTAssertTrue(viewSwitch.waitForExistence(timeout: 15))
    settle(2)
    XCTAssertEqual(seenAs, say("Liste", "List"))
    XCTAssertTrue(row(portrait).isSelected)
    shot("liste-nach-dem-start")
    spot.tap()
    settle()
    XCTAssertTrue(stands.contains(portrait), stands)
    shot("foto-nach-dem-start")
  }

  func testRecipes() {
    settle(1.5)
    shot("anfang")
    begin()
    shot("foto")
    XCTAssertTrue("\(dial.value ?? "")".contains(say("Stadt am Tag", "City by Day")), "\(dial.value ?? "")")
    // Held on the way, both looks are there with the edge between them.
    shot("foto-dazwischen", after: 1.2) { drag(middle, -130, 0, .slow, hold: 1.4) }
    settle()
    for _ in 0..<2 where !stands.contains(say("Stadt am Tag", "City by Day")) {
      wipe(on: false)
      settle()
    }
    wipe()
    settle()
    shot("foto-weiter")
    XCTAssertFalse(stands.contains(say("Stadt am Tag", "City by Day")))
    for _ in 0..<2 {
      wipe(on: false)
      settle()
    }
    XCTAssertTrue(stands.contains(say("Stadt am Tag", "City by Day")), stands)

    // In the corner the light changes, and the recipe stays.
    let recipe = stands
    shot("motiv-dazwischen", after: 0.3) { corner.tap() }
    settle(1)
    shot("motiv")
    XCTAssertEqual(stands, recipe)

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
    let dots = find(say("Zurück", "Back")).frame.midY
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: scenePhoto.frame.midX + 40, dy: dots)).tap()
    settle(1.2)
    XCTAssertNotEqual(scene, chosen)
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: scenePhoto.frame.midX - 40, dy: dots)).tap()
    settle(1.2)
    XCTAssertEqual(scene, chosen)
    settle(2)
    shot("rezept-hinweis-halten")
    shot("rezept-gehalten", after: 1.6) { scenePhoto.press(forDuration: 2.2) }
    XCTAssertEqual(scene, chosen)

    // Whoever changes something and leaves is told so, with the way back.
    let highlights = say("Lichter", "Highlights")
    let made = value(highlights)
    openSetting(highlights)
    find(say("\(highlights): mehr", "\(highlights): more")).tap()
    closeSetting()
    XCTAssertNotEqual(value(highlights), made)
    find(say("Zurück", "Back")).tap()
    settle()
    shot("rezept-verlassen")
    find(say("Rückgängig", "Undo")).tap()
    settle()
    openRecipe()
    XCTAssertEqual(value(highlights), made)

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

  /// All settings are cells that say "name, value".
  private func value(_ setting: String, line: UInt = #line) -> String {
    String(row(setting, line: line).label.dropFirst(setting.count + 2))
  }
  private func openSetting(_ name: String, line: UInt = #line) {
    let cell = row(name, line: line)
    if !cell.isHittable { scrollTo(cell) }
    cell.tap()
    XCTAssertTrue(app.buttons[say("Fertig", "Done")].firstMatch.waitForExistence(timeout: 5), "geht nicht auf: \(name)", line: line)
    settle(0.7)
  }
  private func closeSetting(line: UInt = #line) {
    tapWord(say("Fertig", "Done"), line: line)
    settle(0.7)
  }
  private func less(_ name: String) -> XCUIElement { find(say("\(name): weniger", "\(name): less")) }
  private func more(_ name: String) -> XCUIElement { find(say("\(name): mehr", "\(name): more")) }
  /// The large number of the open setting.
  private func number(_ name: String) -> String {
    let element = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@ AND value != nil AND value != ''", name)).firstMatch
    return "\(element.value ?? "")"
  }
  /// A place on the scale: 0 is the first stop, 1 the last one.
  private func onScale(_ name: String, _ share: Double) -> XCUICoordinate {
    let (from, to) = (less(name).frame, more(name).frame)
    let long = to.maxX - from.minX - 28
    return app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: from.minX + 14 + long * share, dy: from.maxY + (app.frame.height < 700 ? 8 : 18) + 19))
  }

  /// All settings at once, one at a time.
  func testRecipe() {
    begin()
    openRecipe()
    settle(1.5)
    shot("alle-werte")
    let shadows = say("Schatten", "Shadows")

    // A number: one step per tap, holding repeats, and the scale knows every stop.
    openSetting(shadows)
    shot("zahl")
    let start = number(shadows)
    more(shadows).tap()
    settle(0.4)
    XCTAssertNotEqual(number(shadows), start)
    less(shadows).tap()
    settle(0.4)
    XCTAssertEqual(number(shadows), start)
    onScale(shadows, 0).tap()
    settle(0.4)
    XCTAssertEqual(number(shadows), "−2")
    XCTAssertFalse(less(shadows).isEnabled)
    onScale(shadows, 7.0 / 12).tap()
    settle(0.4)
    XCTAssertEqual(number(shadows), say("+1,5", "+1.5"))
    shot("zahl-unter-dem-finger", after: 1.2) {
      onScale(shadows, 7.0 / 12).press(
        forDuration: 0.1, thenDragTo: onScale(shadows, 10.0 / 12), withVelocity: .slow, thenHoldForDuration: 1.6)
    }
    settle(0.5)
    XCTAssertEqual(number(shadows), "+3")
    // Hard and far beyond the end: the last stop, and nothing runs on.
    let sky = scene
    drag(onScale(shadows, 0.5), 400, 0, .fast)
    settle(0.3)
    XCTAssertEqual(number(shadows), "+4")
    XCTAssertFalse(more(shadows).isEnabled)
    shot("zahl-am-ende")
    // The photo behind it does not mind the scale.
    settle(0.5)
    XCTAssertEqual(scene, sky)
    onScale(shadows, 4.0 / 12).tap()
    settle(0.4)
    XCTAssertEqual(number(shadows), "0")
    more(shadows).press(forDuration: 1.3)
    settle(0.4)
    let held = number(shadows)
    XCTAssertTrue(["+1,5", "+2", "+2,5", "+1.5", "+2.5"].contains(held), held)
    settle(0.8)
    XCTAssertEqual(number(shadows), held)
    closeSetting()
    XCTAssertEqual(value(shadows), held)

    // From a setting the arrow, the edge and a tap on the photo lead to all settings, and never further.
    openSetting(say("Klarheit", "Clarity"))
    find(say("Zurück", "Back")).tap()
    settle(0.8)
    XCTAssertTrue(row(shadows).isHittable)
    openSetting(say("Klarheit", "Clarity"))
    let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.7)).withOffset(CGVector(dx: 6, dy: 0))
    shot("zurueck-am-rand", after: 1.3) { drag(edge, 110, 0, .slow, hold: 1.4) }
    settle(0.8)
    XCTAssertTrue(row(shadows).isHittable)
    openSetting(say("Klarheit", "Clarity"))
    // Under the dots, also where Reduce Motion keeps the photo low.
    place(scenePhoto, 0.7, 0.5).tap()
    settle(0.8)
    _ = row(shadows)
    XCTAssertTrue(row(shadows).isHittable)

    // Words: a tap chooses, and the page stays.
    let film = say("Filmsimulation", "Film simulation")
    openSetting(film)
    shot("film")
    find("Velvia").tap()
    settle(0.8)
    shot("film-gewaehlt")
    XCTAssertTrue(find("Velvia").isSelected)
    closeSetting()
    XCTAssertEqual(value(film), "Velvia")
    let grain = say("Körnung", "Grain effect")
    openSetting(grain)
    settle(0.3)
    shot("koernung")
    closeSetting()

    // The white balance with its temperature on the same page.
    let light = say("Weißabgleich", "White balance")
    openSetting(light)
    shot("weissabgleich")
    find("Kelvin").tap()
    settle(1)
    shot("weissabgleich-kelvin")
    let degrees = say("Farbtemperatur", "Color temperature")
    // With large letters its scale lies further down.
    let done = app.buttons[say("Fertig", "Done")].firstMatch
    if more(degrees).frame.maxY + 80 > done.frame.minY {
      drag(middle, 0, -260, .slow)
      settle()
      shot("weissabgleich-kelvin-unten")
    }
    let kelvin = number(degrees)
    more(degrees).tap()
    settle(0.4)
    XCTAssertNotEqual(number(degrees), kelvin)
    onScale(degrees, 0).tap()
    settle(0.4)
    XCTAssertEqual(number(degrees), say("2.500 K", "2,500 K"))
    onScale(degrees, 1).tap()
    settle(0.4)
    XCTAssertEqual(number(degrees), say("10.000 K", "10,000 K"))
    closeSetting()
    XCTAssertEqual(value(light), say("10.000 K", "10,000 K"))
    shot("alle-werte-kelvin")

    // Two values at once.
    let shift = say("WB-Verschiebung", "WB shift")
    openSetting(shift)
    let red = find(say("Rot: mehr", "Red: more"))
    let centre = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.midX, dy: red.frame.midY))
    centre.tap()
    settle(0.4)
    red.tap()
    settle(0.4)
    red.tap()
    settle(0.4)
    find(say("Gelb: mehr", "Yellow: more")).tap()
    settle(0.6)
    shot("verschiebung")
    shot("verschiebung-gezogen", after: 1.4) { drag(centre, 60, -44, .slow, hold: 1.6) }
    settle(0.6)
    centre.tap()
    settle(0.4)
    closeSetting()
    XCTAssertEqual(value(shift), "0")

    // One step back, and then all of them.
    find(say("Rückgängig", "Undo")).tap()
    settle()
    XCTAssertNotEqual(value(shift), "0")
    find(say("Mehr", "More")).tap()
    settle()
    find(say("Zurück zum Stand beim Öffnen", "Undo all changes")).tap()
    settle()
    XCTAssertNotEqual(value(film), "Velvia")
    find(say("Mehr", "More")).tap()
    settle()
    XCTAssertFalse(find(say("Zurück zum Stand beim Öffnen", "Undo all changes")).isEnabled)
    find(say("Notizen und Belichtung", "Notes and exposure")).tap()
    settle()
    shot("notizen")
    find(say("Zurück", "Back")).tap()
    settle()

    // The name is written where it stands.
    place(nameField, 0.97, 0.5).tap()
    dismissExplanation()
    settle()
    nameField.typeText(" 2")
    settle(1.2)
    shot("name")
    nameField.typeText("\n")
    settle()
    XCTAssertTrue("\(nameField.value ?? "")".hasSuffix(" 2"), "\(nameField.value ?? "")")
    find(say("Rückgängig", "Undo")).tap()
    settle()
    XCTAssertFalse("\(nameField.value ?? "")".hasSuffix(" 2"), "\(nameField.value ?? "")")
    // Now the edge leads out.
    shot("rand-hinaus", after: 1) { drag(edge, 260, 0, .default) }
    settle(1)
    shot("draussen")
    XCTAssertTrue(viewSwitch.isHittable)
  }

  func testEdge() {
    begin()
    // Once hard as well: then the finger has left before anyone hears much of it.
    var hard = false
    for x in [1.0, 5, 9, 13, 18, 23] {
      for y in [0.25, 0.7] {
        openRecipe()
        let before = scene
        drag(app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: y)).withOffset(CGVector(dx: x, dy: 0)), 240, 0,
          hard ? XCUIGestureVelocity(rawValue: 5000) : .default)
        settle(1)
        let out = viewSwitch.exists && viewSwitch.isHittable
        print("RAND x \(x) y \(y) \(hard ? "schnell" : "ruhig"): hinaus \(out)")
        XCTAssertTrue(out, "x \(x) y \(y) hard \(hard)")
        if !out {
          XCTAssertEqual(scene, before)
          find(say("Zurück", "Back")).tap()
          settle()
        }
        hard.toggle()
      }
      hard.toggle()
    }
  }

  /// One swipe to the side is one photo, however hard and slanted it was.
  func testSideways() {
    begin()
    openRecipe()
    var seen = [scene]
    for flick in 0..<14 {
      let speed = XCUIGestureVelocity(rawValue: CGFloat([1500, 3000, 5000, 7000][flick % 4]))
      let far = Double(app.frame.width) * [0.3, 0.5][flick % 2]
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.14))
      drag(from, -far, far * [0, 0.25, 0.4][flick % 3], speed)
      settle(1)
      seen.append(scene)
    }
    print("MOTIVE \(seen)")
    XCTAssertEqual(Set(seen).count, 7)
    XCTAssertEqual(Array(seen[0..<7]), Array(seen[7..<14]))
    XCTAssertEqual(seen[0], seen[14])
  }

  /// Every setting of a recipe changes with two taps: one on it, one on what it shall be.
  func testTwoTaps() {
    begin()
    openRecipe()
    let numbers = [
      say("Lichter", "Highlights"), say("Schatten", "Shadows"), say("Farbe", "Color"), say("Schärfe", "Sharpness"),
      say("Rauschunterdrückung", "Noise reduction"), say("Klarheit", "Clarity"),
    ]
    let choices = [
      (say("Dynamikbereich", "Dynamic range"), "DR400"),
      (say("Körnung", "Grain effect"), say("Stark, groß", "Strong, large")),
      (say("Color Chrome", "Color Chrome effect"), say("Aus", "Off")),
      (say("Color Chrome FX Blau", "Color Chrome FX Blue"), say("Stark", "Strong")),
      (say("Weißabgleich", "White balance"), say("Schatten", "Shade")),
      (say("Filmsimulation", "Film simulation"), "Acros"),
    ]
    func change(_ name: String, _ second: () -> XCUIElement) {
      let cell = row(name)
      XCTAssertTrue(cell.isHittable, "nicht in Sicht: \(name)")
      let before = value(name)
      cell.tap()
      settle(0.7)
      let target = second()
      XCTAssertTrue(target.isHittable, "nicht in Sicht: \(target.label)")
      target.tap()
      settle(0.5)
      closeSetting()
      XCTAssertNotEqual(value(name), before, name)
      print("ZWEI \(name): \(before) > \(value(name))")
    }
    for name in numbers {
      change(name) {
        let up = more(name)
        return up.isEnabled ? up : less(name)
      }
    }
    change(say("WB-Verschiebung", "WB shift")) { find(say("Blau: mehr", "Blue: more")) }
    for (name, word) in choices {
      change(name) { find(word) }
    }
    change(say("Tönung", "Monochromatic color")) { find(say("Warm: mehr", "Warm: more")) }
    shot("alle-geaendert")
  }

  /// A new recipe from the first page on, and an edit from the photo. Leaving a new one untouched leaves nothing behind.
  func testNew() {
    emptyPage()
    shot("leer")
    plus.tap()
    settle()
    shot("hinzufuegen")
    row(say("Neues Rezept", "New recipe")).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    shot("neu")
    find(say("Zurück", "Back")).tap()
    _ = find(say("Mit drei Beispielen beginnen", "Begin with three examples"))
    settle()
    addNew()
    // It opens with its name ready to be written.
    dismissExplanation()
    nameField.typeText("Harbour Light\n")
    settle()
    shot("neu-benannt")
    openSetting(say("Filmsimulation", "Film simulation"))
    find("Eterna").tap()
    settle(0.6)
    closeSetting()
    find(say("Zurück", "Back")).tap()
    settle(1.2)
    XCTAssertTrue("\(dial.value ?? "")".contains("Harbour Light"), "\(dial.value ?? "")")
    shot("neu-auf-dem-foto")
    turnView()
    settle()
    shot("liste-eins")
    turnView()
    edit()
    shot("vom-foto-bearbeiten")
    find(say("Zurück", "Back")).tap()
    settle()
    // One recipe alone has nowhere to go, and two are two.
    wipe()
    settle()
    XCTAssertTrue(stands.contains("Harbour Light"), stands)
    addNew()
    nameField.typeText("Morning Walk\n")
    settle()
    find(say("Zurück", "Back")).tap()
    settle(1.2)
    XCTAssertTrue(stands.contains("Morning Walk"), stands)
    shot("foto-zwei")
    // Made in the list, a new recipe is there and marked as well.
    turnView()
    settle()
    XCTAssertTrue(row("Morning Walk").isSelected)
    shot("liste-zwei")
    turnView()
    wipe()
    settle()
    XCTAssertTrue(stands.contains("Harbour Light"), stands)
  }

  /// A fresh simulator explains its keyboard first.
  /// The recipes of FUREZ: what is new is marked until it was seen, and one tap takes a recipe along.
  func testCollection() {
    let (word, news) = (say("Sammlung", "Collection"), say("Neues dabei", "something new"))
    let (snow, coast) = (say("Erster Schnee", "First Snow"), say("Klare Küste", "Clear Coast"))
    let (fresh, taken) = (say("Neu", "New"), say("In deinen Rezepten", "In your recipes"))
    settle(2.5)
    let (add, title) = (plus, say("Rezept hinzufügen", "Add a recipe"))
    XCTAssertEqual(add.label, "\(title), \(news)")
    XCTAssertGreaterThanOrEqual(add.frame.height, 44)
    begin()
    shot("sammlung-mit-punkt")
    // Below the photo the collection itself says it, and nothing else does.
    let way = row(word)
    XCTAssertEqual(way.label, "\(word), \(news)")
    XCTAssertGreaterThanOrEqual(way.frame.height, 44)
    XCTAssertEqual(plus.label, title)

    // It is also one of the ways to another recipe.
    plus.tap()
    settle()
    shot("hinzufuegen-mit-punkt")
    row(word).tap()
    _ = find(say("Für jedes Licht", "For Every Light"))
    settle(1.2)
    shot("sammlung")
    XCTAssertTrue(row(snow).label.hasSuffix(", \(fresh)"), row(snow).label)
    XCTAssertFalse(row(coast).label.contains(fresh), row(coast).label)
    XCTAssertGreaterThanOrEqual(row(coast).frame.height, 44)

    // Large: another light with a swipe or a tap on the dots, one button to take it along.
    row(coast).tap()
    let take = find(say("Übernehmen", "Add to my recipes"))
    settle(1.2)
    shot("sammlung-gross")
    let light = scene
    XCTAssertTrue(light.contains(say("Landschaft", "Landscape")), light)
    turnScene(left: true)
    settle()
    XCTAssertNotEqual(scene, light)
    XCTAssertTrue(take.isHittable)
    take.tap()
    _ = find(say("Öffnen", "Open"))
    _ = find(taken)
    settle()
    shot("sammlung-genommen")
    XCTAssertFalse(take.exists)

    // In the list it has its tick, and what was new stays marked as long as the list is open.
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertTrue(row(coast).label.hasSuffix(", \(taken)"), row(coast).label)
    XCTAssertTrue(row(snow).label.hasSuffix(", \(fresh)"), row(snow).label)
    shot("sammlung-mit-haken")
    let second = find(say("Handschriften", "Signatures"))
    scrollTo(second)
    app.swipeUp(velocity: .slow)
    settle()
    shot("sammlung-handschriften")

    // Back at the own recipes: one more, the others as they were, and the dot has gone.
    find(say("Zurück", "Back")).tap()
    settle(1.2)
    XCTAssertEqual(way.label, word)
    XCTAssertTrue(stands.contains(coast), stands)
    shot("sammlung-ohne-punkt")
    turnView()
    settle()
    XCTAssertEqual(plus.label, title)
    XCTAssertTrue(row(say("Stadt am Tag", "City by Day")).exists)
    XCTAssertTrue(row(coast).isSelected)
    // Whoever has gone through their own list finds more at its end.
    XCTAssertTrue(way.exists)
    shot("liste-mit-sammlung")
    turnView()
    settle()

    // The collection knows what was taken, and leads to it.
    openCollection()
    row(coast).tap()
    find(say("Öffnen", "Open")).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    XCTAssertEqual("\(nameField.value ?? "")", coast)
    shot("genommen-als-eigenes")
  }

  /// The light of the sky on the photo: red, green and blue.
  private var sky: [Int] {
    guard let picture = XCUIScreen.main.screenshot().image.cgImage else { return [] }
    let (width, height) = (CGFloat(picture.width), CGFloat(picture.height))
    let part = CGRect(x: width * 0.05, y: height * 0.22, width: width * 0.6, height: height * 0.08)
    var pixel = [UInt8](repeating: 0, count: 4)
    guard let sky = picture.cropping(to: part),
      let context = CGContext(
        data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return [] }
    context.interpolationQuality = .high
    context.draw(sky, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    return pixel.prefix(3).map(Int.init)
  }

  /// The photo shows the recipe that was just taken, however quickly one comes back to it. It is
  /// painted while two other pages lie over it.
  func testTaken() {
    settle(2.5)
    begin()
    let names = [
      say("Goldene Stunde", "Golden Hour"), say("Klare Küste", "Clear Coast"), say("Stilles Kino", "Quiet Cinema"),
      say("Abendspaziergang", "Evening Walk"),
    ]
    for name in names {
      openCollection()
      row(name).tap()
      find(say("Übernehmen", "Add to my recipes")).tap()
      find(say("Zurück", "Back")).tap()
      settle(0.5)
      find(say("Zurück", "Back")).tap()
      settle()
      XCTAssertTrue(stands.contains(name), stands)
      let landed = sky
      shot("genommen-\(name)")
      // Turned away and back it is surely right.
      wipe()
      settle()
      wipe(on: false)
      settle(1.2)
      print("SKY \(name): \(landed), turned away and back \(sky)")
      for (one, other) in zip(landed, sky) { XCTAssertEqual(one, other, accuracy: 2, name) }
    }
  }

  private func dismissExplanation() {
    let explained = app.buttons["Continue"]
    if explained.waitForExistence(timeout: 2) { explained.tap() }
  }

  func testAdd() {
    // From the empty page, without the examples.
    emptyPage()
    plus.tap()
    settle()
    shot("rezept-hinzufuegen")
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
    let choose = find(say("Eigenes Foto wählen", "Choose your own photo"))
    choose.tap()
    let photo = app.images.matching(NSPredicate(format: "identifier BEGINSWITH 'PXG'")).firstMatch
    if !photo.waitForExistence(timeout: 20) {
      print(app.debugDescription)
      XCTFail("fehlt: Fotos")
    }
    settle()
    photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(choose.waitForNonExistence(timeout: 30))
    settle(1.2)
    shot("eigenes-foto")
    find(say("Mehr", "More")).tap()
    _ = find(say("Anderes Foto wählen", "Choose another photo"))
  }

  /// The app starts with the real camera. Nothing touches Bluetooth, and so nothing asks for it, before someone looks for
  /// a camera.
  func testNoBluetooth() {
    // The mark of the start takes a tap that comes too early.
    settle(1.5)
    find(say("Einstellungen", "Settings")).tap()
    let simulated = app.switches[say("Simulierte Kamera", "Simulated camera")].firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 8))
    XCTAssertEqual("\(simulated.value ?? "")", "0")
    find(say("Kamera", "Camera")).tap()
    let search = find(say("Schon gekoppelt", "Already paired"))
    settle(2)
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
    cameraPlace.tap()
    settle()
    shot("kamera-start")
    simulate()
    find(say("Rezepte", "Recipes")).tap()
    settle()
    openRecipe()
    find(say("Auf die Kamera", "Send to camera")).tap()

    find(say("Kamera verbinden", "Connect camera")).tap()
    settle()
    shot("kamera-taste")
    // The search begins with the page that says what to choose on the camera.
    find(say("Weiter", "Next")).tap()
    _ = find(say("Wähle KOPPLUNG", "Choose PAIRING"))
    shot("kamera-kopplung")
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
    _ = find(say("Schalte sie wieder ein", "Switch it on again"))
    shot("kamera-an")
    // It connects and compares by itself.
    let slot = row("FS1", 40)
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
    let simulated = app.switches[say("Simulierte Kamera", "Simulated camera")].firstMatch
    XCTAssertTrue(simulated.waitForExistence(timeout: 5), "ohne simulierte Kamera gebaut")
    scrollTo(simulated)
    if "\(simulated.value ?? "")" == "0" { simulated.tap() }
  }

  private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  /// Whatever iOS asks until `done`. The simulator may remember an answer of an earlier run.
  private func allow(_ name: String, until done: () -> Bool) {
    var questions = 0
    // A switch goes over under the finger, before iOS has asked anything.
    _ = system.alerts.firstMatch.waitForExistence(timeout: 6)
    for _ in 0..<60 where !done() {
      let question = system.alerts.firstMatch
      guard question.exists else { settle(0.2); continue }
      settle()
      questions += 1
      shot("\(name)-\(questions)")
      question.buttons.allElementsBoundByIndex.last?.tap()
      settle()
    }
  }

  private func picture(_ number: Int) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "DSCF\(number)")).firstMatch
  }

  /// The tab says as well when there is something new for the camera.
  private var cameraPlace: XCUIElement { row(say("Kamera", "Camera")) }

  /// From the page of the camera to the trial.
  private func pair() {
    cameraPlace.tap()
    find(say("Kamera verbinden", "Connect camera")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    _ = find(say("Probe starten", "Start trial"), 30)
  }

  /// A camera that was paired and tried on an earlier day, and how it is found now: camera/rehearsal.ts.
  private func begin(withCamera state: String, _ more: String...) {
    app.terminate()
    app.launchArguments += ["-camera", state] + more
    app.launch()
    begin()
  }

  private func says(_ text: String, _ timeout: TimeInterval = 8, line: UInt = #line) {
    let element = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", text)).firstMatch
    if element.waitForExistence(timeout: timeout) { return }
    print(app.debugDescription)
    shot("fehlt")
    XCTFail("fehlt: \(text)", line: line)
  }

  /// Nothing has to be tapped for a camera that is there: it is connected, its places are read, its photos open.
  func testKnown() {
    begin(withCamera: "known")
    says(say("Kamera verbunden", "Camera connected"), 12)
    settle()
    shot("start-verbunden")
    viewSwitch.tap()
    settle()
    shot("start-verbunden-liste")
    viewSwitch.tap()
    settle()
    cameraPlace.tap()
    settle(0.4)
    shot("kamera-liest")
    let slot = row("FS1", 25)
    for _ in 0..<40 where !slot.isEnabled || slot.label.contains("…") { settle(0.3) }
    settle()
    shot("kamera-plaetze")

    let (photos, recipes) = (say("Fotos", "Photos"), say("Rezepte", "Recipes"))
    find(photos).tap()
    settle(0.5)
    shot("fotos-weg")
    settle(1)
    shot("fotos-wlan")
    settle(1)
    shot("fotos-netzwerk")
    says(say("Drücke MENU/OK an der Kamera", "Press MENU/OK on the camera"))
    settle(0.5)
    shot("fotos-ok")
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 20))
    settle(8)
    shot("fotos-da")
    // A look at the recipes, and everything is still as it was.
    find(recipes).tap()
    settle(3)
    find(photos).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 2), "fehlt: das Raster nach einem Blick zu den Rezepten")
    // The page of the camera needs it for itself, at once.
    cameraPlace.tap()
    for _ in 0..<40 where !row("FS1", 25).isEnabled { settle(0.3) }
    shot("kamera-nach-den-fotos")
    // What was read from the card is still there, and comes back without a word about the connection.
    find(photos).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 2), "fehlt: das Raster nach der Seite der Kamera")
    shot("fotos-nach-der-kamera")
    XCTAssertFalse(again.exists, "niemand wartet auf ein Foto")
    settle(8)
    cameraPlace.tap()
    for _ in 0..<40 where !row("FS1", 25).isEnabled { settle(0.3) }
    find(say("Trennen", "Disconnect")).tap()
    says(say("Die Kamera ist getrennt", "The camera is disconnected"))
    settle()
    shot("kamera-getrennt")
    find(recipes).tap()
    says(say("Kamera getrennt", "Camera disconnected"))
    cameraPlace.tap()
    find(say("Verbinden", "Connect")).tap()
    _ = row("FS1", 25)
  }

  /// A camera that is off: one sentence says what to do, and then it goes on by itself.
  func testOff() {
    begin(withCamera: "off")
    says(say("Kamera nicht verbunden", "Camera not connected"), 12)
    settle()
    shot("start-aus")
    cameraPlace.tap()
    let on = say("Schalte die Kamera ein", "Switch the camera on")
    says(on)
    settle()
    shot("kamera-aus")
    find(say("Fotos", "Photos")).tap()
    says(on)
    settle()
    shot("fotos-aus")
    find(say("Kamera einschalten", "Switch camera on")).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 25))
    find(say("Fertig", "Done")).tap()
    _ = find(say("Fotos ohne Kabel", "Photos without a cable"))
    settle()
    shot("fotos-beendet")
    // To close them was no reason to leave the camera: it stays connected.
    find(say("Rezepte", "Recipes")).tap()
    says(say("Kamera verbunden", "Camera connected"))
  }

  /// A menu is open on the camera: its page says what helps, and the way to everything else stays open.
  func testInMenu() {
    begin(withCamera: "inMenu")
    says(say("Kamera verbunden", "Camera connected"), 12)
    cameraPlace.tap()
    says(say("Tippe den Auslöser an", "Please tap the shutter button"), 15)
    settle()
    shot("kamera-im-menue")
    find(say("Rezepte", "Recipes")).tap()
    _ = dial
    settle(3)
    cameraPlace.tap()
    _ = row("FS1", 60)
  }

  /// What nobody but a person can do is said with one button, or none.
  func testHindered() {
    begin(withCamera: "noBluetooth")
    says(say("Bluetooth ist aus", "Bluetooth is off"), 12)
    settle()
    shot("start-bluetooth-aus")
    cameraPlace.tap()
    settle()
    shot("kamera-bluetooth-aus")
    find(say("Fotos", "Photos")).tap()
    settle(4)
    shot("fotos-bluetooth-aus")
    app.terminate()
    app.launchArguments += ["-camera", "forgotten"]
    app.launch()
    says(say("Kamera neu koppeln", "Pair camera again"), 12)
    settle(1.5)
    shot("start-vergessen")
    cameraPlace.tap()
    settle()
    shot("kamera-vergessen")
    find(say("Neu koppeln", "Pair again")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    _ = row("FS1", 40)
  }

  /// Every tap on a button at the foot counts, also the one right after a page has come.
  func testTaps() {
    begin()
    simulate()
    let pair = app.buttons[say("Kamera koppeln", "Pair camera")].firstMatch
    let first = app.staticTexts[say("1 von 2", "1 of 2")].firstMatch
    var lost = 0
    let rounds = 60
    for round in 1...rounds {
      find(say("Fotos", "Photos")).tap()
      XCTAssertTrue(pair.waitForExistence(timeout: 8))
      settle([0, 0.3, 0.8][round % 3])
      pair.tap()
      if !first.waitForExistence(timeout: 2.5) {
        lost += 1
        print("VERLOREN \(round) pause \(round % 3)")
      }
    }
    print("WISCHE verloren \(lost) von \(rounds)")
    XCTAssertEqual(lost, 0)
  }

  /// Something is in the way of the photos: it is said, and one tap tries again.
  func testPhotosRefused() {
    for reason in ["busy", "noJoin", "noLocal"] {
      if reason == "busy" {
        begin(withCamera: "known", "-photosSay", reason)
      } else {
        app.terminate()
        app.launchArguments += ["-photosSay", reason]
        app.launch()
        _ = dial
      }
      settle(2)
      find(say("Fotos", "Photos")).tap()
      let again = find(say("Noch einmal versuchen", "Try again"), 15)
      settle()
      shot("fotos-\(reason)")
      again.tap()
      XCTAssertTrue(picture(1074).waitForExistence(timeout: 25))
    }
  }

  /// A new interface for a camera that is off: wanted once, and it goes there as soon as the camera is on.
  func testUpdateOff() {
    begin(withCamera: "off", "-version", "new")
    let line = "\(say("FUREZ 1.2.1 ist da", "FUREZ 1.2.1 is out")). \(say("Neue Version für deine Kamera", "New version for your camera"))"
    find(line, 15).tap()
    find(say("Auf die Kamera spielen", "Put it on the camera")).tap()
    says(say("Schalte die Kamera ein", "Switch the camera on"), 15)
    settle()
    shot("neu-kamera-aus")
    find(say("Kamera einschalten", "Switch camera on")).tap()
    let share = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@", say("% sind in der Kamera", "% is in the camera"))).firstMatch
    XCTAssertTrue(share.waitForExistence(timeout: 25))
  }

  /// A new interface for the camera: marked, read about, brought there with one tap, confirmed on the camera, and after
  /// off and on it runs.
  func testUpdate() {
    begin()
    simulate()
    let news = say("FUREZ 1.2.1 ist da", "FUREZ 1.2.1 is out")
    let marked = "\(say("Kamera", "Camera")), \(news)"
    let place = find(marked)
    settle()
    shot("neu-punkt")
    // The first page says it as well, over the photo and over the list.
    let line = "\(news). \(say("Neue Version für deine Kamera", "New version for your camera"))"
    find(say("Rezepte", "Recipes")).tap()
    _ = find(line)
    settle()
    shot("neu-startseite")
    viewSwitch.tap()
    settle()
    shot("neu-startseite-liste")
    viewSwitch.tap()
    settle()
    place.tap()
    settle()
    _ = row(news)
    shot("neu-ohne-kamera")
    find(say("Rezepte", "Recipes")).tap()
    settle()
    find(line).tap()
    _ = find(say("Auf die Kamera spielen", "Put it on the camera"))
    settle()
    shot("neu-seite")
    find(say("Zurück", "Back")).tap()
    settle()
    // Read. As long as the app does not know which version the camera has, there is nothing left to say.
    XCTAssertFalse(app.descendants(matching: .any)[line].exists)
    XCTAssertFalse(app.descendants(matching: .any)[marked].exists)
    shot("neu-gelesen")
    pair()
    find(say("Probe starten", "Start trial")).tap()
    find(say("Kamera aus- und einschalten", "Switch camera off and on"), 25).tap()
    let slot = row("FS1", 40)
    for _ in 0..<40 where !slot.isEnabled || slot.label.contains("…") { settle(0.3) }
    let page = row(say("Kamera aktualisieren", "Update the camera"))
    scrollTo(page)
    settle()
    shot("kamera-zeile")
    page.tap()
    let ask = find(say("Kamera fragen", "Ask the camera"))
    settle()
    shot("update-fragen")
    ask.tap()
    settle()
    shot("update-fragt")
    let send = find(say("Auf die Kamera spielen", "Put it on the camera"), 30)
    settle()
    shot("update-angebot")
    send.tap()
    let share = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@", say("% sind in der Kamera", "% is in the camera"))).firstMatch
    XCTAssertTrue(share.waitForExistence(timeout: 10))
    for _ in 0..<60 where (Int(share.label.prefix { $0.isNumber }) ?? 0) < 35 { settle(0.3) }
    shot("update-senden")
    let installed = find(say("Auf der Kamera steht „Eingebaut“", "The camera says “Installed”"), 90)
    settle()
    shot("update-bestaetigen")
    find(say("MENU/OK an der Kamera drücken", "Press MENU/OK on the camera")).tap()
    installed.tap()
    _ = find(say("Die Kamera schreibt", "The camera is writing"), 20)
    settle()
    shot("update-schreibt")
    settle(4)
    find(say("Auf der Kamera steht „Eingebaut“", "The camera says “Installed”")).tap()
    _ = find(say("Version prüfen", "Check the version"), 20)
    settle()
    shot("update-eingebaut")
    find(say("Kamera aus- und einschalten", "Switch camera off and on")).tap()
    settle(0.8)
    shot("update-aus")
    settle(3)
    find(say("Version prüfen", "Check the version"), 15).tap()
    _ = find(say("Auf der Kamera läuft FUREZ 1.2.1", "The camera runs FUREZ 1.2.1"), 60)
    settle()
    shot("update-fertig")
    find(say("Zurück", "Back")).tap()
    settle()
    XCTAssertFalse(app.descendants(matching: .any)[marked].exists)
    shot("neu-ohne-punkt")
  }

  /// From the first start to the grid: whoever pairs the camera for its photos gets them, with nothing in between.
  /// Two new photos come by themselves while somebody looks at the recipes, and a third one while they are somewhere else.
  func testArrivals() {
    // A busy Mac needs a while from one tap to the next.
    begin(withCamera: "known", "-arrivals", "away", "-arrivalsSay", "slow")
    says(say("Kamera verbunden", "Camera connected"), 12)
    let (recipes, settings) = (say("Rezepte", "Recipes"), say("Einstellungen", "Settings"))
    find(settings).tap()
    let wanted = app.switches[say("Fotos kommen von selbst", "Photos come by themselves")].firstMatch
    XCTAssertTrue(wanted.waitForExistence(timeout: 8))
    XCTAssertEqual("\(wanted.value ?? "")", "0", "niemand hat es eingeschaltet")
    settle()
    shot("neue-fotos-aus")
    wanted.tap()
    allow("neue-fotos-erlauben") { "\(wanted.value ?? "")" == "1" && wanted.isEnabled }
    XCTAssertEqual("\(wanted.value ?? "")", "1")
    settle()
    shot("neue-fotos-an")

    cameraPlace.tap()
    let slot = row("FS1", 25)
    for _ in 0..<40 where !slot.isEnabled || slot.label.contains("…") { settle(0.3) }
    let shutter = find(say("Auslösen", "Press the shutter"))
    shutter.tap()
    shutter.tap()
    find(recipes).tap()
    says(say("Ein Foto kommt …", "A photo is coming …"))
    shot("ein-foto-kommt")
    says(say("Foto 2 von 2 …", "Photo 2 of 2 …"), 40)
    settle(0.4)
    shot("zweites-foto-kommt")
    let came = find(say("2 neue Fotos", "2 new photos"), 20)
    settle(0.4)
    shot("fotos-angekommen")
    XCTAssertLessThanOrEqual(came.frame.width, 190, "\(came.frame)")
    XCTAssertLessThanOrEqual(came.frame.height, 44, "\(came.frame)")
    came.tap()
    says(say("2 von 2, In Fotos gesichert", "2 of 2, Saved to Photos"))
    settle()
    shot("neues-foto-gross")
    app.swipeRight()
    says(say("1 von 2, In Fotos gesichert", "1 of 2, Saved to Photos"))
    find(say("Zurück", "Back")).tap()
    // It goes by itself.
    says(say("Kamera verbunden", "Camera connected"), 15)

    // Somewhere else a message says that one waits, and a tap on it is enough.
    XCUIDevice.shared.press(.home)
    let message = system.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@", say("Ein neues Foto wartet", "A new photo is waiting"))).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 12), "fehlt: die Mitteilung")
    settle(0.6)
    shot("mitteilung")
    message.tap()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 8))
    says(say("Neues Foto", "New photo"), 50)
    settle(0.4)
    shot("nach-der-mitteilung")

    // On another page it is said at the foot of the screen.
    cameraPlace.tap()
    shutter.tap()
    let look = find(say("Ansehen", "View"), 50)
    shot("auf-einer-anderen-seite")
    look.tap()
    says(say("4 von 4, In Fotos gesichert", "4 of 4, Saved to Photos"))
  }

  private func openPhotos() {
    begin()
    simulate()
    find(say("Fotos", "Photos")).tap()
    find(say("Kamera koppeln", "Pair camera")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 45))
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
    // The connection comes back by itself. Only whoever wants a picture before that reads about it.
    picture(1071).tap()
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
    find(say("Fertig", "Done")).tap()
    _ = find(say("Fotos ohne Kabel", "Photos without a cable"))
  }

  /// The network goes away after 14 seconds, while somebody looks at the pictures. They hear nothing of it.
  private func breakAway(_ kind: String) {
    app.terminate()
    app.launchArguments += ["-photosBreak", kind]
    app.launch()
    openPhotos()
    for _ in 0..<14 {
      XCTAssertFalse(again.exists, "niemand wartet auf ein Foto")
      XCTAssertTrue(picture(1074).exists)
      settle(1)
    }
    shot("fotos-nach-dem-abriss")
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

  /// The camera is off for a while: the pictures stay, one sentence says what helps to whoever wants one, and then it goes
  /// on by itself.
  func testPhotosGone() {
    breakAway("gone")
    settle(2)
    picture(1068).tap()
    let on = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", say("Schalte die Kamera ein", "Switch the camera on"))).firstMatch
    XCTAssertTrue(on.waitForExistence(timeout: 10))
    settle()
    shot("fotos-weg-geblieben")
    XCTAssertTrue(on.waitForNonExistence(timeout: 25))
    settle(5)
    shot("foto-nach-dem-einschalten")
    find(say("Zurück", "Back")).tap()
    settle()
    readOn()
  }

  /// From a phone that knows no camera to its pictures in Photos and in the share sheet.
  func testPhotos() {
    let photos = say("Fotos", "Photos")
    let (keep, share) = (say("In Fotos sichern", "Save to Photos"), say("Teilen", "Share"))
    begin()
    simulate()
    find(photos).tap()
    settle()
    shot("fotos-erst-koppeln")
    find(say("Kamera koppeln", "Pair camera")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    _ = find(say("Die Fotos kommen", "Your photos are coming"), 30)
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

    // The page of the camera has it for itself at once, and the photos open again for whoever comes back.
    cameraPlace.tap()
    _ = find(say("Probe starten", "Start trial"), 20)
    find(photos).tap()
    XCTAssertTrue(picture(1071).waitForExistence(timeout: 25))
    settle(2)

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
    find(say("Fertig", "Done")).tap()
    _ = find(say("Fotos ohne Kabel", "Photos without a cable"))
  }

  /// Says when something was done, for frames.mjs.
  private func timed(_ name: String, _ action: () -> Void) {
    settle(1.5)
    let from = Date()
    action()
    print("FRAMES \(name) \(Int(from.timeIntervalSince1970 * 1000)) \(Int(Date().timeIntervalSince1970 * 1000))")
  }

  private func drag(
    _ from: XCUICoordinate, _ dx: Double, _ dy: Double, _ speed: XCUIGestureVelocity, hold: TimeInterval = 0,
    wait: TimeInterval = 0.05
  ) {
    from.press(
      forDuration: wait, thenDragTo: from.withOffset(CGVector(dx: dx, dy: dy)), withVelocity: speed,
      thenHoldForDuration: hold)
  }

  /// A place on the screen that is not looked up again: looking for a control holds up the very thread that is measured.
  private func place(_ element: XCUIElement, _ dx: Double, _ dy: Double) -> XCUICoordinate {
    let frame = element.frame
    return app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: frame.minX + frame.width * dx, dy: frame.minY + frame.height * dy))
  }

  private var middle: XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.35)) }

  /// The movements that have to be smooth, one after the other. Not part of the walk: `ONLY=testFrames`.
  func testFrames() {
    begin()
    settle(3)
    timed("standing") { settle(3) }
    timed("wipe") {
      for _ in 0..<2 {
        drag(middle, -200, 0, .slow)
        drag(middle, 200, 0, .slow)
        wipe()
        wipe(on: false)
      }
    }
    timed("tiles") {
      for seat in [2, 0, 1, 0] {
        tile(seat).tap()
        settle()
      }
    }
    timed("scenes") {
      for _ in 0..<4 {
        corner.tap()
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
    let shadows = say("Schatten", "Shadows")
    let cell = place(row(shadows), 0.4, 0.5)
    openSetting(shadows)
    let done = place(app.buttons[say("Fertig", "Done")].firstMatch, 0.5, 0.5)
    let (onStart, onEnd, plus) = (onScale(shadows, 0.1), onScale(shadows, 0.9), place(more(shadows), 0.5, 0.5))
    done.tap()
    settle()
    timed("one-setting") {
      for _ in 0..<4 {
        cell.tap()
        settle(0.8)
        done.tap()
        settle(0.8)
      }
    }
    cell.tap()
    settle()
    timed("scale") {
      for _ in 0..<3 {
        onStart.press(forDuration: 0.1, thenDragTo: onEnd, withVelocity: .slow, thenHoldForDuration: 0)
        onEnd.press(forDuration: 0.1, thenDragTo: onStart, withVelocity: .fast, thenHoldForDuration: 0)
      }
    }
    timed("plus") {
      for _ in 0..<6 { plus.tap() }
    }
    done.tap()
    settle()
    openSetting(say("Filmsimulation", "Film simulation"))
    let words = ["Velvia", "Eterna", "Acros", "Provia"].map { place(find($0), 0.4, 0.5) }
    timed("words") {
      for word in words {
        word.tap()
        settle(0.4)
      }
    }
    done.tap()
    settle()
    openSetting(say("WB-Verschiebung", "WB shift"))
    let field = app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: app.frame.midX, dy: find(say("Rot: mehr", "Red: more")).frame.midY))
    timed("plane") {
      for _ in 0..<3 {
        drag(field, 90, -50, .slow)
        drag(field, -90, 50, .slow)
      }
    }
    done.tap()
    settle()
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

  /// Many recipes, on the photo and as a list: once while its pictures are being made, and once when they are there.
  func testFramesList() {
    beginWithMany()
    settle(3)
    let (low, high) = (
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.76)),
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.25))
    )
    timed("flicks") {
      for _ in 0..<8 { wipe(XCUIGestureVelocity(rawValue: 4000)) }
    }
    timed("pull") { drag(middle, -200, 0, .slow, hold: 0.2) }
    let turn = place(viewSwitch, 0.5, 0.5)
    timed("list-opens") {
      turn.tap()
      settle(1.5)
    }
    timed("views") {
      for _ in 0..<6 {
        turn.tap()
        settle(0.8)
      }
    }
    // The same touches where nothing moves: what XCTest itself costs.
    timed("touch-alone") {
      for _ in 0..<9 { drag(low, 180, 0, .fast) }
    }
    timed("list-first") {
      for _ in 0..<4 { drag(high, 0, 330, .fast) }
      for _ in 0..<5 { drag(low, 0, -330, .fast) }
    }
    timed("list-again") {
      for _ in 0..<4 { drag(high, 0, 330, .fast) }
      for _ in 0..<5 { drag(low, 0, -330, .fast) }
    }
    settle(1)
    XCUIDevice.shared.press(.home)
    settle(3)
  }

  /// The same in one go, for a film: run.sh records it.
  func testFilm() {
    begin()
    settle(1.5)
    wipe()
    settle(1.1)
    wipe()
    settle(1.1)
    drag(middle, 220, 0, .slow, hold: 0.2)
    settle(1.2)
    tile(2).tap()
    settle(1.2)
    corner.tap()
    settle(1.2)
    openRecipe()
    settle(0.4)
    turnScene(left: true, hold: 0.3)
    settle(1)
    openSetting(say("Schatten", "Shadows"))
    for _ in 0..<3 {
      more(say("Schatten", "Shadows")).tap()
      settle(0.3)
    }
    onScale(say("Schatten", "Shadows"), 0.75).press(
      forDuration: 0.1, thenDragTo: onScale(say("Schatten", "Shadows"), 0.2), withVelocity: .slow, thenHoldForDuration: 0.4)
    settle(0.9)
    closeSetting()
    settle(0.6)
    openSetting(say("Filmsimulation", "Film simulation"))
    find("Velvia").tap()
    settle(1)
    find("Acros").tap()
    settle(1)
    closeSetting()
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

  /// The pictures for the README, in one go.
  func testPictures() {
    begin()
    settle(3)
    shot("bild-rezepte")
    turnView()
    settle(1)
    shot("bild-liste")
    row(say("Weiches Portrait", "Soft Portrait")).tap()
    XCTAssertTrue(nameField.waitForExistence(timeout: 8))
    settle()
    for _ in 0..<2 {
      turnScene(left: false)
      settle(1)
    }
    // The word about holding the photo goes by itself.
    settle(6)
    shot("bild-bearbeiten")
    find(say("Zurück", "Back")).tap()
    settle()

    simulate()
    find(say("Fotos", "Photos")).tap()
    find(say("Kamera koppeln", "Pair camera")).tap()
    settle()
    find(say("Weiter", "Next")).tap()
    XCTAssertTrue(picture(1074).waitForExistence(timeout: 45))
    settle(12)
    shot("bild-fotos")
  }
}
