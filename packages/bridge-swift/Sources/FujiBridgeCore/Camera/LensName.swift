import Foundation

/// The model name of the attached lens, cut out of Fujifilm's "lens name and serial" value (0xD36D). That value also
/// carries the lens serial number, which must never leave this type: only a field that reads as a whole lens model
/// name comes out, and anything less certain gives nil.
public enum LensName {
    /// Longest name accepted; Fujinon names run to about 30 characters ("XF150-600mmF5.6-8 R LM OIS WR").
    static let maximumLength = 48

    /// The model name from a GetDevicePropValue data phase; nil when it is no PTP string or holds no confident name.
    public static func extract(fromPropertyData data: Data) -> String? {
        guard let value = try? PTPString.decode(data) else { return nil }
        return extract(from: value)
    }

    /// "LX201B,XF18mmF2 R,<serial>" → "XF18mmF2 R". Splits on the comma that libgphoto2's camera dumps show between
    /// lens code, name and serial, and keeps the one field that is a whole Fujinon-style name: up to three mount
    /// letters, the focal length in mm, the maximum aperture, then only known designations (R, LM, WR, OIS, APD, PZ,
    /// II, III, T/S, Macro). No field, or more than one, gives nil; so do third-party names and anything with extra
    /// text, digits included.
    public static func extract(from value: String) -> String? {
        let names = value.split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter(isModelName)
        guard names.count == 1 else { return nil }
        return names.first
    }

    static func isModelName(_ field: String) -> Bool {
        guard !field.isEmpty, field.count <= maximumLength, field.wholeMatch(of: pattern) != nil else { return false }
        // Belt and braces: focal lengths and apertures have at most three digits in a row, serial numbers have more.
        return field.firstMatch(of: /[0-9]{4}/) == nil
    }

    /// ASCII only on purpose: `\d` would also match other scripts' digits.
    private static var pattern: Regex<Substring> {
        #/[A-Z]{0,3}[0-9]{1,3}(?:\.[0-9])?(?:-[0-9]{1,3}(?:\.[0-9])?)?mm ?F[0-9]{1,2}(?:\.[0-9]{1,2})?(?:-[0-9]{1,2}(?:\.[0-9]{1,2})?)?(?: ?(?:R|LM|WR|OIS|APD|PZ|III|II|T/S|Macro))*/#
    }
}
