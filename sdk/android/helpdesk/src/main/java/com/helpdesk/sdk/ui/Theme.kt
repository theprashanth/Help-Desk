package com.helpdesk.sdk.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.helpdesk.sdk.HDWorkspace
import com.helpdesk.sdk.Localizer
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** "#0E7C66" → Color (falls back to the default violet). */
internal fun parseColor(hex: String?): Color {
    val s = hex?.trim()?.removePrefix("#") ?: return Color(0xFF8B5CF6)
    return s.toLongOrNull(16)?.takeIf { s.length == 6 }?.let { Color(0xFF000000 or it) } ?: Color(0xFF8B5CF6)
}

/** Colours and texts from Settings › Messenger (and the brand, when there is one). */
internal class MessengerTheme(ws: HDWorkspace?, l: Localizer) {
    val accent = parseColor(ws?.messenger?.themeColor)
    /** A light brand colour (yellow, pale tints): text on it or in it should be dark */
    val accentIsLight = 0.299f * accent.red + 0.587f * accent.green + 0.114f * accent.blue > 0.7f
    /** The customer's own bubbles (Settings › Messenger › Chat bubble colors): brand colour, sky blue or violet */
    val bubble = when (ws?.messenger?.bubbleStyle) { "sky-blue" -> Color(0xFF0284C7); "classic" -> Color(0xFF7C3AED); else -> accent }
    /** Classic: white teammate bubbles with a thin border */
    val bubbleClassic = ws?.messenger?.bubbleStyle == "classic"
    /** Home screen background (Settings › Messenger › Home background), else the brand colour */
    // Neutral grey until the workspace has loaded (no flash of a default colour behind the skeleton)
    val home = if (ws == null) Color(0xFFE5E5EA) else parseColor(ws.messenger?.homeColor ?: ws.messenger?.themeColor)
    /** Dark text on a light home background, white otherwise */
    val onHome = if (0.299f * home.red + 0.587f * home.green + 0.114f * home.blue > 0.7f) Color(0xFF1A1A1A) else Color.White
    val brandName = ws?.messenger?.brandName ?: ws?.name ?: "Support"
    val welcome = ws?.messenger?.welcome ?: "Ask us anything, or share your feedback."
    // Chat header › 5 (outside office hours) or 4 (waiting for a teammate): the reply time if switched on, else your own text
    val greeting: String = if (ws?.isOpenNow == false) l.headerLine(ws, "away", l.t("away")).orEmpty() else {
        val waiting = l.headerLine(ws, "waiting", if (ws?.chatHeader == null) ws?.messenger?.greeting ?: l.t("replyAsap") else l.t("replyAsap"))
        val replyTimeOn = ws?.chatHeader?.get("waiting")?.replyTime ?: (ws?.messenger?.conversation?.showReplyTime != false)
        if (waiting == null) "" else when (ws?.replyTime?.takeIf { replyTimeOn }) {
            "asap" -> l.t("replyAsap")
            "minutes" -> l.t("replyMinutes")
            "hours" -> l.t("replyHours")
            "day" -> l.t("replyDay")
            else -> waiting
        }
    }
}

/** The solid circle behind a teammate's initial: near-black, a lighter grey in dark mode so it stays visible */
@Composable
internal fun avatarFill(): Color = if (MaterialTheme.colorScheme.background.luminance() < 0.5f) Color(0xFF525252) else Color(0xFF101216)

/** A teammate's photo, or their initial. */
@Composable
internal fun Avatar(name: String, url: String?, size: Dp = 32.dp, tint: Color = Color.Gray, filled: Boolean = false) {
    // filled: a solid circle with a white letter (chat bubbles), instead of a pale tint
    Box(Modifier.size(size).clip(CircleShape).background(if (filled) tint else tint.copy(alpha = 0.18f)), contentAlignment = Alignment.Center) {
        Text(name.take(1).uppercase(), color = if (filled) Color.White else tint, fontSize = (size.value * 0.42f).sp, fontWeight = if (filled) FontWeight.Normal else FontWeight.SemiBold)
        if (url != null) AsyncImage(model = url, contentDescription = null, imageLoader = Images.loader(androidx.compose.ui.platform.LocalContext.current), contentScale = ContentScale.Crop, modifier = Modifier.size(size).clip(CircleShape))
    }
}

internal fun relativeTime(i: Instant): String {
    val s = Duration.between(i, Instant.now()).seconds
    return when {
        s < 60 -> "now"
        s < 3600 -> "${s / 60}m"
        s < 86_400 -> "${s / 3600}h"
        s < 7 * 86_400 -> "${s / 86_400}d"
        else -> DateTimeFormatter.ofPattern("d MMM").withZone(ZoneId.systemDefault()).format(i)
    }
}

/** Inline Markdown: **bold**, *italic* / _italic_, [links](https://…). */
internal fun richText(s: String, link: Color): AnnotatedString = buildAnnotatedString {
    val re = Regex("""\*\*(.+?)\*\*|(?<![\w*])[*_](.+?)[*_](?![\w*])|\[([^\]]+)\]\((https?://[^)\s]+)\)""")
    var i = 0
    for (m in re.findAll(s)) {
        append(s.substring(i, m.range.first))
        when {
            m.groups[1] != null -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(m.groupValues[1]) }
            m.groups[2] != null -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(m.groupValues[2]) }
            else -> withLink(LinkAnnotation.Url(m.groupValues[4], TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline)))) {
                append(m.groupValues[3])
            }
        }
        i = m.range.last + 1
    }
    append(s.substring(i))
}

/** Block Markdown for articles: #/##/### headings, - and 1. lists, paragraphs. */
@Composable
internal fun MarkdownBlocks(text: String, accent: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val paragraph = mutableListOf<String>()
        val blocks = mutableListOf<@Composable () -> Unit>()
        fun flush() {
            if (paragraph.isNotEmpty()) {
                val p = paragraph.joinToString("\n"); paragraph.clear()
                blocks += { Text(richText(p, accent), style = MaterialTheme.typography.bodyLarge) }
            }
        }
        for (raw in text.lines()) {
            val line = raw.trim()
            when {
                line.isEmpty() -> flush()
                line.startsWith("#") -> {
                    flush()
                    val level = line.takeWhile { it == '#' }.length
                    val title = line.drop(level).trim()
                    blocks += { Text(richText(title, accent), style = if (level == 1) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold) }
                }
                line.startsWith("- ") || line.startsWith("* ") -> {
                    flush()
                    val item = line.drop(2)
                    blocks += { Row { Text("•  "); Text(richText(item, accent), style = MaterialTheme.typography.bodyLarge) } }
                }
                Regex("""^\d+\.\s""").containsMatchIn(line) -> {
                    flush()
                    val dot = line.indexOf('.')
                    val num = line.substring(0, dot + 1)
                    val item = line.substring(dot + 1).trim()
                    blocks += { Row { Text("$num  "); Text(richText(item, accent), style = MaterialTheme.typography.bodyLarge) } }
                }
                else -> paragraph += line
            }
        }
        flush()
        blocks.forEach { it() }
    }
}
