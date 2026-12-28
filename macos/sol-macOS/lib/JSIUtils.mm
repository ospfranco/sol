#import <Foundation/Foundation.h>
#import "JSIUtils.h"

namespace sol {

namespace jsi = facebook::jsi;

NSString* jsiValueToNSString(jsi::Runtime &rt, const jsi::Value &v) {
  if(!v.isString()) {
    throw jsi::JSError(rt, "Invalid string marshalling");
  }

  auto str = v.asString(rt).utf8(rt);
  NSString* result = [[NSString alloc] initWithUTF8String:str.c_str()];

  return result;
}

jsi::Value NSStringToJsiValue(jsi::Runtime &rt, NSString* v) {
  auto res = jsi::String::createFromUtf8(rt, [v UTF8String]);
  return res;
}

}
