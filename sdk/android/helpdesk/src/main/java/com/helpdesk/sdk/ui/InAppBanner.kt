package com.helpdesk.sdk.ui

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.helpdesk.sdk.HDMessage
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.MessengerStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.lang.ref.WeakReference

/**
 * When a teammate replies while the Messenger is closed, a card slides up at the bottom of whatever screen of
 * the app is showing ("R  Hi there! Thanks for… / Rishi • Just now"). Tapping it opens the conversation.
 */
internal class InAppBanner(private val app: Application, private val store: MessengerStore) : Application.ActivityLifecycleCallbacks {
    private var current: WeakReference<Activity>? = null
    private var view: WeakReference<ComposeView>? = null
    private var hideJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.Main.immediate)

    fun start() {
        app.registerActivityLifecycleCallbacks(this)
        scope.launch { store.banner.collect { msg -> if (msg != null) show(msg) } }
    }

    fun stop() {
        app.unregisterActivityLifecycleCallbacks(this)
        remove()
    }

    private fun show(msg: HDMessage) {
        store.banner.value = null
        val activity = current?.get() ?: return
        if (activity is MessengerActivity || store.messengerVisible || activity.isFinishing) return
        remove()
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val theme = MessengerTheme(store.workspace.value, store.localizer)
        val compose = ComposeView(activity).apply {
            setContent {
                var visible by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { visible = true }
                MaterialTheme {
                    AnimatedVisibility(visible, enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
                        Surface(
                            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).padding(16.dp)
                                .pointerInput(Unit) { detectVerticalDragGestures { _, drag -> if (drag > 12) { visible = false; remove(400) } } }
                                .clickable { remove(); HelpDesk.store?.openRequest?.value = msg.conversationId; HelpDesk.present(activity) },
                            shape = RoundedCornerShape(18.dp), color = Color.White, shadowElevation = 10.dp,
                        ) {
                            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.Top) {
                                Avatar(msg.sender.name, store.api.absolute(msg.sender.avatar), 40.dp, theme.accent)
                                Spacer(Modifier.width(12.dp))
                                Column {
                                    Text(msg.content.ifBlank { "📎" }, color = Color(0xFF111111), maxLines = 2, overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.bodyLarge)
                                    Text("${msg.sender.name} • ${timeLabel(msg.instant, store.localizer)}", color = Color(0xFF8A8A8E),
                                        style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Normal, modifier = Modifier.padding(top = 4.dp))
                                }
                            }
                        }
                    }
                }
            }
        }
        root.addView(compose, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
        view = WeakReference(compose)
        hideJob = scope.launch { delay(12_000); remove() }
    }

    private fun remove(afterMs: Long = 0) {
        hideJob?.cancel()
        val v = view?.get() ?: return
        view = null
        v.postDelayed({ (v.parent as? ViewGroup)?.removeView(v) }, afterMs)
    }

    override fun onActivityResumed(activity: Activity) {
        current = WeakReference(activity)
        if (activity is MessengerActivity) remove()
    }
    override fun onActivityPaused(activity: Activity) { if (current?.get() === activity) remove() }
    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) { if (current?.get() === activity) current = null }
}
