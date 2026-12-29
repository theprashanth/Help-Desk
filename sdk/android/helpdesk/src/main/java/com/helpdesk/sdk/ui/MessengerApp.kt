package com.helpdesk.sdk.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.animation.core.animateFloat
import androidx.compose.ui.draw.alpha
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.helpdesk.sdk.HDConversation
import com.helpdesk.sdk.HDSender
import com.helpdesk.sdk.HDTicketType
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore

/** Where the Messenger is. The home screen is the root; everything else is pushed on top. */
internal sealed interface Route {
    data object Messages : Route
    data object Tickets : Route
    data object Help : Route
    data class Chat(val id: String?) : Route        // null = a new conversation
    data object FlowIntake : Route                  // chat flow: the details form before the bot's menu
    data class TicketForm(val type: HDTicketType) : Route
    data class Collection(val id: String) : Route
    data class Article(val id: String) : Route
    data object Checklist : Route
}

/** "New conversation": the chat flow's details questions are asked inside the chat (like the website Messenger). */
/** At the open-chat limit (Settings › Messenger › Conversation) it continues the latest open chat instead;
 *  the server enforces the same limit. */
internal fun newConversationRoute(store: MessengerStore): Route = Route.Chat(store.chatToContinue()?.id)

/** Details questions still to ask before the bot's menu: the ones whose answer we don't have yet. */
internal fun intakeQuestions(store: MessengerStore): List<com.helpdesk.sdk.HDFlowQuestion> {
    val flow = store.workspace.value?.liveFlow ?: return emptyList()
    if (!flow.askDetails) return emptyList()
    return flow.questions.filter { it.type !in setOf("name", "email", "phone") || store.knownDetails[it.type] == null }
}


@Composable
internal fun MessengerApp(store: MessengerStore, onClose: () -> Unit) {
    val ws by store.workspace.collectAsState()
    val textVersion by store.textVersion.collectAsState()
    val l = store.localizer
    val theme = remember(ws, textVersion) { MessengerTheme(ws, l) }
    // White surfaces in light mode (Material's default tints them with the accent colour)
    val colors = if (isSystemInDarkTheme()) darkColorScheme(primary = theme.accent)
        else lightColorScheme(primary = theme.accent, surface = Color.White, background = Color.White, surfaceVariant = Color(0xFFF2F2F4))
    val stack = remember { mutableStateListOf<Route>() }
    val openRequest by store.openRequest.collectAsState()

    LaunchedEffect(Unit) { store.refresh(); store.refreshChecklist() }
    LaunchedEffect(openRequest) {
        val id = openRequest ?: return@LaunchedEffect
        stack.clear(); stack.add(Route.Chat(if (id == MessengerStore.NEW_CONVERSATION) null else id))
        store.openRequest.value = null
    }
    BackHandler(enabled = stack.isNotEmpty()) { stack.removeAt(stack.lastIndex) }

    MaterialTheme(colorScheme = colors) {
        Surface(Modifier.fillMaxSize()) {
            Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars)) {
                val back = { stack.removeAt(stack.lastIndex); Unit }
                val open: (Route) -> Unit = { stack.add(it) }
                when (val top = stack.lastOrNull()) {
                    null -> HomeScreen(store, theme, l, onClose, open)
                    Route.Messages -> ConversationsScreen(store, theme, l, onBack = back, onOpen = open)
                    Route.Tickets -> TicketsScreen(store, theme, l, onBack = back, onOpen = open)
                    Route.Help -> HelpHomeScreen(store, theme, l, onBack = back, onOpen = open)
                    is Route.Chat -> ChatScreen(store, theme, l, top.id, onBack = back, onClose = onClose, onOpenArticle = { open(Route.Article(it)) })
                    Route.FlowIntake -> FlowIntakeScreen(store, theme, l, onBack = back, onStarted = { id -> replaceTop(stack, Route.Chat(id)) })
                    is Route.TicketForm -> TicketFormScreen(store, theme, l, top.type, onBack = back, onSubmitted = { id -> replaceTop(stack, Route.Chat(id)) })
                    is Route.Collection -> CollectionScreen(store, theme, l, top.id, onBack = back, onOpen = open)
                    is Route.Article -> ArticleScreen(store, theme, l, top.id, onBack = back)
                    Route.Checklist -> ChecklistScreen(store, theme, l, onBack = back)
                }
            }
        }
    }
}

private fun replaceTop(stack: SnapshotStateList<Route>, r: Route) {
    if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex)
    stack.add(r)
}

/** A round icon button with a light border (back / close in the Messenger's bars). */
@Composable
internal fun RoundButton(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surface)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp)) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Bar(title: String, onBack: (() -> Unit)? = null, onClose: (() -> Unit)? = null, actions: @Composable () -> Unit = {}) {
    CenterAlignedTopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold, fontSize = 17.sp) },
        // Round bordered buttons, as on iOS and in the chat
        navigationIcon = {
            Box(Modifier.padding(start = 14.dp)) {
                when {
                    onBack != null -> RoundButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", onBack)
                    onClose != null -> RoundButton(Icons.Filled.Close, "Close", onClose)
                }
            }
        },
        actions = { actions() },
    )
}

/** "Can't connect right now" with a Retry button: the server can't be reached (the store keeps retrying too). */
@Composable
internal fun OfflineNotice(store: MessengerStore, l: Localizer, compact: Boolean = false) {
    var trying by remember { androidx.compose.runtime.mutableStateOf(false) }
    LaunchedEffect(trying) { if (trying) { kotlinx.coroutines.delay(1500); trying = false } }
    Card {
        Row(Modifier.fillMaxWidth().padding(18.dp), verticalAlignment = if (compact) Alignment.CenterVertically else Alignment.Top) {
            Icon(Icons.Filled.Warning, null, Modifier.size(if (compact) 18.dp else 20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(l.t("cantConnect"), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                if (!compact) Text(l.t("cantConnectHint"), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.width(8.dp))
            Box(
                Modifier.clip(RoundedCornerShape(50)).background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f))
                    .clickable { trying = true; store.retryNow() }.sizeIn(minWidth = 64.dp, minHeight = 34.dp).padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (trying) androidx.compose.material3.CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                else Text(l.t("retry"), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** A white card with a soft shadow, as on the Messenger home. */
@Composable
internal fun Card(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp)
            // A clear shadow and a hairline edge, so white cards stand out on the pale page below the header
            .shadow(10.dp, RoundedCornerShape(12.dp), ambientColor = Color.Black.copy(alpha = 0.14f), spotColor = Color.Black.copy(alpha = 0.22f))
            .then(modifier),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        border = androidx.compose.foundation.BorderStroke(0.5.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)),
    ) { content() }
}

/** Red unread count, e.g. on "Messages". */
@Composable
internal fun RedCount(n: Int) {
    Box(Modifier.size(24.dp).clip(CircleShape).background(Color(0xFFE5322D)), contentAlignment = Alignment.Center) {
        Text(if (n > 9) "9+" else "$n", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
internal fun RedDot() { Box(Modifier.size(10.dp).clip(CircleShape).background(Color(0xFFE5322D))) }

internal fun timeLabel(i: java.time.Instant, l: Localizer) = relativeTime(i).let { if (it == "now") l.t("justNow") else it }

// ── Home ──

@Composable
internal fun HomeScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onClose: () -> Unit, onOpen: (Route) -> Unit) {
    val ws by store.workspace.collectAsState()
    val allConvs by store.conversations.collectAsState()
    val convs = allConvs.filter { !it.isUntouchedFlow }
    val types by store.ticketTypes.collectAsState()
    val blocked by store.blocked.collectAsState()
    val allMessages by store.messages.collectAsState()
    val knownIssues by store.knownIssues.collectAsState()
    val checklist by store.checklist.collectAsState()
    var helpTotal by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { helpTotal = runCatching { store.helpHome().total }.getOrDefault(0) }

    val home = ws?.messenger?.home
    // The name your app passed, else the one typed into the details form
    val first = if (home?.greetUser == true) store.knownDetails["name"]?.trim()?.substringBefore(' ')?.takeIf { it.isNotEmpty() } else null
    val heading = first?.let { l.t("hiUser", mapOf("name" to it)) } ?: home?.heading?.takeIf { it.isNotBlank() } ?: l.t("hello")
    val subheading = home?.subheading?.takeIf { it.isNotBlank() } ?: l.t("howCanWeHelp")
    val tickets = convs.filter { it.isTicket }
    // Unread replies in conversations (tickets show their own dot)
    val unread = convs.filter { !it.isTicket }.sumOf { it.unread }
    val showTickets = true
    // The conversation worth showing: an unread reply first, then the latest open one, then the latest of all
    // Unread first, then the latest chat a teammate answered (even closed), then the latest open one
    val recent = convs.firstOrNull { it.unread > 0 } ?: convs.firstOrNull { it.teammateReplied == true } ?: convs.firstOrNull { it.isOpen } ?: convs.firstOrNull()
    val bg = MaterialTheme.colorScheme.background
    // Status bar icons readable on the home background (white on dark), back to normal when leaving home
    val view = androidx.compose.ui.platform.LocalView.current
    val lightBg = theme.onHome != Color.White
    androidx.compose.runtime.DisposableEffect(lightBg) {
        val window = (view.context as? android.app.Activity)?.window
        val c = window?.let { androidx.core.view.WindowCompat.getInsetsController(it, view) }
        val before = c?.isAppearanceLightStatusBars
        c?.isAppearanceLightStatusBars = lightBg
        onDispose { if (before != null) c.isAppearanceLightStatusBars = before }
    }

    Box(Modifier.fillMaxSize().background(bg)) {
        // Brand colour at the top, fading into the page
        Box(Modifier.fillMaxWidth().height(460.dp).background(Brush.verticalGradient(0f to theme.home, 0.55f to theme.home, 1f to bg)))
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).windowInsetsPadding(WindowInsets.statusBars)) {
            // Spacing measured from Intercom's home: cards 16dp from the edges and 12dp apart, text 18dp inside
            // Settings › Messenger › Home › Logo: top left (default), top centre, above the greeting, or hidden
            val logoPlace = ws?.messenger?.home?.logo ?: "left"
            val logo = if (logoPlace == "hidden") null else store.api.absolute(ws?.messenger?.logoUrl)
            val imageLoader = Images.loader(androidx.compose.ui.platform.LocalContext.current)
            // Logo size: small / medium (default) / large, or a custom height in dp (wherever the logo is)
            val logoScale = when (ws?.messenger?.home?.logoSize) { "small" -> 0.75f; "large" -> 1.375f; else -> 1f }
            val custom = if (ws?.messenger?.home?.logoSize == "custom") ws?.messenger?.home?.logoHeight?.coerceIn(16.0, 96.0)?.toFloat()?.dp else null
            val topLogo = custom ?: (32.dp * logoScale)
            val bigLogo = custom ?: (48.dp * logoScale)
            Box(Modifier.fillMaxWidth().padding(top = 30.dp)) {
            if (logoPlace == "center" && logo != null) AsyncImage(model = logo, contentDescription = null, imageLoader = imageLoader,
                modifier = Modifier.align(Alignment.Center).height(topLogo).widthIn(max = topLogo * 4.7f))
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                if (logoPlace == "left" && logo != null) AsyncImage(model = logo, contentDescription = null, imageLoader = imageLoader, alignment = Alignment.CenterStart,
                    modifier = Modifier.height(topLogo).widthIn(max = topLogo * 4.7f))
                Spacer(Modifier.weight(1f))
                val people = ws?.headerAvatars ?: ws?.onlineAgents.orEmpty()
                Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) { people.take(3).forEach { p -> Avatar(p.name, store.api.absolute(p.avatar), 32.dp, theme.onHome) } }
                Spacer(Modifier.width(10.dp))
                // A dark ✕ on a soft grey circle, like Intercom
                Box(Modifier.size(42.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.4f)).clickable(onClick = onClose), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Close, "Close", tint = Color(0xFF141414), modifier = Modifier.size(22.dp))
                }
            }
            }
            if (logoPlace == "greeting" && logo != null && ws != null) {
                Spacer(Modifier.height(36.dp))
                AsyncImage(model = logo, contentDescription = null, imageLoader = imageLoader, alignment = Alignment.CenterStart,
                    modifier = Modifier.padding(horizontal = 34.dp).height(bigLogo).widthIn(max = bigLogo * 4.2f))
                Spacer(Modifier.height(18.dp))
            } else Spacer(Modifier.height(48.dp))
            val loaded by store.loaded.collectAsState()
            val wsReady by store.workspace.collectAsState()
            val offline by store.offline.collectAsState()
            if (wsReady == null && offline) {
                // Never loaded and the server can't be reached: say so instead of loading forever
                Spacer(Modifier.height(0.dp))
            } else if (wsReady == null) Column(Modifier.padding(horizontal = 34.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                // Still loading (a slow connection or server): placeholder lines for the greeting
                SkeletonBar(170.dp, 28.dp, theme.onHome.copy(alpha = 0.25f)); SkeletonBar(250.dp, 28.dp, theme.onHome.copy(alpha = 0.25f))
            } else if (home?.showHeading != false) Column(Modifier.padding(horizontal = 34.dp)) { // lines up with the text inside the cards
                Text(heading, color = theme.onHome, fontSize = 30.sp, fontWeight = FontWeight.Bold, lineHeight = 36.sp)
                Text(subheading, color = theme.onHome, fontSize = 30.sp, fontWeight = FontWeight.Bold, lineHeight = 36.sp)
            }
            Spacer(Modifier.height(30.dp))
            if (blocked) {
                Text("The Messenger isn’t available in this app.", Modifier.padding(16.dp))
            } else if (!loaded && offline) {
                OfflineNotice(store, l)
            } else if (!loaded) {
                // Skeleton of the cards below, until the first load finishes
                Column(Modifier.pulse(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Card { Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) { SkeletonBar(110.dp); SkeletonBar(90.dp) } }
                    Card {
                        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            SkeletonBar(140.dp)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(32.dp).clip(CircleShape).background(skeletonColor()))
                                Spacer(Modifier.width(13.dp))
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { SkeletonBar(90.dp, 12.dp); SkeletonBar(200.dp, 12.dp) }
                            }
                        }
                    }
                    Card { Box(Modifier.fillMaxWidth().padding(18.dp)) { SkeletonBar(150.dp) } }
                }
            } else {
                // Showing what was saved last time: say the connection is down
                if (offline) { OfflineNotice(store, l, compact = true); Spacer(Modifier.height(12.dp)) }
                // Messages · Tickets · Help
                Card {
                    Column {
                        HomeRow(l.t("messages"), onClick = { onOpen(Route.Messages) }) {
                            if (unread > 0) RedCount(unread) else Icon(MessagesIcon, null, Modifier.size(20.dp))
                        }
                        if (showTickets) {
                            RowDivider()
                            HomeRow(l.t("tickets"), onClick = { onOpen(Route.Tickets) }) {
                                Box { Icon(TicketIcon, null, Modifier.size(20.dp)); if (tickets.any { it.unread > 0 }) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-2).dp)) { RedDot() } }
                            }
                        }
                        if (helpTotal > 0) {
                            RowDivider()
                            HomeRow(l.t("help"), onClick = { onOpen(Route.Help) }) { Icon(Icons.Filled.Info, null, Modifier.size(20.dp)) }
                        }
                    }
                }
                // A checklist (Settings › Proactive messages): progress, opens the tasks
                checklist?.let { list ->
                    Spacer(Modifier.height(12.dp))
                    Card(Modifier.clickable { onOpen(Route.Checklist) }) { ChecklistCard(list, theme.accent, l) }
                }
                // "We're aware of…" notices of open issues (the team writes them on the issue)
                knownIssues.forEach { issue ->
                    Spacer(Modifier.height(12.dp))
                    Card {
                        Column(Modifier.padding(18.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Filled.Warning, null, tint = Color(0xFFD97706), modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(l.t("knownIssue").uppercase(), color = Color(0xFFD97706), fontWeight = FontWeight.Bold, fontSize = 12.sp, letterSpacing = 0.6.sp)
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(richText(issue.notice, theme.accent), style = MaterialTheme.typography.bodyMedium)
                            Spacer(Modifier.height(6.dp))
                            Text(l.t("updated", mapOf("time" to timeLabel(issue.instant, l))), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                if (recent != null) {
                    Spacer(Modifier.height(12.dp))
                    Card(Modifier.clickable { onOpen(Route.Chat(recent.id)) }) {
                        Column(Modifier.padding(top = 17.dp, bottom = 21.dp)) {
                            Text(l.t("recentMessage"), fontWeight = FontWeight.SemiBold, fontSize = 17.sp, modifier = Modifier.padding(horizontal = 18.dp))
                            Spacer(Modifier.height(14.dp))
                            // Intercom sets the avatar further out than the title
                            Box(Modifier.padding(start = 9.dp, end = 18.dp)) {
                                RecentRow(store, recent, allMessages[recent.id].orEmpty().lastOrNull { it.isTeammateReply }?.sender, theme, l)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Card(Modifier.clickable { onOpen(newConversationRoute(store)) }) {
                    Row(Modifier.padding(horizontal = 18.dp, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(l.t("startChat"), fontWeight = FontWeight.SemiBold, fontSize = 17.sp, modifier = Modifier.weight(1f))
                        Icon(Icons.AutoMirrored.Filled.Send, null, Modifier.size(18.dp))
                    }
                }
            }
            Spacer(Modifier.height(56.dp)) // room above the attribution
        }
        // "Powered by …" stays at the very bottom of the home screen
        if (ws?.showAttribution != false) {
            Text(ws?.attributionText ?: "Powered by Chai Shots", color = MaterialTheme.colorScheme.outline, fontSize = 12.sp,
                modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(bg).padding(vertical = 14.dp), textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun RowDivider() = HorizontalDivider(Modifier.padding(horizontal = 18.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))

@Composable
private fun HomeRow(title: String, onClick: () -> Unit, trailing: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 18.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, modifier = Modifier.weight(1f))
        trailing()
    }
}

/** "R  Rishi  Just now / Hi there! Thanks for…  •" (the teammate who replied, or the brand before anyone has) */
@Composable
internal fun RecentRow(store: MessengerStore, c: HDConversation, who: HDSender?, theme: MessengerTheme, l: Localizer) {
    // Intercom: a solid dark circle with a white letter (a lighter grey in dark mode so it stays visible)
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val soft = if (dark) Color(0xFF999999) else Color(0xFF9C9C9C)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Avatar(who?.name ?: theme.brandName, store.api.absolute(who?.avatar), 32.dp, avatarFill(), filled = true)
        Spacer(Modifier.width(13.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(who?.name ?: theme.brandName, fontSize = 17.sp, maxLines = 1)
                Spacer(Modifier.width(8.dp))
                Text(timeLabel(c.updated, l), fontSize = 17.sp, color = soft)
            }
            Text(c.preview.ifEmpty { " " }, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = soft)
        }
        if (c.unread > 0) { Spacer(Modifier.width(8.dp)); RedDot() }
    }
}

// ── Messages ──

@Composable
internal fun ConversationsScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onBack: () -> Unit, onOpen: (Route) -> Unit) {
    val convs by store.conversations.collectAsState()
    val allMessages by store.messages.collectAsState()
    val list = convs.filter { !it.isTicket && !it.isUntouchedFlow }
    Column(Modifier.fillMaxSize()) {
        Bar(l.t("messages"), onBack = onBack) {
            IconButton(onClick = { onOpen(newConversationRoute(store)) }) { Icon(Icons.Filled.Create, l.t("startChat")) }
        }
        val loaded by store.loaded.collectAsState()
        val offline by store.offline.collectAsState()
        if (!loaded && offline) Box(Modifier.padding(vertical = 16.dp)) { OfflineNotice(store, l) }
        else if (!loaded) Column(Modifier.padding(20.dp).pulse(), verticalArrangement = Arrangement.spacedBy(22.dp)) {
            // Skeleton rows until the first load finishes
            repeat(4) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(44.dp).clip(CircleShape).background(skeletonColor()))
                    Spacer(Modifier.width(12.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { SkeletonBar(120.dp, 12.dp); SkeletonBar(220.dp, 12.dp) }
                }
            }
        }
        else if (list.isEmpty()) EmptyState(l.t("noConversations"))
        else LazyColumn {
            items(list, key = { it.id }) { c ->
                Box(Modifier.fillMaxWidth().clickable { onOpen(Route.Chat(c.id)) }.padding(horizontal = 16.dp, vertical = 14.dp)) {
                    RecentRow(store, c, allMessages[c.id].orEmpty().lastOrNull { it.isTeammateReply }?.sender, theme, l)
                }
                HorizontalDivider()
            }
        }
    }
}

@Composable
internal fun EmptyState(text: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant) }
}

@Composable
internal fun ConversationRow(c: HDConversation, theme: MessengerTheme, l: Localizer, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(theme.accent.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
            Icon(if (c.isTicket) TicketIcon else Icons.Filled.Email, null, tint = theme.accent, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.title?.takeIf { it.isNotEmpty() } ?: c.ticketNumber ?: "Conversation", maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = if (c.unread > 0) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                Text(timeLabel(c.updated, l), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.preview.ifEmpty { " " }, maxLines = 1, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                when {
                    c.unread > 0 -> RedDot()
                    c.isTicket -> TicketStateBadge(c.ticketState, l)
                    !c.isOpen -> Text(l.t("stateResolved"), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
internal fun TicketStateBadge(state: String, l: Localizer) {
    val (key, color) = when (state) {
        "submitted" -> "stateSubmitted" to Color(0xFF2563EB)
        "open" -> "stateInProgress" to Color(0xFF4F46E5)
        "waiting" -> "stateWaiting" to Color(0xFFD97706)
        else -> "stateResolved" to Color(0xFF059669)
    }
    Text(l.t(key), color = color, fontSize = 11.sp, fontWeight = FontWeight.Medium,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(color.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 2.dp))
}

/** A ticket (the Material "confirmation number" shape), drawn here so the SDK doesn't need the extended icon set. */
/** Intercom's Messages icon: a filled speech bubble with two lines, its tail at the bottom right. */
internal val MessagesIcon: ImageVector by lazy {
    ImageVector.Builder("Messages", 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = androidx.compose.ui.graphics.SolidColor(Color.Black), pathFillType = androidx.compose.ui.graphics.PathFillType.EvenOdd) {
            moveTo(5f, 3f); lineTo(19f, 3f); quadTo(21f, 3f, 21f, 5f); lineTo(21f, 22f); lineTo(16.5f, 17.5f); lineTo(5f, 17.5f)
            quadTo(3f, 17.5f, 3f, 15.5f); lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f); close()
            // Two lines cut out of it (the second shorter, to the right)
            moveTo(8f, 7.5f); lineTo(16f, 7.5f); quadTo(17f, 7.5f, 17f, 8.5f); quadTo(17f, 9.5f, 16f, 9.5f); lineTo(8f, 9.5f); quadTo(7f, 9.5f, 7f, 8.5f); quadTo(7f, 7.5f, 8f, 7.5f); close()
            moveTo(12f, 11.5f); lineTo(16f, 11.5f); quadTo(17f, 11.5f, 17f, 12.5f); quadTo(17f, 13.5f, 16f, 13.5f); lineTo(12f, 13.5f); quadTo(11f, 13.5f, 11f, 12.5f); quadTo(11f, 11.5f, 12f, 11.5f); close()
        }
    }.build()
}

/** A closed book (help articles), drawn like the other icons here. */
internal val BookIcon: ImageVector by lazy {
    ImageVector.Builder("Book", 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = androidx.compose.ui.graphics.SolidColor(Color.Black)) {
            moveTo(6.5f, 2f); lineTo(19f, 2f); quadTo(20f, 2f, 20f, 3f); lineTo(20f, 17f); quadTo(20f, 18f, 19f, 18f); lineTo(6.5f, 18f)
            quadTo(5.5f, 18f, 5.5f, 19.25f); quadTo(5.5f, 20.5f, 6.5f, 20.5f); lineTo(20f, 20.5f); lineTo(20f, 22f); lineTo(6.5f, 22f)
            quadTo(4f, 22f, 4f, 19.25f); lineTo(4f, 4.5f); quadTo(4f, 2f, 6.5f, 2f); close()
        }
    }.build()
}

internal val TicketIcon: ImageVector by lazy {
    ImageVector.Builder("Ticket", 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = androidx.compose.ui.graphics.SolidColor(Color.Black)) {
            moveTo(22f, 10f); verticalLineTo(6f)
            curveToRelative(0f, -1.11f, -0.9f, -2f, -2f, -2f); horizontalLineTo(4f)
            curveToRelative(-1.1f, 0f, -1.99f, 0.89f, -1.99f, 2f); verticalLineToRelative(4f)
            curveToRelative(1.1f, 0f, 1.99f, 0.9f, 1.99f, 2f); reflectiveCurveToRelative(-0.89f, 2f, -2f, 2f)
            verticalLineToRelative(4f); curveToRelative(0f, 1.1f, 0.9f, 2f, 2f, 2f); horizontalLineToRelative(16f)
            curveToRelative(1.1f, 0f, 2f, -0.9f, 2f, -2f); verticalLineToRelative(-4f)
            curveToRelative(-1.1f, 0f, -2f, -0.9f, -2f, -2f); reflectiveCurveToRelative(0.9f, -2f, 2f, -2f); close()
            moveTo(13f, 17.5f); horizontalLineToRelative(-2f); verticalLineToRelative(-2f); horizontalLineToRelative(2f); close()
            moveTo(13f, 13f); horizontalLineToRelative(-2f); verticalLineToRelative(-2f); horizontalLineToRelative(2f); close()
            moveTo(13f, 8.5f); horizontalLineToRelative(-2f); verticalLineToRelative(-2f); horizontalLineToRelative(2f); close()
        }
    }.build()
}

// ── Loading ──

@Composable
internal fun skeletonColor(): Color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.1f)

/** A grey placeholder line, for skeleton screens. */
@Composable
internal fun SkeletonBar(width: androidx.compose.ui.unit.Dp, height: androidx.compose.ui.unit.Dp = 16.dp, color: Color = skeletonColor()) {
    Box(Modifier.width(width).height(height).clip(RoundedCornerShape(height / 2)).background(color))
}

/** Gently fades a skeleton in and out so it reads as "loading". */
@Composable
internal fun Modifier.pulse(): Modifier {
    val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "pulse")
    val a by t.animateFloat(1f, 0.45f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(900), androidx.compose.animation.core.RepeatMode.Reverse), label = "alpha")
    return this.alpha(a)
}

/** Three dots bouncing in turn: shown when a chat takes over a second to load. */
@Composable
internal fun LoadingDots(color: Color) {
    val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "dots")
    val phase by t.animateFloat(0f, (2 * Math.PI).toFloat(), androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(1100, easing = androidx.compose.animation.core.LinearEasing)), label = "phase")
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        repeat(3) { i ->
            val v = kotlin.math.max(0f, kotlin.math.sin(phase - i * 0.8f))
            Box(Modifier.offset(y = (-5 * v).dp).size(9.dp).alpha(0.4f + 0.6f * v).clip(CircleShape).background(color))
        }
    }
}
