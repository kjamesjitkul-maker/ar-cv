// Puts the QR code that opens the AR CV onto James's CV, in place of the "REFERENCE / Available upon
// request" block at the bottom right (James's choice, 17 Dec 2026), with the label from the brief:
// "Scan with your phone camera".
//
//   npm run qr        (swift tools/cv/add-qr.swift private/cv-original.pdf private/cv.pdf)
//
// private/cv-original.pdf is the CV as exported from Word; private/cv.pdf is the one to send out, and
// the one npm run cv makes the pictures and the tracking target from (docs/make-target.md).
//
// The page is copied as it is, so its text stays text and its two links stay links; the REFERENCE block is
// covered with white (its words stay in the file, hidden, as Word wrote them). The QR code is drawn as
// sharp vector squares. Nothing is written if the CV has no single REFERENCE block, if the code or its
// label would touch the CV's own text, or if the finished page's code does not read back as the address.

import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import CoreText
import Foundation
import PDFKit

let address = "https://kjamesjitkul-maker.github.io/ar-cv/"
let label = "Scan with your phone camera"
let mm = 72.0 / 25.4
/** The code's side, and where it sits: its right edge on the CV's right text edge (where the old rule ended),
    its top this far above where the REFERENCE heading's top was. The last line of text above ends 2.3 mm
    above the code, and its bottom stays 5 mm from the paper's edge, inside what a printer can print: so
    16 mm, not the 2 cm first planned (33 modules of 0.48 mm). */
let qrSide = 16.0 * mm
let qrRight = 202.7 * mm
let qrAboveHeading = 3.4 * mm
/** Space between the label and the code. */
let labelGap = 4.0 * mm
let labelFont = "Rockwell" // a slab serif close to the CV's own type; Charter if it is missing
let labelSize: CGFloat = 11

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("add-qr: \(message)\n".utf8))
  exit(1)
}

let args = CommandLine.arguments
guard args.count == 3 else { fail("usage: swift tools/cv/add-qr.swift <cv-original.pdf> <cv.pdf>") }
let input = URL(fileURLWithPath: args[1])
let output = URL(fileURLWithPath: args[2])
guard input.standardizedFileURL != output.standardizedFileURL else { fail("write to another file than the original") }
guard let original = PDFDocument(url: input), original.pageCount == 1, let page = original.page(at: 0), let cgPage = page.pageRef
else { fail("cannot read a one-page PDF at \(args[1])") }
let box = page.bounds(for: .mediaBox)

func only(_ text: String) -> CGRect {
  let found = original.findString(text, withOptions: [])
  guard found.count == 1 else { fail("expected one \"\(text)\" on the CV, found \(found.count)") }
  return found[0].bounds(for: page)
}
let heading = only("REFERENCE")
let note = only("Available upon request")

// The block to cover: the right column's width, from just above the heading to just below the note; the
// heading's rule lies between the two.
let coverTop = heading.maxY + 1.2 * mm
let coverBottom = note.minY - 1.2 * mm
let cover = CGRect(x: 72 * mm, y: coverBottom, width: (208 - 72) * mm, height: coverTop - coverBottom)

// The code (PDF y grows upwards).
let qrRect = CGRect(x: qrRight - qrSide, y: heading.maxY + qrAboveHeading - qrSide, width: qrSide, height: qrSide)

// The modules: CoreImage's QR generator, one pixel per module (it adds a one-module margin).
let generator = CIFilter.qrCodeGenerator()
generator.message = Data(address.utf8)
generator.correctionLevel = "M"
guard let code = generator.outputImage else { fail("cannot make the QR code") }
let side = Int(code.extent.width)
var pixels = [UInt8](repeating: 255, count: side * side)
CIContext().render(code, toBitmap: &pixels, rowBytes: side, bounds: code.extent, format: .L8, colorSpace: nil)
let modules = side - 2
let module = qrSide / CGFloat(modules)

// The label, vertically centred on the code and ending labelGap before it.
let font = CTFontCreateWithName((NSString(string: labelFont)), labelSize, nil)
let usedFont = (CTFontCopyPostScriptName(font) as String).lowercased().contains("rockwell")
  ? font : CTFontCreateWithName("Charter-Roman" as CFString, labelSize, nil)
let attributed = NSAttributedString(string: label, attributes: [
  NSAttributedString.Key(kCTFontAttributeName as String): usedFont,
  NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: 1),
])
let line = CTLineCreateWithAttributedString(attributed)
let labelWidth = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
let capHeight = CTFontGetCapHeight(usedFont)
let labelOrigin = CGPoint(x: qrRect.minX - labelGap - labelWidth, y: qrRect.midY - capHeight / 2)
let labelRect = CGRect(x: labelOrigin.x, y: labelOrigin.y - CTFontGetDescent(usedFont),
                       width: labelWidth, height: capHeight + CTFontGetDescent(usedFont) + 1)

// Nothing new may touch the CV's own ink: render the page and look inside the code's and the label's
// boxes, outside the block that gets covered. The air round them is a little more than the white that
// npm run cv keeps round each part of the page, so the code comes out as a part of its own.
func inkOutsideCover(in rect: CGRect) -> Int {
  let scale = 8.0 // pixels per point
  let width = Int(box.width * scale), height = Int(box.height * scale)
  guard let bitmap = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                               space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
  else { fail("cannot render the page") }
  bitmap.setFillColor(gray: 1, alpha: 1)
  bitmap.fill(CGRect(x: 0, y: 0, width: width, height: height))
  bitmap.scaleBy(x: scale, y: scale)
  bitmap.drawPDFPage(cgPage)
  let data = bitmap.data!.assumingMemoryBound(to: UInt8.self)
  var count = 0
  let air = rect.insetBy(dx: -1.5 * mm, dy: -1.5 * mm)
  for y in Int(air.minY * scale)..<Int(air.maxY * scale) {
    for x in Int(air.minX * scale)..<Int(air.maxX * scale) {
      let point = CGPoint(x: CGFloat(x) / scale, y: CGFloat(y) / scale)
      if cover.contains(point) { continue }
      if data[(height - 1 - y) * width + x] < 160 { count += 1 }
    }
  }
  return count
}
let clash = inkOutsideCover(in: qrRect) + inkOutsideCover(in: labelRect)
guard clash == 0 else { fail("the code or its label would touch the CV's own text (\(clash) dark pixels); move it in this file") }

// Draw: the page as it is, white over the block, the code, the label.
let drawn = output.deletingLastPathComponent().appendingPathComponent(".add-qr-\(UUID().uuidString).pdf")
var mediaBox = box
var info: [CFString: Any] = [:]
if let attributes = original.documentAttributes {
  if let author = attributes[PDFDocumentAttribute.authorAttribute] { info[kCGPDFContextAuthor] = author }
  if let creator = attributes[PDFDocumentAttribute.creatorAttribute] { info[kCGPDFContextCreator] = creator }
  if let title = attributes[PDFDocumentAttribute.titleAttribute] { info[kCGPDFContextTitle] = title }
}
guard let pdf = CGContext(drawn as CFURL, mediaBox: &mediaBox, info as CFDictionary) else { fail("cannot write \(drawn.path)") }
pdf.beginPDFPage(nil)
pdf.drawPDFPage(cgPage)
pdf.setFillColor(gray: 1, alpha: 1)
pdf.fill(cover)
pdf.setFillColor(gray: 0, alpha: 1)
for row in 0..<modules {
  var column = 0
  while column < modules {
    let dark = { (c: Int) in pixels[(row + 1) * side + c + 1] < 128 }
    guard dark(column) else { column += 1; continue }
    let start = column
    while column < modules && dark(column) { column += 1 }
    // Row 0 of the bitmap is the code's top row; PDF y grows upwards.
    pdf.addRect(CGRect(x: qrRect.minX + CGFloat(start) * module, y: qrRect.maxY - CGFloat(row + 1) * module,
                       width: CGFloat(column - start) * module, height: module))
  }
}
pdf.fillPath()
pdf.textMatrix = .identity
pdf.textPosition = labelOrigin
CTLineDraw(line, pdf)
pdf.endPDFPage()
pdf.closePDF()

// Put the links back (drawing a page copies its content, not its annotations) and keep Word's info.
guard let finished = PDFDocument(url: drawn), let newPage = finished.page(at: 0) else { fail("cannot read back \(drawn.path)") }
var links = 0
for annotation in page.annotations where annotation.type == "Link" {
  guard let url = annotation.url else { continue }
  let link = PDFAnnotation(bounds: annotation.bounds, forType: .link, withProperties: nil)
  link.url = url
  let border = PDFBorder()
  border.lineWidth = 0
  link.border = border
  newPage.addAnnotation(link)
  links += 1
}
if let attributes = original.documentAttributes { finished.documentAttributes = attributes }

// Check the result before it replaces anything: one page, the CV's text, the label, the links, and a
// code that reads back as the address.
guard finished.findString(label, withOptions: []).count == 1 else { fail("the label is not in the finished page") }
guard let image = newPage.thumbnail(of: CGSize(width: box.width * 4, height: box.height * 4), for: .mediaBox).cgImage(forProposedRect: nil, context: nil, hints: nil)
else { fail("cannot render the finished page") }
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
let read = detector?.features(in: CIImage(cgImage: image)).compactMap { ($0 as? CIQRCodeFeature)?.messageString } ?? []
guard read == [address] else { fail("the finished page's QR code reads \(read), not \(address)") }
guard finished.write(to: output) else { fail("cannot write \(output.path)") }
try? FileManager.default.removeItem(at: drawn)
guard let check = PDFDocument(url: output), check.pageCount == 1, check.page(at: 0)!.annotations.count == links else {
  fail("\(output.path) did not come out with one page and \(links) links")
}
print("wrote \(args[2]): the QR code (\(modules) x \(modules) modules, \(String(format: "%.1f", qrSide / mm)) mm, reads \(address)) and \"\(label)\" in place of REFERENCE; \(links) links kept")
