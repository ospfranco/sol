import Foundation
import Cocoa

func QR(from string: String, size len:CGFloat) -> NSImage? {
    let data = Data(string.utf8)
    if let filter = CIFilter(name: "CIQRCodeGenerator") {
        filter.setValue(data, forKey: "inputMessage")
        let trans = CGAffineTransform(scaleX: len, y: len)
        if let output = filter.outputImage?.transformed(by: trans) {
            let rep = NSCIImageRep(ciImage: output)
            let img = NSImage(size: rep.size)
            img.addRepresentation(rep)
            return img
        }
    }
    return nil
}

func WifiQR(name ssid: String, password code: String, size: CGFloat = 10) -> NSImage? {
    return QR(from: wifiQRText(name: ssid, password: code), size: size)
}

func wifiQRText(name ssid: String, password code: String) -> String {
    // These characters have a meaning in the format, so they are escaped, also with an accent on them.
    func escaped(_ text: String) -> String {
        text.unicodeScalars.map { "\\;,:\"".unicodeScalars.contains($0) ? "\\\($0)" : String($0) }.joined()
    }
    return "WIFI:T:WPA;S:\(escaped(ssid));P:\(escaped(code));;"
}
