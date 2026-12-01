import XCTest
import SwiftUI
@testable import HelpDesk

final class ModelTests: XCTestCase {
    func testDecodesMessageWithMetadata() throws {
        let json = #"{"id":"m1","conversationId":"c1","sender":{"type":"agent","id":"a1","name":"Rishi"},"content":"Hi **there**","attachments":[{"name":"x.png","url":"/uploads/x.png","type":"image","size":12}],"isInternalNote":false,"seen":false,"createdAt":"2026-12-01T10:00:00.000Z","metadata":{"type":"auto_reply","n":1}}"#
        let m = try JSONDecoder().decode(HDMessage.self, from: Data(json.utf8))
        XCTAssertEqual(m.metadataType, "auto_reply")
        XCTAssertTrue(m.attachments?.first?.isImage == true)
        XCTAssertFalse(m.isFromCustomer)
    }

    func testHidesNotesAndAgentOnlyEvents() throws {
        func msg(_ type: String, note: Bool = false, meta: String? = nil) throws -> HDMessage {
            let metadata = meta.map { #","metadata":{"type":"\#($0)"}"# } ?? ""
            let json = #"{"id":"m","conversationId":"c","sender":{"type":"\#(type)","id":"x","name":"X"},"content":"t","isInternalNote":\#(note),"createdAt":"2026-12-01T10:00:00Z"\#(metadata)}"#
            return try JSONDecoder().decode(HDMessage.self, from: Data(json.utf8))
        }
        XCTAssertTrue(MessengerStore.visible(try msg("agent")))
        XCTAssertFalse(MessengerStore.visible(try msg("agent", note: true)))
        XCTAssertFalse(MessengerStore.visible(try msg("system", meta: "event")))
        XCTAssertTrue(MessengerStore.visible(try msg("system", meta: "customer_event")))
    }

    func testThemeColourParsing() {
        XCTAssertNotNil(Color(hex: "#0E7C66"))
        XCTAssertNotNil(Color(hex: "nonsense"))
    }
}
