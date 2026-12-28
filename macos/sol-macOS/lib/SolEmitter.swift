import Foundation

class SolEmitter {

  var hasListeners = false

  public static var sharedInstance = SolEmitter()

  private static var emitter: SolNative!

  func registerEmitter(emitter: SolNative) {
    SolEmitter.emitter = emitter
  }

  func dispatch(name: String, body: Any?) {
    if hasListeners {
      SolEmitter.emitter.sendEvent(withName: name, body: body)
    }
  }

  // You can add more typesafety here if you want to
  // Fork: alt
  func keyDown(
    key: String?, keyCode: UInt16, meta: Bool, shift: Bool, control: Bool, alt: Bool = false,
    isRepeat: Bool = false
  ) {
    dispatch(
      name: "keyDown",
      body: [
        "key": key!,
        "keyCode": keyCode,
        "meta": meta,
        "shift": shift,
        "control": control,
        "alt": alt,
        "repeat": isRepeat,
      ])
  }

  func keyUp(key: String?, keyCode: UInt16, meta: Bool, shift: Bool, control: Bool) {
    dispatch(
      name: "keyUp",
      body: [
        "key": key!,
        "keyCode": keyCode,
        "meta": meta,
        "shift": shift,
        "control": control,
      ])
  }

  func onShow(target: String?) {
    dispatch(
      name: "onShow",
      body: [
        "target": target
      ])
  }

  func onHotkey(id: String) {
    dispatch(
      name: "hotkey",
      body: [
        "id": id
      ])
  }

  func onHide() {
    dispatch(name: "onHide", body: [])
  }

  func scriptsChanged() {
    dispatch(name: "scriptsChanged", body: [])
  }
}
