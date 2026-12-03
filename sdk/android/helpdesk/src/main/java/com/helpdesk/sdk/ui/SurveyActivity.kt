package com.helpdesk.sdk.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.helpdesk.sdk.HDOutbound
import com.helpdesk.sdk.HDSurveyQuestion
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.Localizer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A survey (Settings › Proactive messages › Survey): a card that slides up over the app, one question at a
 * time. Stars, emoji, 0–10 and single choices move on by themselves; several choices and text answers have
 * Next. Answers are saved after every step, so a half-finished survey still counts. Same look as iOS.
 */
class SurveyActivity : ComponentActivity() {
    private var closed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // The translucent theme keeps opaque system bars: let the dimmed app and the card show under them
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
        @Suppress("DEPRECATION") run { window.statusBarColor = android.graphics.Color.TRANSPARENT; window.navigationBarColor = android.graphics.Color.TRANSPARENT }
        val store = HelpDesk.store
        val survey = store?.survey?.value
        if (store == null || survey == null || survey.questions.isNullOrEmpty()) { finish(); return }
        val theme = MessengerTheme(store.workspace.value, store.localizer)
        var answered = false

        fun close(finished: Boolean) {
            if (closed) return
            closed = true
            if (!answered && !finished) store.outboundEvent(survey.id, "dismissed")
            store.survey.value = null
            finish()
            overridePendingTransition(0, 0)
        }

        setContent {
            SurveyCard(survey, theme.accent, store.localizer,
                onAnswer = { answers, done -> answered = true; store.sendSurveyAnswers(survey.id, answers, done) },
                onClose = ::close)
        }
    }

    companion object {
        /** The faces of the emoji scale, worst to best (same as the dashboard and the website). */
        val EMOJI = listOf("😡", "😕", "😐", "🙂", "😍")
    }
}

private val Grey92 = Color(0xFFEBEBEB)
private val Grey85 = Color(0xFFD9D9D9)
private val Grey78 = Color(0xFFC7C7C7)
private val Grey70 = Color(0xFFB3B3B3)
private val Secondary = Color(0x993C3C43)

@Composable
private fun SurveyCard(
    survey: HDOutbound, accent: Color, l: Localizer,
    onAnswer: (Map<String, Any>, Boolean) -> Unit,
    onClose: (Boolean) -> Unit,
) {
    val questions = survey.questions.orEmpty()
    var step by remember { mutableStateOf(0) }
    val answers = remember { mutableStateMapOf<String, Any>() }
    val picked = remember { mutableStateListOf<String>() }
    var text by remember { mutableStateOf("") }
    var finished by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val onAccent = if (accent.luminance() > 0.6f) Color.Black else Color.White
    val q = questions.getOrNull(step)
    val isLast = step >= questions.size - 1
    val hasIntro = step == 0 && !finished && (!survey.title.isNullOrEmpty() || survey.body.isNotEmpty())

    fun close() {
        if (!shown) return
        shown = false
        val f = finished
        scope.launch { delay(250); onClose(f) }
    }
    fun advance(q: HDSurveyQuestion, v: Any?) {
        if (v != null) answers[q.id] = v else answers.remove(q.id)
        val done = isLast
        onAnswer(answers.toMap(), done)
        if (done) { finished = true; scope.launch { delay(2500); close() } }
        else { step += 1; picked.clear(); text = "" }
    }
    /** A one-tap answer: show it chosen for a moment, then move on. */
    fun choose(q: HDSurveyQuestion, v: Any) {
        answers[q.id] = v
        scope.launch { delay(350); if (questions.getOrNull(step)?.id == q.id && !finished) advance(q, v) }
    }

    LaunchedEffect(Unit) { shown = true }
    BackHandler { close() }
    val dim by animateFloatAsState(if (shown) 0.3f else 0f, tween(300), label = "dim")

    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = dim)), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(shown, enter = slideInVertically(tween(350)) { it }, exit = slideOutVertically(tween(250)) { it }) {
            Column(
                Modifier.fillMaxWidth()
                    .shadow(20.dp, RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                    .background(Color.White, RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
                    // Taps on the card stay on the card
                    .clickable(remember { MutableInteractionSource() }, null) {}
                    // Swipe down to close
                    .pointerInput(Unit) {
                        var drag = 0f
                        detectVerticalDragGestures(onDragStart = { drag = 0f }, onDragEnd = { if (drag > 60.dp.toPx()) close() }) { _, d -> drag += d }
                    }
                    .windowInsetsPadding(WindowInsets.navigationBars)
                    .windowInsetsPadding(WindowInsets.ime)
                    .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 20.dp)
            ) {
                // Progress
                val frac = (if (finished) questions.size else step).toFloat() / questions.size.coerceAtLeast(1)
                val progress by animateFloatAsState(frac, tween(200), label = "progress")
                Box(Modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(Grey92)) {
                    Box(Modifier.fillMaxWidth(progress).height(4.dp).clip(CircleShape).background(accent))
                }
                Spacer(Modifier.height(16.dp))

                // Top row: the heading and intro on the first step, else the question itself, beside the close button
                Row(verticalAlignment = Alignment.Top) {
                    Column(Modifier.weight(1f).padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (hasIntro) {
                            survey.title?.takeIf { it.isNotEmpty() }?.let { Text(it, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Color.Black) }
                            if (survey.body.isNotEmpty()) Text(richText(survey.body, accent), fontSize = 15.sp, color = Secondary)
                        } else if (q != null && !finished) {
                            Text(q.prompt, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Color.Black)
                        }
                    }
                    Spacer(Modifier.size(12.dp))
                    Box(Modifier.size(30.dp).clip(CircleShape).background(Color(0xFFF0F0F0)).clickable { close() }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Close, "Close", Modifier.size(16.dp), tint = Color.Black)
                    }
                }

                if (finished) {
                    Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(Icons.Filled.CheckCircle, null, Modifier.size(48.dp), tint = accent)
                        Text(survey.thanks?.takeIf { it.isNotEmpty() } ?: l.t("surveyThanks"), fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Color.Black)
                    }
                } else if (q != null) {
                    if (hasIntro) {
                        Spacer(Modifier.height(14.dp))
                        Text(q.prompt, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = Color.Black)
                    }
                    Spacer(Modifier.height(16.dp))
                    AnswerArea(q, accent, onAccent, l, answers[q.id] as? Int, picked, text, { text = it },
                        onChoose = { choose(q, it) },
                        onToggle = { o ->
                            if (q.multiple == true) { if (o in picked) picked.remove(o) else picked.add(o) }
                            else { picked.clear(); picked.add(o); choose(q, listOf(o)) }
                        })
                    Spacer(Modifier.height(18.dp))

                    // Footer
                    val needsButton = q.type == "text" || (q.type == "choice" && q.multiple == true)
                    val canGo = if (q.type == "text") text.isNotBlank() else picked.isNotEmpty()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(l.t("stepOf", mapOf("n" to "${step + 1}", "total" to "${questions.size}")), fontSize = 13.sp, color = Secondary)
                        Spacer(Modifier.weight(1f))
                        if (q.required != true) {
                            Text(l.t("skip"), fontSize = 15.sp, color = Secondary, modifier = Modifier.clip(RoundedCornerShape(8.dp))
                                .clickable { advance(q, null) }.padding(horizontal = 6.dp, vertical = 8.dp))
                            if (needsButton) Spacer(Modifier.size(8.dp))
                        }
                        if (needsButton) {
                            Box(Modifier.alpha(if (canGo) 1f else 0.4f).height(38.dp).clip(CircleShape).background(accent)
                                .clickable(enabled = canGo) { advance(q, if (q.type == "text") text.trim() else picked.toList()) }
                                .padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
                                Text(if (isLast) l.t("submit") else l.t("next"), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = onAccent)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AnswerArea(
    q: HDSurveyQuestion, accent: Color, onAccent: Color, l: Localizer, current: Int?,
    picked: List<String>, text: String, onText: (String) -> Unit,
    onChoose: (Int) -> Unit, onToggle: (String) -> Unit,
) {
    when (q.type) {
        "rating" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally)) {
            (1..5).forEach { n ->
                val on = (current ?: 0) >= n
                Icon(Icons.Filled.Star, "$n of 5",
                    Modifier.size(40.dp).clip(CircleShape).clickable { onChoose(n) }, tint = if (on) accent else Grey78)
            }
        }
        "emoji" -> Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            SurveyActivity.EMOJI.forEachIndexed { i, e ->
                val on = current == i + 1
                Text(e, fontSize = 36.sp, modifier = Modifier.clip(CircleShape).clickable { onChoose(i + 1) }
                    .scale(if (on) 1.2f else 1f).alpha(if (current == null || on) 1f else 0.45f))
            }
        }
        "nps" -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                (0..10).forEach { n ->
                    val on = current == n
                    Box(Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(8.dp)).background(if (on) accent else Color.Transparent)
                        .border(BorderStroke(1.dp, if (on) accent else Grey85), RoundedCornerShape(8.dp)).clickable { onChoose(n) },
                        contentAlignment = Alignment.Center) {
                        Text("$n", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = if (on) onAccent else Color.Black)
                    }
                }
            }
            Row { Text(l.t("notLikely"), fontSize = 12.sp, color = Secondary); Spacer(Modifier.weight(1f)); Text(l.t("veryLikely"), fontSize = 12.sp, color = Secondary) }
        }
        "choice" -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            q.options.orEmpty().forEach { o ->
                val on = o in picked
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (on) accent.copy(alpha = 0.08f) else Color.Transparent)
                    .border(1.dp, if (on) accent else Color(0xFFDEDEDE), RoundedCornerShape(12.dp)).clickable { onToggle(o) }
                    .padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Mark(on, q.multiple == true, accent, onAccent)
                    Spacer(Modifier.size(10.dp))
                    Text(o, fontSize = 15.sp, color = Color.Black)
                }
            }
        }
        else -> {
            var focused by remember { mutableStateOf(false) }
            BasicTextField(text, onText, textStyle = TextStyle(fontSize = 15.sp, color = Color.Black), cursorBrush = SolidColor(accent),
                minLines = 3, maxLines = 5,
                modifier = Modifier.fillMaxWidth().border(1.dp, if (focused) accent else Grey85, RoundedCornerShape(12.dp))
                    .onFocusChanged { focused = it.isFocused }.padding(12.dp),
                decorationBox = { inner -> Box { if (text.isEmpty()) Text(l.t("typeAnswer"), fontSize = 15.sp, color = Grey70); inner() } })
        }
    }
}

/** Checkbox (several) or radio (one), with a tick that's readable on any brand colour. */
@Composable
private fun Mark(on: Boolean, multiple: Boolean, accent: Color, onAccent: Color) {
    if (multiple) {
        Box(Modifier.size(20.dp).clip(RoundedCornerShape(5.dp)).background(if (on) accent else Color.Transparent)
            .border(1.5.dp, if (on) accent else Grey70, RoundedCornerShape(5.dp)), contentAlignment = Alignment.Center) {
            if (on) Icon(Icons.Filled.Check, null, Modifier.size(14.dp), tint = onAccent)
        }
    } else {
        Box(Modifier.size(20.dp).border(if (on) 6.dp else 1.5.dp, if (on) accent else Grey70, CircleShape))
    }
}
