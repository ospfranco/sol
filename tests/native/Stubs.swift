import Foundation

// What the compiled sources need from the rest of the app, and these checks don't use.
enum E2E {
  static func intercept(_ kind: String, _ details: [String: Any]) -> Bool { false }
}

final class ShellOutput {
  func appendOutput(_ text: String) {}
}

final class ToastManager {
  static let shared = ToastManager()
  func showShellOutput() -> ShellOutput? { nil }
  func finishShellOutput(_ view: ShellOutput?, success: Bool) {}
}
