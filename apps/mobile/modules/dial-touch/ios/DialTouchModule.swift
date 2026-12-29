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
  }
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
