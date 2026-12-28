#include "JSIBindings.hpp"
#include "AsyncJS.h"
#import "JSIUtils.h"
#include "SolMacros.h"
#import <Cocoa/Cocoa.h>
#import <Foundation/Foundation.h>
#import <iostream>
#ifdef DEBUG
#import <sol_debug-Swift.h>
#else
#import <sol-Swift.h>
#endif

extern "C" {
#import <CoreLocation/CoreLocation.h>
#import <CoreWLAN/CoreWLAN.h>
#import <arpa/inet.h>
#import <ifaddrs.h>
}

// Fork: tells when the user has answered the location prompt. Main thread only.
@interface SolLocationObserver : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) NSMutableArray<void (^)(void)> *waiting;
@end

@implementation SolLocationObserver
- (instancetype)init {
  if (self = [super init]) {
    _waiting = [NSMutableArray array];
  }
  return self;
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  if (manager.authorizationStatus == kCLAuthorizationStatusNotDetermined) {
    return;
  }
  NSArray<void (^)(void)> *answered = [self.waiting copy];
  [self.waiting removeAllObjects];
  for (void (^done)(void) in answered) {
    done();
  }
}
@end

namespace sol {

namespace jsi = facebook::jsi;
namespace react = facebook::react;

// Kept alive for the app's lifetime: a CLLocationManager that gets
// deallocated right after requesting authorization dismisses the prompt.
static CLLocationManager *locationManager = nil;

static CLAuthorizationStatus getLocationAuthorizationStatus() {
  if (locationManager) {
    return locationManager.authorizationStatus;
  }
  return [[[CLLocationManager alloc] init] authorizationStatus];
}

// Fork: `answered` runs once the user has answered.
static void requestLocationAuthorization(void (^answered)(void) = nil) {
  dispatch_async(dispatch_get_main_queue(), ^{
    static SolLocationObserver *observer = [[SolLocationObserver alloc] init];
    if (!locationManager) {
      locationManager = [[CLLocationManager alloc] init];
      locationManager.delegate = observer; // Fork
    }
    if (answered) {
      if (locationManager.authorizationStatus != kCLAuthorizationStatusNotDetermined) {
        answered();
        return;
      }
      [observer.waiting addObject:answered];
    }
    [locationManager requestAlwaysAuthorization];
  });
}

void install(jsi::Runtime &rt,
             std::shared_ptr<react::CallInvoker> callInvoker) {
  auto setHeight = HOSTFN("setHeight", []) {
    int height = static_cast<int>(arguments[0].asNumber());
    dispatch_async(dispatch_get_main_queue(), ^{
      PanelManager *panelManager = [PanelManager shared];
      [panelManager setHeight:height];
    });

    return {};
  });

  auto resetWindowSize = HOSTFN("resetWindowSize", []) {
    dispatch_async(dispatch_get_main_queue(), ^{
      PanelManager *panelManager = [PanelManager shared];
      [panelManager resetSize];
    });

    return {};
  });

  auto hideWindow = HOSTFN("hideWindow", []) {
    // Fork: what to do with the text field (PanelManager.hideWindow(emptyField:keepTyped:)).
    BOOL emptyField = count > 0 && arguments[0].isBool() && arguments[0].getBool();
    BOOL keepTyped = count > 1 && arguments[1].isBool() && arguments[1].getBool();
    dispatch_async(dispatch_get_main_queue(), ^{
      PanelManager *panelManager = [PanelManager shared];
      [panelManager hideWindowWithEmptyField:emptyField keepTyped:keepTyped];
    });

    return {};
  });

  // Fork: whether the search field holds only text typed since the last hide, for onHide.
  auto typedSinceHide = HOSTFN("typedSinceHide", []) {
    return jsi::Value([PanelManager shared].typedSinceHide);
  });

  auto showWindow = HOSTFN("showWindow", []) {
    dispatch_async(dispatch_get_main_queue(), ^{
      PanelManager *panelManager = [PanelManager shared];
      [panelManager showWindowWithTarget:NULL];
    });

    return {};
  });

  auto getWifiPassword = HOSTFN("getWifiPassword", [callInvoker]) {
    return makePromise(rt, callInvoker, [](Deferred deferred) {
      // Fork: the E2E build records it and never reads the Keychain or prompts for location.
      if ([SolE2E intercept:@"getWifiPassword" payload:@{}]) {
        deferred.reject("Wi-Fi is not available in the E2E build");
        return;
      }

      if (![CLLocationManager locationServicesEnabled]) {
        deferred.reject(
            "Location Services are turned off. Enable them in System Settings "
            "> Privacy & Security > Location Services");
        return;
      }

      CLAuthorizationStatus authorization_status =
          getLocationAuthorizationStatus();

      if (authorization_status == kCLAuthorizationStatusNotDetermined) {
        // The SSID is unavailable until the user answers the prompt
        requestLocationAuthorization();
        deferred.reject(
            "Allow location access for Sol in the prompt, then try again");
        return;
      }

      if (authorization_status == kCLAuthorizationStatusDenied ||
          authorization_status == kCLAuthorizationStatusRestricted) {
        deferred.reject(
            "Sol doesn't have location access. Enable it in System Settings > "
            "Privacy & Security > Location Services");
        return;
      }

      // Reading the Keychain waits until the user has answered its dialog.
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        CWInterface *interface = [[CWWiFiClient sharedWiFiClient] interface];
        if (!interface || ![interface powerOn]) {
          deferred.reject("Wi-Fi is turned off");
          return;
        }

        NSString *ssid = [interface ssid];
        if (!ssid) {
          deferred.reject("Not connected to a Wi-Fi network");
          return;
        }

        NSString *psk = nil;
        OSStatus status = CWKeychainFindWiFiPassword(
            kCWKeychainDomainSystem,
            [ssid dataUsingEncoding:NSUTF8StringEncoding], &psk);
        if (status != errSecSuccess) {
          deferred.reject("OS error code: " + std::to_string(status));
          return;
        }
        if (!psk) {
          deferred.resolve([](jsi::Runtime &) { return jsi::Value::null(); });
          return;
        }

        deferred.resolve([psk, ssid](jsi::Runtime &rt) {
          auto res = jsi::Object(rt);
          res.setProperty(rt, "password", sol::NSStringToJsiValue(rt, psk));
          res.setProperty(rt, "ssid", sol::NSStringToJsiValue(rt, ssid));
          return jsi::Value(rt, res);
        });
      });
    });
  });

  auto getWifiInfo = HOSTFN("getWifiInfo", []) {
    auto res = jsi::Object(rt);
    // Fork: the E2E build reports a fixed address.
    if ([SolE2E isOn]) {
      res.setProperty(rt, "ip", NSStringToJsiValue(rt, [SolE2E ipAddress]));
      return res;
    }

    struct ifaddrs *interfaces = NULL;
    if (getifaddrs(&interfaces) != 0) {
      return res;
    }
    for (auto *item = interfaces; item != NULL; item = item->ifa_next) {
      // An interface can be without an address. en0 is the Wi-Fi of most Macs.
      if (item->ifa_addr == NULL || item->ifa_addr->sa_family != AF_INET ||
          strcmp(item->ifa_name, "en0") != 0) {
        continue;
      }
      char address[INET_ADDRSTRLEN];
      auto *in = reinterpret_cast<struct sockaddr_in *>(item->ifa_addr);
      if (inet_ntop(AF_INET, &in->sin_addr, address, sizeof(address))) {
        res.setProperty(rt, "ip", jsi::String::createFromAscii(rt, address));
      }
    }
    freeifaddrs(interfaces);
    return res;
  });

  // Fork: for Settings → Access
  auto getLocationAuthorizationStatus = HOSTFN("getLocationAuthorizationStatus", []) {
    NSString *status = [SolE2E fixturePermission:@"location"]; // the fixture's in the E2E build
    if (!status) {
      switch (sol::getLocationAuthorizationStatus()) {
      case kCLAuthorizationStatusNotDetermined:
        status = @"notDetermined";
        break;
      case kCLAuthorizationStatusRestricted:
        status = @"restricted";
        break;
      case kCLAuthorizationStatusDenied:
        status = @"denied";
        break;
      default:
        status = @"authorized";
      }
    }
    return NSStringToJsiValue(rt, status);
  });

  auto requestLocationAccess = HOSTFN("requestLocationAccess", [callInvoker]) {
    return makePromise(rt, callInvoker, [](Deferred deferred) {
      if ([SolE2E intercept:@"requestLocationAccess" payload:@{}]) { // recorded in E2E
        deferred.resolve();
        return;
      }
      requestLocationAuthorization(^{
        deferred.resolve();
      });
    });
  });

  auto ls = HOSTFN("ls", []) {
    NSString *path = sol::jsiValueToNSString(rt, arguments[0]);
    NSError *error;
    NSArray *contents = [FS lsWithPath:path error:&error];

    if (error) {
      throw jsi::JSError(rt, sol::NSStringToJsiValue(rt, error.description));
    }

    auto res = jsi::Array(rt, contents.count);

    for (int i = 0; i < contents.count; i++) {
      res.setValueAtIndex(rt, i, sol::NSStringToJsiValue(rt, contents[i]));
    }

    return res;
  });

  auto exists = HOSTFN("exists", []) {
    NSString *path = sol::jsiValueToNSString(rt, arguments[0]);

    bool exists = static_cast<bool>([FS existsWithPath:path]);

    return jsi::Value(exists);
  });

  auto readFile = HOSTFN("readFile", []) {
    NSString *path = sol::jsiValueToNSString(rt, arguments[0]);

    NSString *contents = [FS readFileWithPath:path];

    if (contents == nil) {
      return jsi::Value::null();
    }

    return sol::NSStringToJsiValue(rt, contents);
  });

  auto userName = HOSTFN("userName", []) {
    NSString *userName = NSUserName();
    return sol::NSStringToJsiValue(rt, userName);
  });

  auto log = HOSTFN("log", []) {
    NSString *msg = sol::jsiValueToNSString(rt, arguments[0]);
    NSLog(@"%@", msg);
    return {};
  });

  auto getApplications = HOSTFN("getApplications", [callInvoker]) {
    return makePromise(rt, callInvoker, [](Deferred deferred) {
      // USER_INITIATED so the scan isn't starved by login-time system load
      dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @try {
          NSArray *apps = [[ApplicationSearcher shared] getAllApplications];

          deferred.resolve([apps](jsi::Runtime &rt) {
            jsi::Array appsArray(rt, apps.count);
            for (NSUInteger i = 0; i < apps.count; i++) {
              NSDictionary *nsApp = [apps objectAtIndex:i];

              jsi::Object app = jsi::Object(rt);

              NSString *nsName = [nsApp valueForKey:@"name"];
              jsi::String name =
                  jsi::String::createFromUtf8(rt, [nsName UTF8String]);
              app.setProperty(rt, "name", name);

              NSString *nsLocalizedName = [nsApp valueForKey:@"localizedName"];
              jsi::String localizedName =
                  jsi::String::createFromUtf8(rt, [nsLocalizedName UTF8String]);
              app.setProperty(rt, "localizedName", localizedName);

              NSString *nsUrl = [nsApp valueForKey:@"url"];
              jsi::String url =
                  jsi::String::createFromUtf8(rt, [nsUrl UTF8String]);
              app.setProperty(rt, "url", url);

              bool isRunning = [[nsApp valueForKey:@"isRunning"] boolValue];
              app.setProperty(rt, "isRunning", isRunning);

              appsArray.setValueAtIndex(rt, i, app);
            }

            return jsi::Value(rt, appsArray);
          });
        } @catch (NSException *exception) {
          NSLog(@"Error in getApplications: %@", exception);
          NSString *errorMessage =
              [NSString stringWithFormat:@"Failed to fetch applications: %@",
                                         [exception reason]];
          deferred.reject([errorMessage UTF8String]);
        }
      });
    });
  });

  auto mkdir = HOSTFN("mkdir", []) {
    NSString *path = sol::jsiValueToNSString(rt, arguments[0]);
    NSError *error = nil;

    BOOL success =
        [[NSFileManager defaultManager] createDirectoryAtPath:path
                                  withIntermediateDirectories:YES
                                                   attributes:nil
                                                        error:&error];

    if (!success || error) {
      throw jsi::JSError(
          rt, sol::NSStringToJsiValue(rt, error.localizedDescription));
    }

    return jsi::Value(success);
  });

  auto cp = HOSTFN("cp", []) {
    NSString *sourcePath = sol::jsiValueToNSString(rt, arguments[0]);
    NSString *destPath = sol::jsiValueToNSString(rt, arguments[1]);
    NSError *error = nil;

    BOOL success = [[NSFileManager defaultManager] copyItemAtPath:sourcePath
                                                           toPath:destPath
                                                            error:&error];

    if (!success || error) {
      throw jsi::JSError(
          rt, sol::NSStringToJsiValue(rt, error.localizedDescription));
    }

    return jsi::Value(success);
  });

  auto writeFile = HOSTFN("writeFile", []) {
    NSString *path = sol::jsiValueToNSString(rt, arguments[0]);
    NSString *contents = sol::jsiValueToNSString(rt, arguments[1]);

    BOOL success = [FS writeFileWithPath:path contents:contents];

    return jsi::Value(static_cast<bool>(success));
  });

  jsi::Object module = jsi::Object(rt);

  module.setProperty(rt, "setHeight", std::move(setHeight));
  module.setProperty(rt, "resetWindowSize", std::move(resetWindowSize));
  module.setProperty(rt, "hideWindow", std::move(hideWindow));
  module.setProperty(rt, "typedSinceHide", std::move(typedSinceHide));
  module.setProperty(rt, "showWindow", std::move(showWindow));
  module.setProperty(rt, "ls", std::move(ls));
  module.setProperty(rt, "exists", std::move(exists));
  module.setProperty(rt, "userName", std::move(userName));
  module.setProperty(rt, "readFile", std::move(readFile));
  module.setProperty(rt, "writeFile", std::move(writeFile));
  module.setProperty(rt, "getWifiPassword", std::move(getWifiPassword));
  module.setProperty(rt, "getWifiInfo", std::move(getWifiInfo));
  module.setProperty(rt, "getLocationAuthorizationStatus",
                     std::move(getLocationAuthorizationStatus));
  module.setProperty(rt, "requestLocationAccess",
                     std::move(requestLocationAccess));
  module.setProperty(rt, "log", std::move(log));
  module.setProperty(rt, "getApplications", std::move(getApplications));
  module.setProperty(rt, "mkdir", std::move(mkdir));
  module.setProperty(rt, "cp", std::move(cp));

  rt.global().setProperty(rt, "__SolProxy", std::move(module));
}

} // namespace sol
