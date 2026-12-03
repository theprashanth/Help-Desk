package com.helpdesk.sdk

import kotlinx.serialization.Serializable

/** A proactive message from Settings › Proactive messages (POST /api/messenger/outbound, platform "android"). */
@Serializable
data class HDOutbound(
    val id: String,
    val kind: String,                 // "chat", "banner", "carousel", "survey" or "checklist"
    val body: String = "",
    val link: Link? = null,
    val bannerStyle: String? = null,  // "info" or "promo"
    val sender: Sender? = null,
    val screens: List<HDCarouselScreen>? = null,
    /** Surveys: the heading (first step), the questions and the thank-you. */
    val title: String? = null,
    val questions: List<HDSurveyQuestion>? = null,
    val thanks: String? = null,
    /** Checklists: the tasks, with this person's progress. */
    val tasks: List<HDChecklistTask>? = null,
) {
    @Serializable data class Link(val label: String = "", val url: String)
    @Serializable data class Sender(val name: String, val avatar: String? = null)
}

/** One full-screen card of a carousel. */
@Serializable
data class HDCarouselScreen(val title: String, val body: String = "", val imageUrl: String? = null, val button: Button? = null) {
    @Serializable data class Button(val label: String, val url: String? = null)
}

/** One task of a checklist (on the Messenger home until every task is done). */
@Serializable
data class HDChecklistTask(
    val id: String,
    val title: String,
    val body: String? = null,
    val action: HDOutbound.Link? = null,
    val doneWhen: String = "click",   // "click" (button or "Mark as done") or "event" (HelpDesk.logEvent)
    val event: String? = null,
    val done: Boolean = false,
)

/** One survey question: "rating" (1–5), "nps" (0–10), "emoji" (1–5), "choice" or "text". */
@Serializable
data class HDSurveyQuestion(
    val id: String,
    val type: String,
    val prompt: String,
    val options: List<String>? = null,
    val multiple: Boolean? = null,
    val required: Boolean? = null,
)

/** GET /api/messenger/known-issues: "We're aware of…" notices on the home screen. */
@Serializable
data class HDKnownIssue(val id: String, val notice: String, val updatedAt: String) {
    val instant get() = parseInstant(updatedAt)
}

/** GET /api/messenger/gifs */
@Serializable
internal data class HDGif(val id: String, val title: String = "GIF", val preview: String, val url: String, val width: Double? = null, val height: Double? = null) {
    /** Width ÷ height, so a tile can be the GIF's own shape before it loads. */
    val ratio: Float get() = if ((width ?: 0.0) > 0 && (height ?: 0.0) > 0) (width!! / height!!).toFloat() else 1f
}
@Serializable
internal data class HDGifResult(val enabled: Boolean? = null, val gifs: List<HDGif>? = null)

/** A GIF (GIPHY or a .gif file): shown playing, not as a still picture. */
val HDAttachment.isGif: Boolean
    get() = isImage && (url.contains("giphy.com", ignoreCase = true) || url.substringBefore('?').endsWith(".gif", ignoreCase = true))
