class ToastManager {
  private var toastWindow: Toast = Toast(contentRect: .zero)
  /// Closes the window. It belongs to what is shown now: whatever is shown next cancels it.
  private var closing: DispatchWorkItem?

  static public let shared = ToastManager()

  private func close(after seconds: Double) {
    closing?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.dismissToast() }
    closing = work
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  /// The script whose output `view` shows has ended. Does nothing if the window shows something
  /// else by now.
  func finishShellOutput(_ view: ShellOutputView?, success: Bool) {
    guard let view, view.window === toastWindow else { return }
    if success {
      view.setSuccessStyle()
    } else {
      view.setFailedStyle()
    }
    close(after: 5)
  }

  /// Returns the view for one script's output.
  func showShellOutput() -> ShellOutputView? {
    guard let screen = PanelManager.shared.getPreferredScreen()
    else {
      return nil
    }

    closing?.cancel()
    let shellOuputView = ShellOutputView()
    shellOuputView.layoutSubtreeIfNeeded()

    let contentSize = NSSize(width: 500, height: 200)

    let size = NSRect(
      x: 0, y: 0, width: contentSize.width, height: contentSize.height)
    shellOuputView.frame = size

    let glass = GlassView(frame: size, radius: GlassView.toastRadius)

    toastWindow.contentView = glass
    glass.addContent(shellOuputView)

    toastWindow
      .setFrame(
        size,
        display: true
      )
    toastWindow.setContentSize(contentSize)

    // Position the window at the bottom right corner of the screen
    let x = screen.frame.origin.x + screen.frame.size.width - contentSize.width - 20
    let y = screen.frame.origin.y + 20

    toastWindow.setFrameOrigin(
      NSPoint(
        x: x,
        y: y
      ))

    toastWindow.invalidateShadow()
    toastWindow.orderFront(nil)
    return shellOuputView
  }

  func showToast(
    _ text: String, variant: String, timeout: NSNumber?, image: NSImage?
  ) {
    guard let screen = PanelManager.shared.getPreferredScreen()
    else {
      return
    }

    let variantEnum: ToastVariant =
      switch variant {
      case "error": .error
      case "success": .success
      default: .none
      }

    let toastView = ToastView(
      text: text,
      variant: variantEnum,
      image: image,
      dismissCallback: {
        DispatchQueue.main.async {
          self.dismissToast()
        }
      }
    )
    toastView.layoutSubtreeIfNeeded()

    let contentSize = toastView.intrinsicContentSize
    let size = NSRect(
      x: 0, y: 0, width: contentSize.width, height: contentSize.height)
    toastView.frame = size

    let glass = GlassView(frame: size, radius: GlassView.toastRadius)

    toastWindow.contentView = glass
    glass.addContent(toastView)

    toastWindow
      .setFrame(
        size,
        display: true
      )
    toastWindow.setContentSize(contentSize)

    // 0 is calculated from the origin of the main screen, which means screen.frame.origin.x can be negative
    let x =
      screen.frame.origin.x
      + (screen.frame.size.width / 2 - contentSize.width / 2)
    var y = screen.frame.origin.y + screen.frame.size.height * 0.1

    if image != nil {
      y = screen.frame.origin.y + toastWindow.frame.height
    }

    toastWindow.setFrameOrigin(
      NSPoint(
        x: x,
        y: y
      ))

    toastWindow.invalidateShadow()
    toastWindow.orderFront(nil)

    close(after: timeout?.doubleValue ?? 2)
  }

  func dismissToast() {
    closing?.cancel()
    toastWindow.orderOut(nil)
  }
}
