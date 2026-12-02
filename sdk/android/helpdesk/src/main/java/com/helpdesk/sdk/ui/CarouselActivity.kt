package com.helpdesk.sdk.ui

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.helpdesk.sdk.HelpDesk
import kotlinx.coroutines.launch

/** A proactive carousel (Settings › Proactive messages), full screen: swipe or step through, the last button finishes. */
class CarouselActivity : ComponentActivity() {
    private var finished = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val store = HelpDesk.store
        val carousel = store?.carousel?.value
        val screens = carousel?.screens.orEmpty()
        if (store == null || carousel == null || screens.isEmpty()) { finish(); return }
        val theme = MessengerTheme(store.workspace.value, store.localizer)
        val l = store.localizer

        fun done(event: String) {
            if (finished) return
            finished = true
            store.outboundEvent(carousel.id, event)
            store.carousel.value = null
            finish()
        }

        setContent {
            val dark = isSystemInDarkTheme()
            MaterialTheme(colorScheme = if (dark) darkColorScheme(primary = theme.accent) else lightColorScheme(primary = theme.accent, surface = Color.White, background = Color.White)) {
                Surface(Modifier.fillMaxSize()) {
                    val pager = rememberPagerState { screens.size }
                    val scope = rememberCoroutineScope()
                    BackHandler { done("dismissed") }
                    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.statusBars).windowInsetsPadding(WindowInsets.navigationBars)) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                            Box(Modifier.size(40.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceVariant).clickable { done("dismissed") },
                                contentAlignment = Alignment.Center) { Icon(Icons.Filled.Close, "Close", Modifier.size(20.dp)) }
                        }
                        HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth()) { i ->
                            val s = screens[i]
                            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
                                verticalArrangement = Arrangement.spacedBy(16.dp)) {
                                store.api.absolute(s.imageUrl)?.let { url ->
                                    // A fixed picture area (a pager page has no height of its own to give it)
                                    RemoteImage(url, Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(18.dp))
                                        .background(MaterialTheme.colorScheme.surfaceVariant), ContentScale.Crop)
                                }
                                Text(s.title, fontSize = 28.sp, fontWeight = FontWeight.Bold, lineHeight = 34.sp)
                                if (s.body.isNotBlank()) Text(richText(s.body, theme.accent), fontSize = 17.sp, lineHeight = 24.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.weight(1f)) {
                                screens.indices.forEach { i ->
                                    Box(Modifier.size(7.dp).clip(CircleShape).background(if (i == pager.currentPage) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outlineVariant))
                                }
                            }
                            val s = screens[pager.currentPage]
                            val last = pager.currentPage >= screens.size - 1
                            val onAccent = if (theme.accent.luminance() > 0.6f) Color.Black else Color.White
                            Text(s.button?.label ?: if (last) l.t("done") else l.t("next"), color = onAccent, fontWeight = FontWeight.SemiBold, fontSize = 16.sp,
                                modifier = Modifier.clip(RoundedCornerShape(50)).background(theme.accent).clickable {
                                    val url = s.button?.url
                                    when {
                                        url != null -> {
                                            done("opened")
                                            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                                        }
                                        last -> done("opened")
                                        else -> scope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
                                    }
                                }.padding(horizontal = 26.dp, vertical = 14.dp))
                        }
                        Spacer(Modifier.size(0.dp))
                    }
                }
            }
        }
    }
}
