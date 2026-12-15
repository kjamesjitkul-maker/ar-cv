// Makes the printable AR sheet, and the images the app needs, from page 1 of the CV.
//
//   npm run sheet                                  (macOS only; reads private/cv.pdf)
//   swift tools/sheet/make-sheet.swift other.pdf   (any other PDF)
//
// The sheet is the CV page, blurred so only its outline shows, with a big QR code in
// the middle and bold shapes joined by lines (a "constellation") spread over the page.
// The shapes are there for the camera. MindAR finds the page by its detail, then
// follows it using a copy of the page only 128 px wide, so it needs bold, varied,
// non-repeating shapes about 5 to 15 mm across all over the sheet.
//
// Writes:
//   private/ar-sheet.pdf          the sheet to print: A4, at 100% (git-ignored)
//   private/ar-sheet-preview.png  a preview to look at (git-ignored)
//   src/assets/sheet/sheet.png    the tracking image, exactly what is printed
//   src/assets/sheet/paper.jpg    the same picture, as a texture for the no-camera view
// Then it checks the QR code still decodes. After this, rebuild the tracking target
// as described in docs/make-target.md, and reprint.

import CoreGraphics
import CoreImage
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// MARK: Settings

let siteURL = "https://kjamesjitkul-maker.github.io/ar-cv/"
let labelText = "Scan with your phone camera"
let seed: UInt64 = 20_261_215     // change it to get a different constellation
let blurPt: CGFloat = 10          // blur of the CV (Gaussian sigma, in points)
let fade: CGFloat = 0.22          // fade of the blurred CV towards white, 0 to 1
let qrMM: CGFloat = 100           // QR code width, without its white margin
let marginMM = 9.0                // keep shapes this far from the paper's edge
let spacingMM = 17.5             // smallest distance between two shapes
let targetWidthPx = 1000          // width of the tracking image

// MARK: Helpers

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("make-sheet: " + message + "\n").utf8))
    exit(1)
}

let mm: CGFloat = 72 / 25.4
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let ciContext = CIContext(options: [.workingColorSpace: srgb, .outputColorSpace: srgb])

func bitmap(_ w: Int, _ h: Int) -> CGContext {
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { fail("cannot make a \(w)x\(h) bitmap") }
    c.setFillColor(CGColor(gray: 1, alpha: 1))
    c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.interpolationQuality = .high
    return c
}

func render(_ page: CGPDFPage, box: CGPDFBox, widthPx: Int) -> CGImage {
    let rect = page.getBoxRect(box)
    let turned = page.rotationAngle % 180 != 0
    let size = turned ? CGSize(width: rect.height, height: rect.width) : rect.size
    let s = CGFloat(widthPx) / size.width
    let c = bitmap(widthPx, Int((size.height * s).rounded()))
    c.scaleBy(x: s, y: s)
    c.concatenate(page.getDrawingTransform(box, rect: CGRect(origin: .zero, size: size), rotate: 0, preserveAspectRatio: true))
    c.drawPDFPage(page)
    guard let image = c.makeImage() else { fail("render failed") }
    return image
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

/// SplitMix64: a small seeded random generator, so the same seed always gives the same sheet.
struct Random {
    var state: UInt64
    mutating func next() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return Double((z ^ (z >> 31)) >> 11) / Double(UInt64(1) << 53)
    }
    mutating func between(_ low: Double, _ high: Double) -> Double { low + (high - low) * next() }
}

// MARK: 1. Open the CV

let cvPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "private/cv.pdf"
guard let cvDoc = CGPDFDocument(URL(fileURLWithPath: cvPath) as CFURL), let cvPage = cvDoc.page(at: 1)
else { fail("cannot open \(cvPath). Put your CV there, or pass its path.") }
let cvBox = cvPage.getBoxRect(.cropBox)
let pageSize = cvPage.rotationAngle % 180 != 0 ? CGSize(width: cvBox.height, height: cvBox.width) : cvBox.size
let pageW = Double(pageSize.width / mm), pageH = Double(pageSize.height / mm)
print(String(format: "CV: %@, page 1 of %d, %.0f x %.0f mm", cvPath, cvDoc.numberOfPages, pageW, pageH))

// MARK: 2. The QR code (error correction H) as a grid of modules

guard let qrFilter = CIFilter(name: "CIQRCodeGenerator") else { fail("no QR generator") }
qrFilter.setValue(Data(siteURL.utf8), forKey: "inputMessage")
qrFilter.setValue("H", forKey: "inputCorrectionLevel")
guard let qrImage = qrFilter.outputImage, let qrCG = ciContext.createCGImage(qrImage, from: qrImage.extent.integral)
else { fail("QR code failed") }
let qrBitmap = bitmap(qrCG.width, qrCG.height)
qrBitmap.draw(qrCG, in: CGRect(x: 0, y: 0, width: qrCG.width, height: qrCG.height))
let qrPixels = qrBitmap.data!.assumingMemoryBound(to: UInt8.self)
func qrDark(_ x: Int, _ y: Int) -> Bool { qrPixels[y * qrBitmap.bytesPerRow + x * 4] < 128 }  // y from the top
var qx0 = qrCG.width, qy0 = qrCG.height, qx1 = -1, qy1 = -1
for y in 0..<qrCG.height { for x in 0..<qrCG.width where qrDark(x, y) {
    qx0 = min(qx0, x); qx1 = max(qx1, x); qy0 = min(qy0, y); qy1 = max(qy1, y)
} }
let n = qx1 - qx0 + 1
guard n == qy1 - qy0 + 1, n >= 21, (n - 17) % 4 == 0 else { fail("unexpected QR grid") }
let modules = (0..<n).map { r in (0..<n).map { c in qrDark(qx0 + c, qy0 + r) } }
func finderOK(_ r0: Int, _ c0: Int) -> Bool {
    for i in 0..<7 { for j in 0..<7 where modules[r0 + i][c0 + j] != (max(abs(i - 3), abs(j - 3)) != 2) { return false } }
    return true
}
guard finderOK(0, 0), finderOK(0, n - 7), finderOK(n - 7, 0) else { fail("QR finder patterns not found") }

// MARK: 3. Layout, in points (PDF space: origin bottom-left, y up)

let module = qrMM * mm / CGFloat(n)
let quiet = 4 * module
let qrSide = CGFloat(n) * module
let cardW = qrSide + 2 * quiet
let cardH = qrSide + 2 * quiet + 16.5 * mm
let card = CGRect(x: (pageSize.width - cardW) / 2, y: (pageSize.height - cardH) / 2, width: cardW, height: cardH)
let corner = 5 * mm

// MARK: 4. The constellation, in millimetres (same orientation as the PDF)

struct Node { var x, y: Double; var kind: Int; var r: Double; var a: Double; var b: Double }
let cardMM = CGRect(x: card.minX / mm, y: card.minY / mm, width: card.width / mm, height: card.height / mm)
let keepOut = cardMM.insetBy(dx: -7, dy: -7)
var random = Random(state: seed)

func allowed(_ x: Double, _ y: Double) -> Bool {
    x > marginMM + 3 && x < pageW - marginMM - 3 && y > marginMM + 3 && y < pageH - marginMM - 3
        && !keepOut.contains(CGPoint(x: x, y: y))
}

// Poisson-disc sampling (Bridson): evenly spread points, none closer than spacingMM.
func spreadPoints() -> [(Double, Double)] {
    let r = spacingMM, cell = r / 2.0.squareRoot()
    let gw = Int((pageW / cell).rounded(.up)), gh = Int((pageH / cell).rounded(.up))
    var grid = [Int](repeating: -1, count: gw * gh)
    var points: [(Double, Double)] = []
    var active: [Int] = []
    func fits(_ x: Double, _ y: Double) -> Bool {
        guard x >= 0, y >= 0, x < pageW, y < pageH, allowed(x, y) else { return false }
        let gx = Int(x / cell), gy = Int(y / cell)
        for yy in max(0, gy - 2)...min(gh - 1, gy + 2) {
            for xx in max(0, gx - 2)...min(gw - 1, gx + 2) {
                let i = grid[xx + yy * gw]
                if i >= 0, pow(points[i].0 - x, 2) + pow(points[i].1 - y, 2) < r * r { return false }
            }
        }
        return true
    }
    func add(_ x: Double, _ y: Double) {
        points.append((x, y))
        grid[Int(x / cell) + Int(y / cell) * gw] = points.count - 1
        active.append(points.count - 1)
    }
    while points.isEmpty {
        let x = random.next() * pageW, y = random.next() * pageH
        if fits(x, y) { add(x, y) }
    }
    while !active.isEmpty {
        let pick = Int(random.next() * Double(active.count))
        let (px, py) = points[active[pick]]
        var placed = false
        for _ in 0..<30 {
            let angle = random.next() * 2 * Double.pi, distance = r * (1 + random.next() * 0.9)
            let x = px + cos(angle) * distance, y = py + sin(angle) * distance
            if fits(x, y) { add(x, y); placed = true; break }
        }
        if !placed { active.remove(at: pick) }
    }
    return points
}

// Shape kinds: 0 dot, 1 ring, 2 ring with a centre dot, 3 big disc, 4 dot with a halo, 5 diamond.
// r is the outer radius in mm; a and b are the stroke width or inner size.
func makeNode(_ x: Double, _ y: Double) -> Node {
    let roll = random.next()
    switch roll {
    case ..<0.30: return Node(x: x, y: y, kind: 0, r: random.between(1.8, 2.8), a: 0, b: 0)
    case ..<0.52: return Node(x: x, y: y, kind: 1, r: random.between(3.2, 5.2), a: random.between(1.0, 1.4), b: 0)
    case ..<0.68: return Node(x: x, y: y, kind: 2, r: random.between(4.2, 6.2), a: random.between(0.9, 1.2), b: random.between(1.3, 1.9))
    case ..<0.80: return Node(x: x, y: y, kind: 3, r: random.between(3.4, 4.8), a: 0, b: 0)
    case ..<0.90: return Node(x: x, y: y, kind: 4, r: random.between(4.0, 5.0), a: 0.6, b: random.between(2.0, 2.6))
    default: return Node(x: x, y: y, kind: 5, r: random.between(3.2, 4.6), a: random.next() * Double.pi / 2, b: 0)
    }
}

let nodes = spreadPoints().map { makeNode($0.0, $0.1) }

func distance(_ p: Node, _ q: Node) -> Double { ((p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y)).squareRoot() }
func distanceToSegment(_ px: Double, _ py: Double, _ a: Node, _ b: Node) -> Double {
    let dx = b.x - a.x, dy = b.y - a.y
    let t = max(0, min(1, ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy)))
    return ((px - a.x - t * dx) * (px - a.x - t * dx) + (py - a.y - t * dy) * (py - a.y - t * dy)).squareRoot()
}
func segmentHitsCard(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double) -> Bool {
    let zone = cardMM.insetBy(dx: -2, dy: -2)
    for i in 0...40 {
        let t = Double(i) / 40
        if zone.contains(CGPoint(x: ax + (bx - ax) * t, y: ay + (by - ay) * t)) { return true }
    }
    return false
}

// Lines: a Gabriel graph (no other shape inside the circle whose diameter is the line),
// which joins near neighbours without crossings, minus long lines and lines over the card.
var edges: [(Int, Int)] = []
for i in 0..<nodes.count {
    for j in (i + 1)..<nodes.count {
        let p = nodes[i], q = nodes[j]
        let length = distance(p, q)
        guard length < 42 else { continue }
        let mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, half = length / 2
        var clear = true
        for k in 0..<nodes.count where k != i && k != j {
            let o = nodes[k]
            if ((o.x - mx) * (o.x - mx) + (o.y - my) * (o.y - my)).squareRoot() < half
                || distanceToSegment(o.x, o.y, p, q) < o.r + 1.2 { clear = false; break }
        }
        if clear, !segmentHitsCard(p.x, p.y, q.x, q.y), random.next() < 0.82 { edges.append((i, j)) }
    }
}

// Stems: some shapes close to the card get a line running into it, as if the map grows out of the QR code.
var stems: [(Int, Double, Double)] = []
for (i, node) in nodes.enumerated() {
    let cx = min(max(node.x, Double(cardMM.minX)), Double(cardMM.maxX))
    let cy = min(max(node.y, Double(cardMM.minY)), Double(cardMM.maxY))
    let gap = ((node.x - cx) * (node.x - cx) + (node.y - cy) * (node.y - cy)).squareRoot()
    if gap < 17, random.next() < 0.7 { stems.append((i, cx, cy)) }
}

// MARK: 5. Background: the CV page, blurred and faded, with a soft white clearing behind the card

let bgScale: CGFloat = 150 / 72
let sharp = render(cvPage, box: .cropBox, widthPx: Int((pageSize.width * bgScale).rounded()))
let source = CIImage(cgImage: sharp)
let softPage = source.clampedToExtent()
    .applyingGaussianBlur(sigma: Double(blurPt * bgScale))
    .applyingFilter("CIColorMatrix", parameters: [
        "inputRVector": CIVector(x: 1 - fade, y: 0, z: 0, w: 0),
        "inputGVector": CIVector(x: 0, y: 1 - fade, z: 0, w: 0),
        "inputBVector": CIVector(x: 0, y: 0, z: 1 - fade, w: 0),
        "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 1),
        "inputBiasVector": CIVector(x: fade, y: fade, z: fade, w: 0),
    ])
    .cropped(to: source.extent)
let feather = 2 * mm * bgScale
guard let rounded = CIFilter(name: "CIRoundedRectangleGenerator") else { fail("no rounded rectangle generator") }
rounded.setValue(CIVector(cgRect: card.applying(CGAffineTransform(scaleX: bgScale, y: bgScale)).insetBy(dx: -3 * feather, dy: -3 * feather)), forKey: "inputExtent")
rounded.setValue(corner * bgScale + 3 * feather, forKey: "inputRadius")
rounded.setValue(CIColor.white, forKey: "inputColor")
guard let clearing = rounded.outputImage?.applyingGaussianBlur(sigma: Double(feather)),
      let background = ciContext.createCGImage(clearing.composited(over: softPage).cropped(to: source.extent), from: source.extent)
else { fail("background failed") }

// MARK: 6. Draw the sheet

try? FileManager.default.createDirectory(atPath: "private", withIntermediateDirectories: true)
var media = CGRect(origin: .zero, size: pageSize)
guard let pdf = CGContext(URL(fileURLWithPath: "private/ar-sheet.pdf") as CFURL, mediaBox: &media,
                          [kCGPDFContextTitle: "AR CV sheet"] as CFDictionary)
else { fail("cannot write private/ar-sheet.pdf") }
pdf.beginPDFPage(nil)
pdf.interpolationQuality = .high
pdf.draw(background, in: media)

let ink = CGColor(gray: 0, alpha: 1)
func pt(_ v: Double) -> CGFloat { CGFloat(v) * mm }

// Corner brackets
pdf.setStrokeColor(ink)
pdf.setLineWidth(pt(0.9))
pdf.setLineCap(.square)
let arm = 14.0, inset = marginMM
for (cx, cy, sx, sy) in [(inset, inset, 1.0, 1.0), (pageW - inset, inset, -1.0, 1.0),
                         (inset, pageH - inset, 1.0, -1.0), (pageW - inset, pageH - inset, -1.0, -1.0)] {
    pdf.move(to: CGPoint(x: pt(cx + sx * arm), y: pt(cy)))
    pdf.addLine(to: CGPoint(x: pt(cx), y: pt(cy)))
    pdf.addLine(to: CGPoint(x: pt(cx), y: pt(cy + sy * arm)))
}
pdf.strokePath()

// Lines between shapes, stopping just short of each shape
pdf.setLineCap(.round)
pdf.setLineWidth(pt(0.55))
for (i, j) in edges {
    let p = nodes[i], q = nodes[j]
    let length = distance(p, q), ux = (q.x - p.x) / length, uy = (q.y - p.y) / length
    let start = p.r + 1.1, end = length - q.r - 1.1
    guard end > start + 1 else { continue }
    pdf.move(to: CGPoint(x: pt(p.x + ux * start), y: pt(p.y + uy * start)))
    pdf.addLine(to: CGPoint(x: pt(p.x + ux * end), y: pt(p.y + uy * end)))
}
for (i, cx, cy) in stems {
    let p = nodes[i]
    let length = ((cx - p.x) * (cx - p.x) + (cy - p.y) * (cy - p.y)).squareRoot()
    guard length > p.r + 1.1 + 4.5 + 3 else { continue }  // at least 3 mm of visible line
    let ux = (cx - p.x) / length, uy = (cy - p.y) / length
    pdf.move(to: CGPoint(x: pt(p.x + ux * (p.r + 1.1)), y: pt(p.y + uy * (p.r + 1.1))))
    pdf.addLine(to: CGPoint(x: pt(cx - ux * 4.5), y: pt(cy - uy * 4.5)))
}
pdf.strokePath()
// A small dot where each stem meets the card, so it reads as a connection, not a loose end
pdf.setFillColor(ink)
for (i, cx, cy) in stems {
    let p = nodes[i]
    let length = ((cx - p.x) * (cx - p.x) + (cy - p.y) * (cy - p.y)).squareRoot()
    guard length > p.r + 1.1 + 4.5 + 3 else { continue }  // at least 3 mm of visible line
    let ex = cx - (cx - p.x) / length * 4.5, ey = cy - (cy - p.y) / length * 4.5
    pdf.fillEllipse(in: CGRect(x: pt(ex - 1.1), y: pt(ey - 1.1), width: pt(2.2), height: pt(2.2)))
}

// The shapes
pdf.setFillColor(ink)
for node in nodes {
    let c = CGPoint(x: pt(node.x), y: pt(node.y))
    func circle(_ r: Double) -> CGRect { CGRect(x: c.x - pt(r), y: c.y - pt(r), width: pt(2 * r), height: pt(2 * r)) }
    switch node.kind {
    case 0, 3:
        pdf.fillEllipse(in: circle(node.r))
    case 1:
        pdf.setLineWidth(pt(node.a)); pdf.strokeEllipse(in: circle(node.r - node.a / 2))
    case 2:
        pdf.setLineWidth(pt(node.a)); pdf.strokeEllipse(in: circle(node.r - node.a / 2))
        pdf.fillEllipse(in: circle(node.b))
    case 4:
        pdf.fillEllipse(in: circle(node.b))
        pdf.setLineWidth(pt(node.a)); pdf.strokeEllipse(in: circle(node.r - node.a / 2))
    default:
        pdf.saveGState()
        pdf.translateBy(x: c.x, y: c.y)
        pdf.rotate(by: CGFloat(node.a))
        let side = pt(node.r * 1.25)
        pdf.fill(CGRect(x: -side / 2, y: -side / 2, width: side, height: side))
        pdf.restoreGState()
    }
}

// The white card, the QR code and its label
pdf.addPath(CGPath(roundedRect: card, cornerWidth: corner, cornerHeight: corner, transform: nil))
pdf.setFillColor(CGColor(gray: 1, alpha: 1))
pdf.fillPath()

let qrX = card.minX + quiet, qrTop = card.maxY - quiet
let qrPath = CGMutablePath()
for row in 0..<n {
    var col = 0
    while col < n {
        guard modules[row][col] else { col += 1; continue }
        var end = col
        while end + 1 < n && modules[row][end + 1] { end += 1 }
        qrPath.addRect(CGRect(x: qrX + CGFloat(col) * module, y: qrTop - CGFloat(row + 1) * module,
                              width: CGFloat(end - col + 1) * module, height: module))
        col = end + 1
    }
}
pdf.addPath(qrPath)
pdf.setFillColor(ink)
pdf.fillPath()

func drawCentered(_ text: String, _ font: CTFont, _ gray: CGFloat, baseline: CGFloat) {
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: gray, alpha: 1),
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes) as CFAttributedString)
    let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    pdf.textMatrix = .identity
    pdf.textPosition = CGPoint(x: card.midX - width / 2, y: baseline)
    CTLineDraw(line, pdf)
}
let labelBaseline = qrTop - qrSide - quiet - 4.6 * mm
drawCentered(labelText, CTFontCreateUIFontForLanguage(.emphasizedSystem, 16, nil)!, 0.11, baseline: labelBaseline)
let shownURL = siteURL.replacingOccurrences(of: "https://", with: "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
drawCentered(shownURL, CTFontCreateUIFontForLanguage(.system, 10, nil)!, 0.40, baseline: labelBaseline - 6.2 * mm)

pdf.setURL(URL(string: siteURL)! as CFURL, for: card)
pdf.endPDFPage()
pdf.closePDF()
print("sheet: \(nodes.count) shapes, \(edges.count) lines, \(stems.count) stems; QR \(Int(qrMM)) mm, version \((n - 17) / 4), error correction H")

// MARK: 7. Images for the app, rendered from the finished PDF so they match the print exactly

guard let sheetDoc = CGPDFDocument(URL(fileURLWithPath: "private/ar-sheet.pdf") as CFURL), let sheetPage = sheetDoc.page(at: 1)
else { fail("cannot reopen private/ar-sheet.pdf") }
let target = render(sheetPage, box: .mediaBox, widthPx: targetWidthPx)
write(target, to: "src/assets/sheet/sheet.png", type: .png)
write(target, to: "src/assets/sheet/paper.jpg", type: .jpeg, quality: 0.82)
write(render(sheetPage, box: .mediaBox, widthPx: 910), to: "private/ar-sheet-preview.png", type: .png)
print("wrote private/ar-sheet.pdf, private/ar-sheet-preview.png, src/assets/sheet/sheet.png (\(target.width)x\(target.height)), src/assets/sheet/paper.jpg")

// MARK: 8. Check the QR code still decodes, as a phone would see it

func decode(_ image: CGImage) -> [String] {
    let request = VNDetectBarcodesRequest()
    request.symbologies = [.qr]
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { $0.payloadStringValue }
}
func blurred(_ image: CGImage, _ sigma: Double) -> CGImage {
    let i = CIImage(cgImage: image)
    return ciContext.createCGImage(i.clampedToExtent().applyingGaussianBlur(sigma: sigma).cropped(to: i.extent), from: i.extent)!
}
var allDecoded = true
for (name, image) in [("sharp", render(sheetPage, box: .mediaBox, widthPx: 1240)),
                      ("small", render(sheetPage, box: .mediaBox, widthPx: 300)),
                      ("out of focus", blurred(render(sheetPage, box: .mediaBox, widthPx: 600), 2))] {
    let found = decode(image)
    let ok = found == [siteURL]
    allDecoded = allDecoded && ok
    print("QR check, \(name): \(ok ? "decodes to \(siteURL)" : "FAILED, got \(found)")")
}
if !allDecoded { fail("the QR code did not decode in every check") }
