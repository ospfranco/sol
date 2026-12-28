import Foundation
import React_RCTAppDelegate
import Sparkle

@NSApplicationMain
@objc
class AppDelegate: RCTDefaultReactNativeFactoryDelegate, NSApplicationDelegate {
  private var reactNativeFactory: RCTReactNativeFactory!
  private var updaterController: SPUStandardUpdaterController!

  override init() {
    // Fork: the updater is never started, and Info.plist has no SUFeedURL: the feed
    // was upstream's, so an update would replace this fork with Oscar's release.
    updaterController = SPUStandardUpdaterController(
      startingUpdater: false,
      updaterDelegate: nil,
      userDriverDelegate: nil
    )
    super.init()
    E2E.configureProcess()  // Fork: E2E process isolation (Testing/E2E.swift)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func bridgelessEnabled() -> Bool {
    return false
  }

  func applicationShouldHandleReopen(
    _: NSApplication,
    hasVisibleWindows _: Bool
  ) -> Bool {
    PanelManager.shared.showWindow()
    return true
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
    #if DEBUG && !SOL_E2E  // Fork: the E2E build runs its bundled JS, never Metro.
      RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
      Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }

  override func customize(_ rootView: RCTRootView) {
    rootView.wantsLayer = true
    rootView.backgroundColor = .clear
    rootView.layer?.backgroundColor = .clear
  }

  func applicationDidFinishLaunching(_: Notification) {
    reactNativeFactory = RCTReactNativeFactory(delegate: self)

    let rootView = reactNativeFactory.rootViewFactory.view(withModuleName: "sol")

    PanelManager.shared.setRootView(rootView)

    E2E.start()  // Fork: the E2E build starts its test bridge

    PanelManager.shared.showWindow()
  }
}
