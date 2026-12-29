package com.helpdesk.sdk

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

internal val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

internal fun parseInstant(s: String?): Instant = try { Instant.parse(s) } catch (_: Exception) { Instant.now() }

@Serializable
data class HDAttachment(val name: String, val url: String, val type: String = "file", val size: Long? = null) {
    val isImage get() = type == "image"
}

@Serializable
data class HDSender(val type: String, val id: String, val name: String, val avatar: String? = null)

/** One message, as the customer sees it. */
@Serializable
data class HDMessage(
    val id: String,
    val conversationId: String,
    val sender: HDSender,
    val content: String = "",
    val attachments: List<HDAttachment>? = null,
    val isInternalNote: Boolean? = null,
    val seen: Boolean? = null,
    val createdAt: String,
    val metadata: JsonObject? = null,
) {
    val isFromCustomer get() = sender.type == "customer"
    val isSystemLine get() = sender.type == "system"
    internal val metadataType: String? get() = metadata?.get("type")?.jsonPrimitive?.contentOrNull
    /** Help articles to open from this message: ones a teammate shared, or the AI Agent's sources. */
    internal val linkedArticles: List<HDArticleLink> get() {
        fun list(key: String) = (metadata?.get(key) as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { item ->
            val o = item as? JsonObject ?: return@mapNotNull null
            val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val title = o["title"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            HDArticleLink(id, title)
        }
        return list("articles") + (if (metadataType == "ai_agent") list("sources") else emptyList())
    }
    internal val instant get() = parseInstant(createdAt)

    /** Written by a person on the team (not the chat-flow bot, the AI Agent or an automatic message). */
    val isTeammateReply get() =
        sender.type == "agent" && sender.id != "bot" && sender.id != "ai-agent" && metadataType !in setOf("bot", "auto_reply", "bot_choice")

    companion object {
        /** Never internal notes; of server lines only the customer-facing ones. */
        fun visible(m: HDMessage): Boolean {
            if (m.isInternalNote == true) return false
            if (m.sender.type == "system") return m.metadataType in setOf("customer_event", "csat_request")
            return true
        }
    }
}

@Serializable
data class HDBotState(val state: String, val node: String? = null, val version: Int? = null, val path: List<String>? = null)

@Serializable
data class HDRating(val score: Int, val comment: String? = null)

/** A conversation or ticket the customer started. */
@Serializable
data class HDConversation(
    val id: String,
    val ticketNumber: String? = null,
    val status: String,
    val kind: String? = null,
    val title: String? = null,
    val customerSnippet: String? = null,
    val lastMessageSnippet: String? = null,
    val unreadCountCustomer: Int? = null,
    val createdAt: String,
    val updatedAt: String,
    val ticketSubmitted: Boolean? = null,
    val bot: HDBotState? = null,
    val rating: HDRating? = null,
    val csatRequestedAt: String? = null,
    /** A teammate has answered in it (the home's "Recent message" prefers these, even closed) */
    val teammateReplied: Boolean? = null,
) {
    val unread get() = unreadCountCustomer ?: 0
    internal val preview get() = customerSnippet ?: lastMessageSnippet ?: title ?: ""
    internal val updated get() = parseInstant(updatedAt)
    internal val isOpen get() = status == "open" || status == "waiting"
    internal val isTicket get() = kind == "ticket"
    /** Opened from "Send us a message" and left at the bot's menu without tapping or typing anything: not listed. */
    internal val isUntouchedFlow get() = !isTicket && bot?.state == "menu" && bot.node == null && bot.path.isNullOrEmpty()
    internal val botActive get() = bot?.state == "menu" || bot?.state == "confirm"
    internal val ticketState get() = if (ticketSubmitted == true && status == "open") "submitted" else if (status == "closed") "resolved" else status
}

@Serializable
data class HDTeammate(val id: String, val name: String, val avatar: String? = null)

@Serializable
data class HDLook(
    val brandName: String? = null,
    val themeColor: String? = null,
    val homeColor: String? = null,
    /** Settings › Messenger › Chat bubble colors: null/"brand", "sky-blue" or "classic" */
    val bubbleStyle: String? = null,
    val greeting: String? = null,
    val welcome: String? = null,
    val logoUrl: String? = null,
    val autoLanguage: Boolean? = null,
    val home: HDHome? = null,
    val conversation: HDConversationLook? = null,
)

/** Settings › Messenger › Conversation. */
@Serializable
data class HDConversationLook(
    val showReplyTime: Boolean? = null,
    /** false = one open chat per customer. */
    val allowNewWhileOpen: Boolean? = null,
    /** Most open chats per customer (null = no limit). At the limit, "Send us a message" continues the latest one. */
    val maxOpen: Int? = null,
)

/** Settings › Messenger › Home: the greeting at the top. */
@Serializable
data class HDHome(
    val heading: String? = null,      // replaces "Hello there!"
    val subheading: String? = null,   // replaces "How can we help?"
    val showHeading: Boolean? = null,
    val greetUser: Boolean? = null,   // "Hi {name} 👋" when we know the name
    val logo: String? = null,         // where the logo goes: left (default), center, greeting (above it, larger) or hidden
    val logoSize: String? = null,     // small, medium (default), large or custom
    val logoHeight: Double? = null,   // custom: the height in dp
)

@Serializable
data class HDInputs(
    val files: Boolean? = null,
    val mic: Boolean? = null,    // speech to text
    val gifs: Boolean? = null,   // GIF search (also false when the server has no GIPHY key)
)

@Serializable
data class HDFlowQuestion(val id: String, val type: String, val label: String, val placeholder: String? = null, val required: Boolean = false)

@Serializable
data class HDFlowOption(val id: String, val label: String, val kind: String, val children: List<HDFlowOption>? = null)

internal data class FlowButton(val action: String, val optionId: String?, val label: String, val isNav: Boolean)

@Serializable
data class HDChatFlow(
    val enabled: Boolean = false,
    val botName: String = "",
    val botSubtitle: String? = null,
    val welcome: String? = null,          // first message, before the details questions
    val defaultCountry: String? = null,   // ISO code for phone numbers typed without "+", e.g. "IN"
    val detailsPlaceholder: String? = null, // message box text while the details questions are open
    val askDetails: Boolean = false,
    val questions: List<HDFlowQuestion> = emptyList(),
    val options: List<HDFlowOption> = emptyList(),
    val showBack: Boolean = false,
    val backLabel: String = "Back",
    val showRestart: Boolean = false,
    val restartLabel: String = "Restart",
    val yesLabel: String = "Yes",
    val noLabel: String = "No",
    val menuPlaceholder: String? = null,
) {
    private fun find(list: List<HDFlowOption>, id: String?): HDFlowOption? {
        if (id == null) return null
        for (o in list) {
            if (o.id == id) return o
            find(o.children.orEmpty(), id)?.let { return it }
        }
        return null
    }

    /** The buttons under the bot's latest message (same rules as the web Messenger). */
    internal fun buttons(bot: HDBotState): List<FlowButton> {
        val out = mutableListOf<FlowButton>()
        when (bot.state) {
            "menu" -> {
                val node = find(options, bot.node)
                val list = if (node?.kind == "menu" && !node.children.isNullOrEmpty()) node.children else options
                list.forEach { out += FlowButton("choose", it.id, it.label, false) }
                if (bot.node != null && showBack) out += FlowButton("back", null, backLabel, true)
            }
            "confirm" -> {
                out += FlowButton("yes", null, yesLabel, false)
                out += FlowButton("no", null, noLabel, false)
                if (showBack) out += FlowButton("back", null, backLabel, true)
            }
            "done" -> if (showBack) out += FlowButton("back", null, backLabel, true)
        }
        if (bot.state != "handoff" && showRestart) out += FlowButton("restart", null, restartLabel, true)
        return out
    }
}

@Serializable
data class HDWorkspace(
    val name: String,
    val messenger: HDLook? = null,
    val replyTime: String? = null,
    val isOpenNow: Boolean? = null,
    val headerAvatars: List<HDTeammate>? = null,
    val onlineAgents: List<HDTeammate>? = null,
    val showAttribution: Boolean? = null,
    val attributionText: String? = null,
    val chatFlow: HDChatFlow? = null,
    val messengerInputs: HDInputs? = null,
    /** Settings › Messenger › Chat header: bot, active, lastSeen, waiting, away, closed */
    val chatHeader: Map<String, HDHeaderLine>? = null,
    /** Teammates' presence, for "Active now" / "Active 15m ago" (ids and times only) */
    val teammates: Map<String, HDPresence>? = null,
) {
    internal val liveFlow get() = chatFlow?.takeIf { it.enabled }
}

/** One line of the chat header: its switch and the owner's text (empty = built-in wording; key = its translation) */
@Serializable
data class HDHeaderLine(val show: Boolean? = null, val text: String? = null, val key: String? = null, val replyTime: Boolean? = null, val handBack: Int? = null)

@Serializable
data class HDPresence(val online: Boolean? = null, val lastSeen: String? = null)

@Serializable
data class HDTicketField(val key: String, val label: String, val type: String, val options: List<String>? = null, val required: Boolean? = null)

@Serializable
data class HDTicketType(val id: String, val name: String, val emoji: String? = null, val description: String? = null, val fields: List<HDTicketField> = emptyList())

@Serializable
data class HDCollection(val id: String, val name: String, val description: String? = null, val emoji: String? = null, val count: Int? = null)

@Serializable
data class HDArticleSummary(val id: String, val title: String, val snippet: String? = null)

@Serializable
data class HDHelpHome(val collections: List<HDCollection> = emptyList(), val popular: List<HDArticleSummary> = emptyList(), val total: Int = 0)

@Serializable
data class HDCollectionDetail(val id: String, val name: String, val description: String? = null, val emoji: String? = null, val articles: List<HDArticleSummary> = emptyList())

@Serializable
data class HDArticle(val id: String, val title: String, val body: String, val authorName: String? = null)

@Serializable
internal data class PingResult(val allowed: Boolean? = null, val identity: String? = null, val customerId: String? = null)

@Serializable
internal data class I18nResult(val lang: String, val strings: Map<String, String>? = null)


/** A help article linked from a message (shared by a teammate, or an AI Agent source). */
data class HDArticleLink(val id: String, val title: String)
