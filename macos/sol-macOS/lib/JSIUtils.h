#ifndef JSIUtils_h
#define JSIUtils_h

#import <Foundation/Foundation.h>
#import <jsi/jsi.h>

namespace sol {

namespace jsi = facebook::jsi;

NSString* jsiValueToNSString(jsi::Runtime &rt, const jsi::Value &v);
jsi::Value NSStringToJsiValue(jsi::Runtime &rt, NSString* v);

}

#endif /* JSIUtils_h */
