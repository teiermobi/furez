import ExpoModulesCore
import UIKit

public final class DialTouchModule: Module {
  /// One generator for the whole app, kept ready while a finger is on the dial: making a new one for every name costs
  /// the main thread time in the very frames that should be smooth.
  private lazy var generator = UISelectionFeedbackGenerator()
  /// For the one place on a scale that means something: where nothing is changed.
  private lazy var firm = UIImpactFeedbackGenerator(style: .medium)

  public func definition() -> ModuleDefinition {
    Name("DialTouch")

    Function("prepare") {
      DispatchQueue.main.async {
        self.generator.prepare()
        self.firm.prepare()
      }
    }

    Function("tick") {
      DispatchQueue.main.async {
        self.generator.selectionChanged()
        self.generator.prepare()
      }
    }

    Function("firmTick") {
      DispatchQueue.main.async {
        self.firm.impactOccurred(intensity: 0.75)
        self.firm.prepare()
      }
    }

    View(SoftEdges.self) {
      Prop("distances") { (view: SoftEdges, distances: [Double]) in
        view.distances = distances
      }
      Prop("strengths") { (view: SoftEdges, strengths: [Double]) in
        view.strengths = strengths
      }
      Prop("ends") { (view: SoftEdges, ends: [Double]) in
        view.ends = ends
      }
    }

    View(DialAxes.self) {}
  }
}

/// Two dials in one place, one turned up and down, the other to the sides: two scroll views, one in the other. Left to
/// themselves the inner one takes every quick swipe that leans to a side, even by a little. Here the direction is
/// decided once per touch, for both of them, at the diagonal.
public final class DialAxes: ExpoView {
  private let upright = AxisRecognizer(.vertical)
  private let sideways = AxisRecognizer(.horizontal)
  private weak var outer: UIScrollView?
  private weak var inner: UIScrollView?
  private let wheelStops = Detents()
  private let bandStops = Detents()

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addGestureRecognizer(upright)
    addGestureRecognizer(sideways)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    connect()
  }

  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    // The lists come after this view, and React may exchange them.
    connect()
    return super.hitTest(point, with: event)
  }

  private func connect() {
    guard outer == nil || inner == nil, let wheel = scrollView(in: self), let band = scrollView(in: wheel) else {
      return
    }
    wheelStops.keep(wheel)
    bandStops.keep(band)
    wheel.panGestureRecognizer.require(toFail: sideways)
    band.panGestureRecognizer.require(toFail: upright)
    (outer, inner) = (wheel, band)
  }

}

private func scrollView(in view: UIView) -> UIScrollView? {
  for child in view.subviews {
    if let found = child as? UIScrollView ?? scrollView(in: child) { return found }
  }
  return nil
}

/// Brings a dial to rest on a stop, whatever a finger does to it. React Native does so after every pull, except for two
/// cases: a finger that only stops it between two stops, and one that lets go beyond its end.
private final class Detents: UIGestureRecognizer, UIScrollViewDelegate {
  /// Faster than this (points per millisecond) the finger wants to go on.
  private static let slow: CGFloat = 0.6
  private weak var list: UIScrollView?
  private var fingers = 0
  /// A finger stopped it and still lies there. What happens next is up to the finger.
  private var caught = false

  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
  }

  func keep(_ list: UIScrollView) {
    guard self.list !== list else { return }
    let add = NSSelectorFromString("addDelegate:")
    guard list.responds(to: NSSelectorFromString("delegateSplitter")),
      let delegates = list.value(forKey: "delegateSplitter") as? NSObject,
      // Asked itself, it answers for the delegates it knows.
      type(of: delegates).instancesRespond(to: add)
    else { return }
    delegates.perform(add, with: self)
    list.addGestureRecognizer(self)
    self.list = list
  }

  // It only watches, and takes no touch away from anyone.

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { fingers += touches.count }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }
  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

  private func lift(_ touches: Set<UITouch>) {
    fingers = max(0, fingers - touches.count)
    guard fingers == 0 else { return }
    state = .failed
    DispatchQueue.main.async { [weak self] in self?.rest() }
  }

  func scrollViewWillBeginDragging(_ list: UIScrollView) { caught = false }

  func scrollViewDidEndDecelerating(_ list: UIScrollView) {
    // The list hears of a finger before this does.
    DispatchQueue.main.async { [weak self] in
      guard let self, fingers > 0, !list.isDragging else { return }
      caught = true
    }
  }

  private func rest() {
    guard caught, fingers == 0, let list else { return }
    caught = false
    guard !list.isDragging, !list.isDecelerating else { return }
    let last = last(of: list)
    let sideways = last.x > 0
    let now = sideways ? list.contentOffset.x : list.contentOffset.y
    guard let stop = stop(near: now, last: sideways ? last.x : last.y), abs(stop - now) > 0.5 else { return }
    list.setContentOffset(sideways ? CGPoint(x: stop, y: 0) : CGPoint(x: 0, y: stop), animated: true)
  }

  private func stop(near now: CGFloat, last: CGFloat) -> CGFloat? {
    if let stops = list?.value(forKey: "snapToOffsets") as? [NSNumber], !stops.isEmpty {
      return stops.map { CGFloat(truncating: $0) }.min { abs($0 - now) < abs($1 - now) }
    }
    guard let apart = list?.value(forKey: "snapToInterval") as? CGFloat, apart > 0 else { return nil }
    return min(last, max(0, (now / apart).rounded() * apart))
  }

  private func last(of list: UIScrollView) -> CGPoint {
    let (room, whole) = (list.bounds.size, list.contentSize)
    return CGPoint(x: max(0, whole.width - room.width), y: max(0, whole.height - room.height))
  }

  /// Let go beyond the end of the list, a dial comes back to its end. React Native would send it on to the next stop as
  /// soon as the finger moved a little inwards.
  func scrollViewWillEndDragging(
    _ list: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset target: UnsafeMutablePointer<CGPoint>
  ) {
    let (now, last) = (list.contentOffset, last(of: list))
    if let end = end(at: now.x, last: last.x, velocity.x) { target.pointee.x = end }
    if let end = end(at: now.y, last: last.y, velocity.y) { target.pointee.y = end }
  }

  /// React Native may look for the next stop only after this, always in the direction of the finger. A hair before the
  /// end, seen from there, that stop is the end itself.
  private func end(at now: CGFloat, last: CGFloat, _ velocity: CGFloat) -> CGFloat? {
    guard now < 0 || now > last, abs(velocity) < Self.slow else { return nil }
    return (now < 0 ? 0 : last) - (velocity == 0 ? 0 : velocity > 0 ? 0.01 : -0.01)
  }
}

/// Recognizes that a finger is on its way along an axis, and fails as soon as it is on its way along the other one.
/// It only says so: it takes no touch away from anyone.
private final class AxisRecognizer: UIGestureRecognizer {
  /// So far (points) from where it came down a finger has a direction.
  private static let enough: CGFloat = 6
  private let axis: NSLayoutConstraint.Axis
  private var start: CGPoint?

  init(_ axis: NSLayoutConstraint.Axis) {
    self.axis = axis
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if start == nil { start = touches.first?.location(in: nil) }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard state == .possible, let start, let now = touches.first?.location(in: nil) else { return }
    let (x, y) = (abs(now.x - start.x), abs(now.y - start.y))
    guard max(x, y) >= Self.enough else { return }
    state = (y > x) == (axis == .vertical) ? .recognized : .failed
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if state == .possible { state = .failed }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    if state == .possible { state = .failed }
  }

  override func reset() {
    start = nil
  }

  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
}

/// Lets what scrolls inside come out of nothing and go back into it. The mask stands still and the system draws it, so
/// not a single name needs a calculation of its own while the dial turns.
public final class SoftEdges: ExpoView {
  /// Points from the middle, rising, and how much is seen there (0 to 1).
  var distances: [Double] = [] { didSet { setNeedsLayout() } }
  var strengths: [Double] = [] { didSet { setNeedsLayout() } }
  /// For a list instead of a dial: so many points fade at the top and at the bottom, everything between is seen whole.
  var ends: [Double] = [] { didSet { setNeedsLayout() } }
  private let fade = CAGradientLayer()
  private let stops = Detents()

  public override func layoutSubviews() {
    super.layoutSubviews()
    let height = Double(bounds.height)
    let all = shades(over: height)
    guard height > 0, !all.isEmpty else {
      layer.mask = nil
      return
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    fade.frame = bounds
    fade.locations = all.map { NSNumber(value: min(1, max(0, $0.at / height))) }
    fade.colors = all.map { UIColor.black.withAlphaComponent($0.seen).cgColor }
    layer.mask = fade
    CATransaction.commit()
  }

  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    // The list of a dial. It comes after this view.
    if !distances.isEmpty, let list = scrollView(in: self) { stops.keep(list) }
    return super.hitTest(point, with: event)
  }

  private func shades(over height: Double) -> [(at: Double, seen: Double)] {
    if ends.count == 2 {
      guard ends[0] + ends[1] > 0 else { return [] }
      return [(0, ends[0] > 0 ? 0 : 1), (ends[0], 1), (height - ends[1], 1), (height, ends[1] > 0 ? 0 : 1)]
    }
    guard distances.count == strengths.count else { return [] }
    let below = zip(distances, strengths).map { (at: height / 2 + $0, seen: $1) }
    return below.reversed().map { (at: height - $0.at, seen: $0.seen) } + below
  }
}
