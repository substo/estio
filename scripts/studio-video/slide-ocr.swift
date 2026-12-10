import Foundation
import Vision

struct Line: Codable {
    let text: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

let encoder = JSONEncoder()
while let path = readLine() {
    autoreleasepool {
        let url = URL(fileURLWithPath: path)
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        do {
            try VNImageRequestHandler(url: url).perform([request])
            let lines = (request.results ?? []).compactMap { observation -> Line? in
                guard let text = observation.topCandidates(1).first?.string else { return nil }
                let rect = observation.boundingBox
                return Line(text: text, x: rect.midX, y: rect.midY, width: rect.width, height: rect.height)
            }
            // One line per image, so an individual Vision failure can use Tesseract.
            let name = String(decoding: try encoder.encode(url.lastPathComponent), as: UTF8.self)
            let result = String(decoding: try encoder.encode(lines), as: UTF8.self)
            print("[\(name),\(result)]")
        } catch {
            // A missing result requests the fallback.
        }
    }
}
