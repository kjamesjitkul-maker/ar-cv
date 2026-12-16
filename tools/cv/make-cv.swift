// Makes the pictures the 3D CV needs from page 1 of the real CV, with the phone number and the
// email address blanked out (James, 16 Dec 2026: everything else on the CV may be public).
//
//   npm run cv                              (macOS only; reads private/cv.pdf)
//   swift tools/cv/make-cv.swift other.pdf  (any other PDF)
//
// The reader points the phone at the real CV, on paper or on a laptop screen, so the CV page itself
// is the tracking target. The 3D copy is cut from a sharp picture of the same page, along the boxes
// in tools/cv/regions.json.
//
// Writes:
//   src/assets/cv/page.png       the page, 2048 px wide: the 3D copy is cut from it (public)
//   src/assets/cv/layout.json    each part's box on that picture, shrunk to its ink (public)
//   src/assets/sheet/sheet.png   the tracking image, 1000 px wide (public)
//   src/assets/sheet/paper.png   the same picture, the paper in the no-camera view (public)
//   private/cv-layout.png        the boxes drawn over the page, to check them (git-ignored)
// Before writing anything, it reads the pictures back with text recognition and stops if a phone
// number or an email address can still be read. After this, rebuild the tracking target
// (docs/make-target.md).

import CoreGraphics
import CoreText
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers
import Vision

// MARK: Settings

let pageWidthPx = 2048        // the picture the 3D copy is cut from
let targetWidthPx = 1000      // the tracking image
let paddingMM: CGFloat = 1.4  // white space kept round each part's ink
let hidePaddingPt: CGFloat = 1.5

// MARK: Helpers

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("make-cv: " + message + "\n").utf8))
    exit(1)
}

let mm: CGFloat = 72 / 25.4
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

func bitmap(_ w: Int, _ h: Int) -> CGContext {
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { fail("cannot make a \(w)x\(h) bitmap") }
    c.setFillColor(CGColor(gray: 1, alpha: 1))
    c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.interpolationQuality = .high
    return c
}

func write(_ image: CGImage, to path: String, type: UTType, quality: Double? = nil) {
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else { fail("cannot write \(path)") }
    var options: [CFString: Any] = [:]
    if let quality { options[kCGImageDestinationLossyCompressionQuality] = quality }
    CGImageDestinationAddImage(dest, image, options as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { fail("cannot write \(path)") }
}

/// Writes the picture as a PNG with a small palette: 48 greys plus the 16 most common colours. Text
/// stays sharp, the coloured logos keep their colour, and the file is a third of a good JPEG's size.
func writePalettePNG(_ c: CGContext, to path: String, greys: Int = 48, colours: Int = 16) {
    let w = c.width, h = c.height, stride = c.bytesPerRow
    let src = c.data!.assumingMemoryBound(to: UInt8.self)
    func isGrey(_ r: Int, _ g: Int, _ b: Int) -> Bool { max(r, g, b) - min(r, g, b) < 18 }
    // The most common colours, counted in 32 steps per channel.
    var counts = [Int](repeating: 0, count: 32_768)
    var sums = [Int](repeating: 0, count: 32_768 * 3)
    for y in 0..<h { for x in 0..<w {
        let i = y * stride + x * 4
        let r = Int(src[i]), g = Int(src[i + 1]), b = Int(src[i + 2])
        guard !isGrey(r, g, b) else { continue }
        let k = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)
        counts[k] += 1
        sums[k * 3] += r; sums[k * 3 + 1] += g; sums[k * 3 + 2] += b
    } }
    var palette: [[Int]] = (0..<greys).map { let v = Int((Double($0) * 255 / Double(greys - 1)).rounded()); return [v, v, v] }
    for k in counts.indices.filter({ counts[$0] > 0 }).sorted(by: { counts[$0] > counts[$1] }).prefix(colours) {
        palette.append([sums[k * 3] / counts[k], sums[k * 3 + 1] / counts[k], sums[k * 3 + 2] / counts[k]])
    }
    var indices = [UInt8](repeating: 0, count: w * h)
    var nearest: [Int: UInt8] = [:]
    for y in 0..<h { for x in 0..<w {
        let i = y * stride + x * 4
        let r = Int(src[i]), g = Int(src[i + 1]), b = Int(src[i + 2])
        if isGrey(r, g, b) {
            let l = (r * 54 + g * 183 + b * 19) >> 8
            indices[y * w + x] = UInt8((Double(l) * Double(greys - 1) / 255).rounded())
            continue
        }
        let key = r << 16 | g << 8 | b
        if let found = nearest[key] { indices[y * w + x] = found; continue }
        var best = 0, bestDistance = Int.max
        for (j, p) in palette.enumerated() {
            let d = (p[0] - r) * (p[0] - r) + (p[1] - g) * (p[1] - g) + (p[2] - b) * (p[2] - b)
            if d < bestDistance { bestDistance = d; best = j }
        }
        nearest[key] = UInt8(best)
        indices[y * w + x] = UInt8(best)
    } }
    let table = palette.flatMap { $0.map { UInt8($0) } }
    guard let space = CGColorSpace(indexedBaseSpace: srgb, last: palette.count - 1, colorTable: table),
          let provider = CGDataProvider(data: Data(indices) as CFData),
          let image = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: space,
                              bitmapInfo: CGBitmapInfo(rawValue: 0), provider: provider, decode: nil,
                              shouldInterpolate: false, intent: .defaultIntent)
    else { fail("cannot make the palette picture for \(path)") }
    write(image, to: path, type: .png)
}

func fileSize(_ path: String) -> String {
    let bytes = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0
    return String(format: "%.0f kB", Double(bytes) / 1000)
}

// MARK: 1. Open the CV

let cvPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "private/cv.pdf"
guard let doc = PDFDocument(url: URL(fileURLWithPath: cvPath)), let page = doc.page(at: 0)
else { fail("cannot open \(cvPath). Put your CV there, or pass its path.") }
guard page.rotation % 360 == 0 else { fail("page 1 is rotated; export the CV upright") }
let box = page.bounds(for: .mediaBox)
let pageMM = CGSize(width: box.width / mm, height: box.height / mm)
print(String(format: "CV: %@, page 1 of %d, %.0f x %.0f mm", cvPath, doc.pageCount, pageMM.width, pageMM.height))

// MARK: 2. Find the phone number and the email address in the page's text

let text = page.string ?? ""
let whole = NSRange(location: 0, length: (text as NSString).length)
let phonePattern = try! NSRegularExpression(pattern: #"(?:\+|\b00)?\d[\d  ().\-]{6,}\d"#)
let emailPattern = try! NSRegularExpression(pattern: #"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}"#)
let yearRange = try! NSRegularExpression(pattern: #"^\d{4}\s*[-–]\s*\d{4}$"#)

func isPhoneNumber(_ s: String) -> Bool {
    let digits = s.filter(\.isNumber).count
    let range = NSRange(location: 0, length: (s as NSString).length)
    if yearRange.firstMatch(in: s, range: range) != nil { return false }  // "2023 - 2024" is a date, not a phone
    return digits >= 9 || (digits >= 8 && (s.hasPrefix("+") || s.hasPrefix("00")))
}

func phoneMatches(in s: String) -> [NSRange] {
    phonePattern.matches(in: s, range: NSRange(location: 0, length: (s as NSString).length))
        .map(\.range).filter { isPhoneNumber((s as NSString).substring(with: $0)) }
}

var hidden: [CGRect] = []  // in page space (PDF points, origin bottom-left)
func hide(_ range: NSRange) {
    guard let selection = page.selection(for: range) else { return }
    for line in selection.selectionsByLine() {
        hidden.append(line.bounds(for: page).insetBy(dx: -hidePaddingPt, dy: -hidePaddingPt))
    }
}
let phones = phoneMatches(in: text)
let emails = emailPattern.matches(in: text, range: whole).map(\.range)
phones.forEach(hide)
emails.forEach(hide)
print("hidden: \(phones.count) phone number(s), \(emails.count) email address(es)")

// MARK: 3. Render the page with them blanked out

func renderPage(widthPx: Int) -> CGContext {
    let s = CGFloat(widthPx) / box.width
    let c = bitmap(widthPx, Int((box.height * s).rounded()))
    c.saveGState()
    c.scaleBy(x: s, y: s)
    page.draw(with: .mediaBox, to: c)
    c.setFillColor(CGColor(gray: 1, alpha: 1))
    for rect in hidden { c.fill(rect.offsetBy(dx: -box.minX, dy: -box.minY)) }
    c.restoreGState()
    return c
}

let big = renderPage(widthPx: pageWidthPx)
let small = renderPage(widthPx: targetWidthPx)
guard let bigImage = big.makeImage(), let smallImage = small.makeImage() else { fail("render failed") }

// MARK: 4. Shrink each part's box to its ink

struct RoughPiece: Decodable {
    let id: String
    let section: String
    let kind: String
    let label: String
    let mm: [Double]
}
struct Regions: Decodable { let pieces: [RoughPiece] }
struct Piece: Encodable {
    let id: String
    let section: String
    let kind: String
    let label: String
    /// [left, top, right, bottom] as fractions of the page's width and height, top-left origin.
    let rect: [Double]
}
struct Layout: Encodable {
    let about: String
    let aspect: Double
    let pieces: [Piece]
}

guard let regionsData = FileManager.default.contents(atPath: "tools/cv/regions.json"),
      let regions = try? JSONDecoder().decode(Regions.self, from: regionsData)
else { fail("cannot read tools/cv/regions.json") }

let w = small.width, h = small.height
let pixels = small.data!.assumingMemoryBound(to: UInt8.self)
func luma(_ x: Int, _ y: Int) -> Int {  // y from the top
    let i = y * small.bytesPerRow + x * 4
    return (Int(pixels[i]) * 54 + Int(pixels[i + 1]) * 183 + Int(pixels[i + 2]) * 19) >> 8
}
let pxPerMM = Double(w) / Double(pageMM.width)
let padPx = Int((Double(paddingMM) * pxPerMM).rounded())

var pieces: [Piece] = []
var boxes: [(Piece, CGRect)] = []  // px, top-left origin, for the check picture
for rough in regions.pieces {
    guard rough.mm.count == 4 else { fail("\(rough.id): mm needs four numbers") }
    let x0 = max(0, Int(rough.mm[0] * pxPerMM)), y0 = max(0, Int(rough.mm[1] * pxPerMM))
    let x1 = min(w, Int(rough.mm[2] * pxPerMM)), y1 = min(h, Int(rough.mm[3] * pxPerMM))
    // The photo's light parts (the sky) are not ink, so it counts anything that is not white.
    let threshold = rough.kind == "photo" ? 247 : 190
    var minX = Int.max, minY = Int.max, maxX = -1, maxY = -1
    for y in y0..<y1 { for x in x0..<x1 where luma(x, y) < threshold {
        minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
    } }
    guard maxX >= 0 else { fail("\(rough.id): no ink inside its box; check tools/cv/regions.json") }
    let px = CGRect(x: max(0, minX - padPx), y: max(0, minY - padPx),
                    width: min(w, maxX + 1 + padPx) - max(0, minX - padPx),
                    height: min(h, maxY + 1 + padPx) - max(0, minY - padPx))
    let round4 = { (v: Double) in (v * 10_000).rounded() / 10_000 }
    let piece = Piece(id: rough.id, section: rough.section, kind: rough.kind, label: rough.label,
                      rect: [round4(px.minX / Double(w)), round4(px.minY / Double(h)),
                             round4(px.maxX / Double(w)), round4(px.maxY / Double(h))])
    pieces.append(piece)
    boxes.append((piece, px))
}

// MARK: 5. Check, before writing anything: no phone number or email address can be read

func readText(_ image: CGImage) -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}
var leaks = 0
var linesRead = 0
for (name, image) in [("page.png", bigImage), ("sheet.png", smallImage)] {
    let lines = readText(image)
    linesRead += lines.count
    for line in lines {
        let squeezed = line.replacingOccurrences(of: " ", with: "")
        let range = NSRange(location: 0, length: (line as NSString).length)
        let squeezedRange = NSRange(location: 0, length: (squeezed as NSString).length)
        if !phoneMatches(in: line).isEmpty || emailPattern.firstMatch(in: line, range: range) != nil
            || emailPattern.firstMatch(in: squeezed, range: squeezedRange) != nil {
            leaks += 1
            print("check FAILED: \(name) still shows a phone number or email address")
        }
    }
}
guard linesRead > 20 else { fail("text recognition read only \(linesRead) lines, so the check proves nothing") }
if leaks > 0 { fail("a phone number or email address is still readable, so nothing was written") }
print("check: text recognition read \(linesRead) lines in the public pictures; no phone number or email address")

// MARK: 6. Write the pictures and the layout

writePalettePNG(big, to: "src/assets/cv/page.png")
write(smallImage, to: "src/assets/sheet/sheet.png", type: .png)
writePalettePNG(small, to: "src/assets/sheet/paper.png")

let layout = Layout(
    about: "Made by tools/cv/make-cv.swift from tools/cv/regions.json. Do not edit by hand: change regions.json and run npm run cv.",
    aspect: (Double(box.height / box.width) * 10_000).rounded() / 10_000,
    pieces: pieces)
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
guard let layoutData = try? encoder.encode(layout) else { fail("cannot encode the layout") }
FileManager.default.createFile(atPath: "src/assets/cv/layout.json", contents: layoutData + Data("\n".utf8))
print("wrote src/assets/cv/page.png (\(bigImage.width)x\(bigImage.height), \(fileSize("src/assets/cv/page.png"))), src/assets/cv/layout.json (\(pieces.count) parts)")
print("wrote src/assets/sheet/sheet.png (\(smallImage.width)x\(smallImage.height), \(fileSize("src/assets/sheet/sheet.png"))), src/assets/sheet/paper.png (\(fileSize("src/assets/sheet/paper.png")))")

// The check picture: every box over the page, coloured by kind, with its id.
let check = bitmap(w, h)
check.draw(smallImage, in: CGRect(x: 0, y: 0, width: w, height: h))
let colours: [String: CGColor] = [
    "photo": CGColor(red: 0.1, green: 0.7, blue: 0.3, alpha: 1), "name": CGColor(red: 0.1, green: 0.7, blue: 0.3, alpha: 1),
    "title": CGColor(red: 0.1, green: 0.7, blue: 0.3, alpha: 1), "heading": CGColor(red: 0.1, green: 0.4, blue: 1, alpha: 1),
    "block": CGColor(red: 1, green: 0.2, blue: 0.4, alpha: 1),
]
let labelFont = CTFontCreateUIFontForLanguage(.emphasizedSystem, 11, nil)!
for (piece, rect) in boxes {
    let flipped = CGRect(x: rect.minX, y: CGFloat(h) - rect.maxY, width: rect.width, height: rect.height)
    let colour = colours[piece.kind] ?? CGColor(gray: 0, alpha: 1)
    check.setStrokeColor(colour)
    check.setLineWidth(2)
    check.stroke(flipped.insetBy(dx: 1, dy: 1))
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): labelFont,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): colour,
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: piece.id, attributes: attributes) as CFAttributedString)
    check.textMatrix = .identity
    check.textPosition = CGPoint(x: flipped.minX + 4, y: flipped.maxY - 13)
    CTLineDraw(line, check)
}
write(check.makeImage()!, to: "private/cv-layout.png", type: .png)
print("wrote private/cv-layout.png: check the boxes there")
