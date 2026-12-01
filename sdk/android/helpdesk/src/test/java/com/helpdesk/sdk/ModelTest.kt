package com.helpdesk.sdk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelTest {
    private fun msg(type: String, note: Boolean = false, meta: String? = null): HDMessage {
        val metadata = meta?.let { ""","metadata":{"type":"$it"}""" } ?: ""
        return json.decodeFromString("""{"id":"m","conversationId":"c","sender":{"type":"$type","id":"x","name":"X"},"content":"t","isInternalNote":$note,"createdAt":"2026-12-01T10:00:00Z"$metadata}""")
    }

    @Test fun hidesNotesAndAgentOnlyEvents() {
        assertTrue(HDMessage.visible(msg("agent")))
        assertFalse(HDMessage.visible(msg("agent", note = true)))
        assertFalse(HDMessage.visible(msg("system", meta = "event")))
        assertTrue(HDMessage.visible(msg("system", meta = "customer_event")))
    }

    @Test fun ignoresUnknownFields() {
        val c: HDConversation = json.decodeFromString("""{"id":"1","status":"open","kind":"ticket","ticketSubmitted":true,"createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z","somethingNew":42}""")
        assertEquals("submitted", c.ticketState)
    }

    @Test fun flowButtonsFollowTheMenu() {
        val flow = HDChatFlow(enabled = true, options = listOf(HDFlowOption("a", "Account", "menu", listOf(HDFlowOption("a1", "Reset", "answer")))), showBack = true, showRestart = true)
        val top = flow.buttons(HDBotState("menu"))
        assertEquals(listOf("Account", "Restart"), top.map { it.label })
        val sub = flow.buttons(HDBotState("menu", node = "a"))
        assertEquals(listOf("Reset", "Back", "Restart"), sub.map { it.label })
        assertEquals(listOf("Yes", "No", "Back", "Restart"), flow.buttons(HDBotState("confirm")).map { it.label })
    }
}
