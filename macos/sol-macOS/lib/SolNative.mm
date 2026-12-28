#import "JSIBindings.hpp"
#import "React/RCTEventEmitter.h"
#import <React/RCTBridge+Private.h>
#import <React/RCTReloadCommand.h>
#import <ReactCommon/RCTTurboModule.h>
#import <jsi/jsi.h>

@interface RCT_EXTERN_MODULE (SolNative, RCTEventEmitter)

- (void)loadBundle {
  RCTTriggerReloadCommandListeners(@"react-native-restart: Restart");
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(install) {
  RCTBridge *bridge = [RCTBridge currentBridge];
  RCTCxxBridge *cxxBridge = (RCTCxxBridge *)bridge;
  if (cxxBridge == nil) {
    return @false;
  }

  auto jsiRuntime = (facebook::jsi::Runtime *)cxxBridge.runtime;
  if (jsiRuntime == nil) {
    return @false;
  }
  auto &runtime = *jsiRuntime;
  auto callInvoker = bridge.jsCallInvoker;

  sol::install(runtime, callInvoker);
  return @true;
}

RCT_EXTERN_METHOD(supportedEvents)
RCT_EXTERN_METHOD(openFile : (NSString)path)
RCT_EXTERN_METHOD(toggleDarkMode)
RCT_EXTERN_METHOD(executeAppleScript : (NSString)source resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(executeBashScript : (NSString)source resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(setGlobalShortcut : (NSString)key)
RCT_EXTERN_METHOD(setLaunchAtLogin : (BOOL)launchAtLogin resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getLaunchAtLoginStatus : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getAccessibilityStatus : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(requestAccessibilityAccess : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(insertToFrontmostApp : (NSString)content emptyField : (
    BOOL)emptyField keepTyped : (BOOL)keepTyped) // Fork: the field, as for hideWindow
RCT_EXTERN_METHOD(pasteToFrontmostApp : (NSString)content)
RCT_EXTERN_METHOD(copyPassword : (NSString)password) // Fork
RCT_EXTERN_METHOD(turnOnHorizontalArrowsListeners)
RCT_EXTERN_METHOD(turnOffHorizontalArrowsListeners)
RCT_EXTERN_METHOD(setShowWindowOn : (NSString)on)
RCT_EXTERN_METHOD(showToast : (NSString)text variant : (NSString)
                      variant timeout : (nonnull NSNumber)timeout)
RCT_EXTERN_METHOD(hasFullDiskAccess : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getSafariBookmarks : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getFileStamps : (NSArray<NSString *> *)paths resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getBookmarkIcons : (NSString)folder pages : (NSStringArray *)
                      pages resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject) // Fork
RCT_EXTERN_METHOD(quit)
RCT_EXTERN_METHOD(relaunch) // Fork
RCT_EXPORT_METHOD(restart) {
  if ([NSThread isMainThread]) {
    [self loadBundle];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      [self loadBundle];
    });
  }
}
RCT_EXTERN_METHOD(showWifiQR : (NSString)SSID password : (NSString)password)
RCT_EXTERN_METHOD(updateHotkeys : (NSDictionary)hotkeys)
// Fork: the E2E test bridge (Testing/E2E.swift); no-ops outside the E2E build.
RCT_EXTERN_METHOD(e2eRespond : (nonnull NSNumber)id json : (NSString)json)
RCT_EXTERN_METHOD(e2eRecord : (NSString)json)
@end
