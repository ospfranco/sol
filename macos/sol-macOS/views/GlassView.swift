import Cocoa

/// The glass every window of Sol is made of: macOS' own glass, which bends what is behind the window at
/// its edges, under a veil that keeps text readable over anything. Before macOS 26, a blur instead.
/// Give it to a borderless window with a clear background, and add content with `addContent`.
final class GlassView: NSView {
  static let panelRadius: CGFloat = 24
  static let toastRadius: CGFloat = 18

  /// Holds the content, cuts it off at the round corners, and is the veil.
  private let content = NSView()
  private let isSystemGlass: Bool

  init(frame: NSRect, radius: CGFloat) {
    if #available(macOS 26, *) { isSystemGlass = true } else { isSystemGlass = false }
    super.init(frame: frame)
    autoresizingMask = [.width, .height]

    content.wantsLayer = true
    content.layer?.cornerRadius = radius
    content.layer?.masksToBounds = true

    if #available(macOS 26, *) {
      let glass = NSGlassEffectView()
      glass.style = .regular
      glass.cornerRadius = radius
      glass.contentView = content
      fill(with: glass)
      // In a focused window, glass higher than about 150 points draws a faint shadow of its own around
      // its round corners. macOS counts that as part of the window, and would give the window a square
      // shadow and outline.
      wantsLayer = true
      layer?.cornerRadius = radius
      layer?.masksToBounds = true
    } else {
      let blur = NSVisualEffectView()
      blur.material = .hudWindow
      blur.blendingMode = .behindWindow
      blur.state = .active
      // Cuts the blur, and with it the window's shadow. A corner radius on the layer wouldn't.
      blur.maskImage = Self.mask(radius: radius)
      for view in [blur, content, GlassEdgeView(radius: radius)] { fill(with: view) }
    }
    updateVeil()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  private func fill(with view: NSView) {
    view.frame = bounds
    view.autoresizingMask = [.width, .height]
    addSubview(view)
  }

  func addContent(_ view: NSView) {
    content.addSubview(view)
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateVeil()
  }

  /// Thinner lets more through. These still keep the quieter text readable over pure white in dark mode
  /// and over black in light mode. The blur has a grey of its own, so it needs less.
  private func updateVeil() {
    content.layer?.backgroundColor =
      effectiveAppearance.isDark
      ? NSColor(srgbRed: 0.106, green: 0.11, blue: 0.133, alpha: isSystemGlass ? 0.45 : 0.35).cgColor
      : NSColor(white: 1, alpha: isSystemGlass ? 0.3 : 0.2).cgColor
  }

  private static func mask(radius: CGFloat) -> NSImage {
    let side = radius * 2 + 1
    let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
      NSColor.black.setFill()
      NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
      return true
    }
    image.capInsets = NSEdgeInsets(top: radius, left: radius, bottom: radius, right: radius)
    image.resizingMode = .stretch
    return image
  }
}

/// The light on the edge of the glass. Lets every click through.
private final class GlassEdgeView: NSView {
  private let radius: CGFloat
  private let gradient = CAGradientLayer()
  private let line = CAShapeLayer()

  init(radius: CGFloat) {
    self.radius = radius
    super.init(frame: .zero)
    wantsLayer = true
    line.fillColor = nil
    line.strokeColor = NSColor.black.cgColor
    line.lineWidth = 1
    gradient.mask = line
    layer?.addSublayer(gradient)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.frame = bounds
    line.frame = bounds
    line.path = CGPath(
      roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), cornerWidth: radius - 0.5,
      cornerHeight: radius - 0.5, transform: nil)
    // From the bright top edge to the rest within the height of the corners.
    gradient.startPoint = CGPoint(x: 0.5, y: 1)
    gradient.endPoint = CGPoint(x: 0.5, y: 0)
    gradient.locations = [0, NSNumber(value: Double(min(1, radius / max(bounds.height, 1)))), 1]
    updateColors()
    CATransaction.commit()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateColors()
  }

  private func updateColors() {
    let alphas: [CGFloat] = effectiveAppearance.isDark ? [0.34, 0.12, 0.08] : [0.95, 0.5, 0.4]
    gradient.colors = alphas.map { NSColor(white: 1, alpha: $0).cgColor }
  }
}

extension NSAppearance {
  var isDark: Bool { bestMatch(from: [.aqua, .darkAqua]) == .darkAqua }
}
