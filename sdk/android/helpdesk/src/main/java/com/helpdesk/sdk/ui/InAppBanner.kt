package com.helpdesk.sdk.ui

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.helpdesk.sdk.HDMessage
import com.helpdesk.sdk.HDOutbound
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.MessengerStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.lang.ref.WeakReference

/**
 * What shows over the host app while the Messenger is closed:
 *  - a card at the bottom for a teammate's new reply ("R  Hi there! Thanks for… / Rishi • Just now"), or for a
 *    proactive chat message (Settings › Proactive messages). Tapping opens the conversation / starts one.
 *  - a proactive banner across the top, with an optional button.
 *  - a proactive carousel, full screen ([CarouselActivity]).
 * Also notices the app coming back to the foreground, to catch up on replies and proactive messages.
 */
internal class InAppBanner(private val app: Application, private val store: MessengerStore) : Application.ActivityLifecycleCallbacks {
    private var current: WeakReference<Activity>? = null
    private var bottom: WeakReference<ComposeView>? = null
    private var top: WeakReference<ComposeView>? = null
    private var bottomIsOutbound = false
    private var hideJob: Job? = null
    /** A teammate's reply still waiting to be seen: stays (and follows the app from screen to screen) until it's opened or swiped away. */
    private var waitingReply: HDMessage? = null
    private var started = 0
    private val scope = CoroutineScope(Dispatchers.Main.immediate)

    internal val currentActivity: Activity? get() = current?.get()

    fun start(showing: Activity? = null) {
        if (showing != null && !showing.isFinishing) current = WeakReference(showing)
        app.registerActivityLifecycleCallbacks(this)
        scope.launch { store.banner.collect { msg -> if (msg != null) showReply(msg) } }
        scope.launch { store.outboundChat.collect { showOutboundChat(it) } }
        scope.launch { store.outboundBanner.collect { showTopBanner(it) } }
        scope.launch { store.carousel.collect { if (it != null) showCarousel() } }
        scope.launch { store.survey.collect { if (it != null) showSurvey() } }
        // HelpDesk.setInAppMessageVisibility: hidden on some screens, back when the app shows them again
        scope.launch {
            HelpDesk.inAppVisible.collect { visible ->
                if (!visible) { removeBottom(); removeTop() }
                else { showWaitingBottom(); showTopBanner(store.outboundBanner.value); if (store.carousel.value != null) showCarousel(); if (store.survey.value != null) showSurvey() }
            }
        }
    }

    fun stop() {
        app.unregisterActivityLifecycleCallbacks(this)
        removeBottom(); removeTop()
    }

    private fun hostActivity(): Activity? {
        val a = current?.get() ?: return null
        return if (a is MessengerActivity || a is CarouselActivity || a is SurveyActivity || store.messengerVisible || !HelpDesk.inAppVisible.value || a.isFinishing) null else a
    }

    // ── Bottom card ──

    private fun showReply(msg: HDMessage) {
        store.banner.value = null
        if (store.messengerVisible) return
        waitingReply = msg
        showWaitingBottom()
    }

    /** What belongs at the bottom now: a waiting reply first, else a proactive message. */
    private fun showWaitingBottom() {
        val msg = waitingReply ?: return showOutboundChat(store.outboundChat.value)
        val activity = hostActivity() ?: return
        val theme = MessengerTheme(store.workspace.value, store.localizer)
        addBottom(activity) { remove ->
            Card(name = msg.sender.name, avatar = msg.sender.avatar, text = msg.content.ifBlank { "📎" },
                detail = "${msg.sender.name} • ${timeLabel(msg.instant, store.localizer)}", accent = theme.accent, showsClose = false,
                onTap = { waitingReply = null; remove(); store.openRequest.value = msg.conversationId; HelpDesk.present(activity) },
                // Swiped away: a proactive message that was waiting under it comes back
                onDismiss = { waitingReply = null; remove(); scope.launch { delay(400); showOutboundChat(store.outboundChat.value) } })
        }
        bottomIsOutbound = false
    }

    /** A proactive chat message stays until it's opened or dismissed (no timer). */
    private fun showOutboundChat(chat: HDOutbound?) {
        if (chat == null) { if (bottomIsOutbound) removeBottom(); return }
        if (waitingReply != null) return // a reply is waiting; this comes back after it
        val activity = hostActivity() ?: return
        val theme = MessengerTheme(store.workspace.value, store.localizer)
        val name = chat.sender?.name ?: theme.brandName
        addBottom(activity) { remove ->
            Card(name = name, avatar = chat.sender?.avatar, text = chat.body, detail = name, accent = theme.accent, showsClose = true,
                onTap = { remove(); store.openOutboundChat(); HelpDesk.present(activity) },
                onDismiss = { remove(); store.outboundEvent(chat.id, "dismissed"); store.outboundChat.value = null })
        }
        bottomIsOutbound = true
    }

    private fun addBottom(activity: Activity, content: @Composable (remove: () -> Unit) -> Unit) {
        removeBottom()
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val compose = ComposeView(activity).apply {
            setContent {
                var visible by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { visible = true }
                MaterialTheme {
                    AnimatedVisibility(visible, enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
                        Box(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).padding(16.dp)) {
                            content { visible = false; removeBottom(350) }
                        }
                    }
                }
            }
        }
        root.addView(compose, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
        bottom = WeakReference(compose)
    }

    private fun removeBottom(afterMs: Long = 0) {
        hideJob?.cancel()
        bottomIsOutbound = false
        val v = bottom?.get() ?: return
        bottom = null
        v.postDelayed({ (v.parent as? ViewGroup)?.removeView(v) }, afterMs)
    }

    // ── Top banner ──

    private fun showTopBanner(b: HDOutbound?) {
        if (b == null) { removeTop(); return }
        if (top?.get() != null) return
        val activity = hostActivity() ?: return
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val accent = MessengerTheme(store.workspace.value, store.localizer).accent
        val promo = b.bannerStyle == "promo"
        val fg = if (promo) (if (accent.luminance() > 0.6f) Color.Black else Color.White) else Color(0xFF1A1A1A)
        val compose = ComposeView(activity).apply {
            setContent {
                var visible by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { visible = true }
                val dismiss = { visible = false; store.outboundEvent(b.id, "dismissed"); store.outboundBanner.value = null }
                MaterialTheme {
                    AnimatedVisibility(visible, enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
                        Surface(
                            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).padding(12.dp)
                                .pointerInput(Unit) { detectVerticalDragGestures { _, drag -> if (drag < -12) dismiss() } },
                            shape = RoundedCornerShape(14.dp), color = if (promo) accent else Color.White, shadowElevation = 8.dp,
                        ) {
                            Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(richText(b.body, fg), color = fg, style = MaterialTheme.typography.bodyMedium, maxLines = 3,
                                    overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                                b.link?.let { link ->
                                    Spacer(Modifier.width(12.dp))
                                    Text(link.label, color = fg, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline,
                                        modifier = Modifier.clickable {
                                            store.outboundEvent(b.id, "opened")
                                            runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.url))) }
                                        })
                                }
                                Spacer(Modifier.width(12.dp))
                                Icon(Icons.Filled.Close, "Dismiss banner", tint = fg.copy(alpha = 0.7f), modifier = Modifier.size(18.dp).clickable { dismiss() })
                            }
                        }
                    }
                }
            }
        }
        root.addView(compose, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        top = WeakReference(compose)
    }

    private fun removeTop() {
        val v = top?.get() ?: return
        top = null
        v.postDelayed({ (v.parent as? ViewGroup)?.removeView(v) }, 350)
    }

    // ── Carousel ──

    /** True from starting the carousel screen until it closes: one at a time. */
    private var carouselOpen = false

    private fun showCarousel() {
        if (carouselOpen) return
        val activity = hostActivity() ?: return
        carouselOpen = true
        activity.startActivity(Intent(activity, CarouselActivity::class.java))
    }

    private var surveyOpen = false

    /** A survey slides up over the app (never over a carousel: it waits for the carousel to finish). */
    private fun showSurvey() {
        if (surveyOpen || carouselOpen) return
        val activity = hostActivity() ?: return
        surveyOpen = true
        removeBottom()
        activity.startActivity(Intent(activity, SurveyActivity::class.java))
        activity.overridePendingTransition(0, 0)
    }

    // ── Lifecycle ──

    override fun onActivityResumed(activity: Activity) {
        val previous = current?.get()
        current = WeakReference(activity)
        if (activity is MessengerActivity) waitingReply = null // the Messenger is open: the reply is seen there
        if (activity is MessengerActivity || activity is CarouselActivity || activity is SurveyActivity) { removeBottom(); removeTop(); return }
        // The overlays live in one activity's views: move them to the one now showing
        if (previous !== activity) { removeBottom(); top?.get()?.let { (it.parent as? ViewGroup)?.removeView(it) }; top = null }
        showWaitingBottom()
        showTopBanner(store.outboundBanner.value)
        if (store.carousel.value != null) showCarousel()
        if (store.survey.value != null) showSurvey()
    }
    override fun onActivityPaused(activity: Activity) {
        if (current?.get() === activity) removeBottom() // comes back on the next screen
    }
    override fun onActivityStarted(activity: Activity) {
        // Back from the background: catch up on replies (the unread count) and proactive messages
        if (started++ == 0 && foregroundedBefore) store.onForeground()
        foregroundedBefore = true
    }
    private var foregroundedBefore = false
    override fun onActivityStopped(activity: Activity) { if (started > 0) started-- }
    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {
        if (activity is CarouselActivity) carouselOpen = false
        if (activity is SurveyActivity) surveyOpen = false
        if (current?.get() === activity) current = null
    }
}

@Composable
private fun Card(name: String, avatar: String?, text: String, detail: String, accent: Color, showsClose: Boolean, onTap: () -> Unit, onDismiss: () -> Unit) {
    val api = HelpDesk.store?.api
    Box {
        Surface(
            Modifier.fillMaxWidth()
                .pointerInput(Unit) { detectVerticalDragGestures { _, drag -> if (drag > 12) onDismiss() } }
                .clickable(onClick = onTap),
            shape = RoundedCornerShape(13.dp), color = Color.White, shadowElevation = 10.dp,
        ) {
            // Sized like Intercom's (measured on an iPhone 17): 32dp avatar, 15sp text on up to two lines, 14sp grey name and time
            Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.Top) {
                // Neutral grey with a dark letter (like Intercom), whatever the brand colour
                Avatar(name, api?.absolute(avatar), 32.dp, Color(0xFF3C3C43))
                Spacer(Modifier.width(8.dp))
                Column {
                    // One flowing preview: line breaks become spaces, two lines at most
                    Text(richText(text.replace(Regex("\\s+"), " ").trim(), accent), color = Color(0xFF111111), maxLines = 2, overflow = TextOverflow.Ellipsis,
                        fontSize = 15.sp, lineHeight = 19.sp)
                    Text(detail, color = Color(0xFF999999), fontSize = 14.sp, fontWeight = FontWeight.Normal,
                        modifier = Modifier.padding(top = 5.dp))
                }
            }
        }
        if (showsClose) Box(
            Modifier.align(Alignment.TopEnd).offset(6.dp, (-8).dp).size(24.dp).clip(CircleShape).background(Color(0xFF404040)).clickable(onClick = onDismiss),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.Close, "Dismiss", tint = Color.White, modifier = Modifier.size(14.dp)) }
    }
}
