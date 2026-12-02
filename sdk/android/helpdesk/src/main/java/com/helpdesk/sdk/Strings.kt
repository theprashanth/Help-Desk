package com.helpdesk.sdk

import java.util.Locale

/**
 * The Messenger's fixed text in English. With Settings › Multilingual on, the server sends a translation for the
 * device language (same keys as the web Messenger); anything missing stays English.
 */
internal object Strings {
    val english = mapOf(
        "hello" to "Hello there!",
        "knownIssue" to "Known issue",
        "updated" to "Updated {time}",
        "speak" to "Speak your message",
        "micFailed" to "Couldn’t hear you. Please try again or type your message.",
        "gif" to "GIF",
        "searchGifs" to "Search GIFs",
        "noGifs" to "No GIFs found",
        "next" to "Next",
        "done" to "Done",
        "hiUser" to "Hi {name} 👋",
        "startChat" to "Send us a message",
        "recentConversations" to "Recent conversations",
        "yourTickets" to "Your tickets",
        "submitTicket" to "Submit a ticket",
        "ticketTitle" to "Title",
        "ticketTitleHint" to "A short summary",
        "ticketDetails" to "Anything else we should know? (optional)",
        "submit" to "Submit",
        "submitting" to "Submitting…",
        "choose" to "Choose…",
        "stateSubmitted" to "Submitted",
        "stateInProgress" to "In progress",
        "stateWaiting" to "Waiting on you",
        "stateResolved" to "Resolved",
        "message" to "Message…",
        "searchHelp" to "Search for help",
        "help" to "Help",
        "home" to "Home",
        "messages" to "Messages",
        "tickets" to "Tickets",
        "noConversations" to "No conversations yet",
        "noTickets" to "No tickets yet",
        "noResults" to "No articles found",
        "popular" to "Popular",
        "wasHelpful" to "Did this answer your question?",
        "thanksFeedback" to "Thanks for the feedback!",
        "rateTitle" to "How would you rate the help you received?",
        "rateThanks" to "Thanks for your rating!",
        "rateComment" to "Tell us more (optional)",
        "replyAsap" to "We’ll reply as soon as we can",
        "replyMinutes" to "We usually reply in a few minutes",
        "replyHours" to "We usually reply in a few hours",
        "replyDay" to "We usually reply in a day",
        "away" to "We’re away right now. We’ll reply when we’re back.",
        "continue" to "Continue",
        "yes" to "Yes",
        "no" to "No",
        "typing" to "{name} is typing…",
        "phoneHint" to "Include your country code, e.g. +91 98765 43210",
        "howCanWeHelp" to "How can we help?",
        "recentMessage" to "Recent message",
        "joined" to "{name} joined the conversation",
        "waitingTeammate" to "Waiting for a teammate",
        "active" to "Active",
        "askQuestion" to "Ask a question…",
        "justNow" to "Just now",
    )
}

internal class Localizer {
    @Volatile private var strings: Map<String, String> = emptyMap()

    fun t(key: String, vars: Map<String, String> = emptyMap()): String {
        var s = strings[key] ?: Strings.english[key] ?: key
        vars.forEach { (k, v) -> s = s.replace("{$k}", v) }
        return s
    }

    suspend fun load(api: ApiClient) {
        val lang = Locale.getDefault().language
        if (lang.isEmpty() || lang == "en") { strings = emptyMap(); return }
        strings = try { api.get<I18nResult>("/api/messenger/i18n?lang=$lang").strings.orEmpty() } catch (_: Exception) { emptyMap() }
    }
}
