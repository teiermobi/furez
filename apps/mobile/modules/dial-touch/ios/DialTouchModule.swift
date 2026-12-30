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
      Prop("ends") { (view: SoftEdges, ends: [Double]) in
        view.ends = ends
      }
    }
  }
}

/// Lets a list run out softly instead of cutting it off. The mask stands still and the system draws it.
public final class SoftEdges: ExpoView {
  /// So many points fade at the top and at the bottom, everything between is seen whole.
  var ends: [Double] = [] { didSet { setNeedsLayout() } }
  private let fade = CAGradientLayer()

  public override func layoutSubviews() {
    super.layoutSubviews()
    let height = Double(bounds.height)
    guard height > 0, ends.count == 2, ends[0] + ends[1] > 0 else {
      layer.mask = nil
      return
    }
    let shades: [(at: Double, seen: Double)] = [
      (0, ends[0] > 0 ? 0 : 1), (ends[0], 1), (height - ends[1], 1), (height, ends[1] > 0 ? 0 : 1),
    ]
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    fade.frame = bounds
    fade.locations = shades.map { NSNumber(value: min(1, max(0, $0.at / height))) }
    fade.colors = shades.map { UIColor.black.withAlphaComponent($0.seen).cgColor }
    layer.mask = fade
    CATransaction.commit()
  }
}
