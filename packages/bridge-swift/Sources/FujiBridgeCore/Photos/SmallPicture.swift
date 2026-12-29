import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The small pictures an X-E5 hands out over its Wi-Fi are 4:3, with black bars around a picture of another shape.
/// The phone cuts them here, once; the Mac app has the same rule in `withoutBars` (packages/application/src/shots.ts), and
/// the tests of both go through the same shapes.
public enum SmallPicture {
    private static let quality = 0.9
    /// Bars narrower than this part of the picture are none: 6864 by 5152 is 4:3 as well.
    private static let rounding = 0.02

    /// The middle of `data`, in the shape of its file. Long and short side are compared, because a small picture may
    /// stand upright already while the file is described lying. Whatever cannot be read comes back as it was.
    public static func withoutBars(_ data: Data, width: Int?, height: Int?) -> Data {
        guard let width, let height, width > 0, height > 0,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let cut = cut(image.width, image.height, ratio: Double(max(width, height)) / Double(min(width, height))),
              let picture = image.cropping(to: cut)
        else { return data }
        let result = NSMutableData()
        guard let target = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil) else { return data }
        var properties: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        let own = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        properties[kCGImagePropertyOrientation] = own?[kCGImagePropertyOrientation]
        CGImageDestinationAddImage(target, picture, properties as CFDictionary)
        return CGImageDestinationFinalize(target) ? result as Data : data
    }

    /// Nil when there is nothing to cut off. Rounded inwards: a dark line at the edge would be all that remains to be seen.
    static func cut(_ width: Int, _ height: Int, ratio: Double) -> CGRect? {
        let (long, short) = (Double(max(width, height)), Double(min(width, height)))
        let newLong = min(long, (short * ratio).rounded(.down))
        let newShort = min(short, (long / ratio).rounded(.down))
        guard (long - newLong) / long >= rounding || (short - newShort) / short >= rounding else { return nil }
        let size = width >= height ? CGSize(width: newLong, height: newShort) : CGSize(width: newShort, height: newLong)
        return CGRect(
            x: ((Double(width) - size.width) / 2).rounded(.up),
            y: ((Double(height) - size.height) / 2).rounded(.up),
            width: size.width, height: size.height
        )
    }
}
