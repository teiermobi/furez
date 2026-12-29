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
    guard outer == nil || inner == nil, let wheel = scrollView(in: self), let band = scrollView(in: wheel) else { return }
    wheel.panGestureRecognizer.require(toFail: sideways)
    band.panGestureRecognizer.require(toFail: upright)
    (outer, inner) = (wheel, band)
  }

  private func scrollView(in view: UIView) -> UIScrollView? {
    for child in view.subviews {
      if let found = child as? UIScrollView ?? scrollView(in: child) { return found }
    }
    return nil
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

  public override func layoutSubviews() {
    super.layoutSubviews()
    let height = Double(bounds.height)
    let all = stops(over: height)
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

  private func stops(over height: Double) -> [(at: Double, seen: Double)] {
    if ends.count == 2 {
      guard ends[0] + ends[1] > 0 else { return [] }
      return [(0, ends[0] > 0 ? 0 : 1), (ends[0], 1), (height - ends[1], 1), (height, ends[1] > 0 ? 0 : 1)]
    }
    guard distances.count == strengths.count else { return [] }
    let below = zip(distances, strengths).map { (at: height / 2 + $0, seen: $1) }
    return below.reversed().map { (at: height - $0.at, seen: $0.seen) } + below
  }
}
