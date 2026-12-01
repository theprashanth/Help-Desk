package com.helpdesk.sdk.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import androidx.compose.foundation.isSystemInDarkTheme
import com.helpdesk.sdk.HDConversation
import com.helpdesk.sdk.HDTicketType
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore

/** Where a tab's navigation is. */
internal sealed interface Route {
    data class Chat(val id: String?) : Route        // null = a new conversation
    data object FlowIntake : Route                  // chat flow: the details form before the bot's menu
    data class TicketForm(val type: HDTicketType) : Route
    data class Collection(val id: String) : Route
    data class Article(val id: String) : Route
}

internal enum class Tab { Home, Messages, Help, Tickets }

/** "New conversation": through the chat flow's details form when it asks anything, otherwise straight to chat. */
internal fun newConversationRoute(store: MessengerStore): Route {
    val flow = store.workspace.value?.liveFlow
    val asks = flow?.askDetails == true && flow.questions.any { it.type !in setOf("name", "email", "phone") || store.knownDetails[it.type] == null }
    return if (asks) Route.FlowIntake else Route.Chat(null)
}

@Composable
internal fun MessengerApp(store: MessengerStore, onClose: () -> Unit) {
    val ws by store.workspace.collectAsState()
    val textVersion by store.textVersion.collectAsState()
    val l = store.localizer
    val theme = remember(ws, textVersion) { MessengerTheme(ws, l) }
    val dark = isSystemInDarkTheme()
    val colors = if (dark) darkColorScheme(primary = theme.accent) else lightColorScheme(primary = theme.accent)

    val stacks = remember { Tab.entries.associateWith { mutableStateListOf<Route>() } }
    var tab by remember { mutableStateOf(Tab.Home) }
    val convs by store.conversations.collectAsState()
    val types by store.ticketTypes.collectAsState()
    val unread by store.unreadCount.collectAsState()
    val openRequest by store.openRequest.collectAsState()
    val showTickets = types.isNotEmpty() || convs.any { it.isTicket }

    LaunchedEffect(Unit) { store.refresh() }
    LaunchedEffect(openRequest) {
        val id = openRequest ?: return@LaunchedEffect
        tab = Tab.Messages
        stacks.getValue(Tab.Messages).apply { clear(); add(Route.Chat(id)) }
        store.openRequest.value = null
    }

    val stack = stacks.getValue(tab)
    BackHandler(enabled = stack.isNotEmpty()) { stack.removeAt(stack.lastIndex) }

    MaterialTheme(colorScheme = colors) {
        Scaffold(
            bottomBar = {
                NavigationBar {
                    val itemColors = NavigationBarItemDefaults.colors(selectedIconColor = theme.accent, selectedTextColor = theme.accent)
                    NavigationBarItem(tab == Tab.Home, { tab = Tab.Home }, { Icon(Icons.Filled.Home, null) }, label = { Text(l.t("home")) }, colors = itemColors)
                    NavigationBarItem(tab == Tab.Messages, { tab = Tab.Messages }, {
                        BadgedBox(badge = { if (unread > 0) Badge { Text("$unread") } }) { Icon(Icons.Filled.Email, null) }
                    }, label = { Text(l.t("messages")) }, colors = itemColors)
                    NavigationBarItem(tab == Tab.Help, { tab = Tab.Help }, { Icon(Icons.Filled.Info, null) }, label = { Text(l.t("help")) }, colors = itemColors)
                    if (showTickets) NavigationBarItem(tab == Tab.Tickets, { tab = Tab.Tickets }, { Icon(Icons.AutoMirrored.Filled.List, null) }, label = { Text(l.t("tickets")) }, colors = itemColors)
                }
            },
        ) { pad ->
            Box(Modifier.fillMaxSize().padding(bottom = pad.calculateBottomPadding())) {
                val top = stack.lastOrNull()
                val back = { stack.removeAt(stack.lastIndex); Unit }
                when (top) {
                    null -> when (tab) {
                        Tab.Home -> HomeScreen(store, theme, l, onClose, onOpen = { stack.add(it) }, onHelp = { tab = Tab.Help })
                        Tab.Messages -> ConversationsScreen(store, theme, l, onClose, onOpen = { stack.add(it) })
                        Tab.Help -> HelpHomeScreen(store, theme, l, onClose, onOpen = { stack.add(it) })
                        Tab.Tickets -> TicketsScreen(store, theme, l, onClose, onOpen = { stack.add(it) })
                    }
                    is Route.Chat -> ChatScreen(store, theme, l, top.id, onBack = back)
                    Route.FlowIntake -> FlowIntakeScreen(store, theme, l, onBack = back, onStarted = { id -> replaceTop(stack, Route.Chat(id)) })
                    is Route.TicketForm -> TicketFormScreen(store, theme, l, top.type, onBack = back, onSubmitted = { id -> replaceTop(stack, Route.Chat(id)) })
                    is Route.Collection -> CollectionScreen(store, theme, l, top.id, onBack = back, onOpen = { stack.add(it) })
                    is Route.Article -> ArticleScreen(store, theme, l, top.id, onBack = back)
                }
            }
        }
    }
}

private fun replaceTop(stack: SnapshotStateList<Route>, r: Route) {
    if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex)
    stack.add(r)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Bar(title: String, onBack: (() -> Unit)? = null, onClose: (() -> Unit)? = null, actions: @Composable () -> Unit = {}) {
    CenterAlignedTopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold) },
        navigationIcon = {
            when {
                onBack != null -> IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                onClose != null -> IconButton(onClick = onClose) { Icon(Icons.Filled.Close, "Close") }
            }
        },
        actions = { actions() },
    )
}

@Composable
internal fun Card(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = RoundedCornerShape(14.dp), tonalElevation = 1.dp, shadowElevation = 1.dp) { content() }
}

// ── Home ──

@Composable
internal fun HomeScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onClose: () -> Unit, onOpen: (Route) -> Unit, onHelp: () -> Unit) {
    val ws by store.workspace.collectAsState()
    val convs by store.conversations.collectAsState()
    val blocked by store.blocked.collectAsState()
    val first = store.user?.name?.substringBefore(' ')
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f)).verticalScroll(rememberScrollState())) {
        Column(
            Modifier.fillMaxWidth()
                .background(Brush.linearGradient(listOf(theme.accent, theme.accent.copy(alpha = 0.75f))))
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(start = 20.dp, end = 12.dp, top = 12.dp, bottom = 28.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val logo = store.api.absolute(ws?.messenger?.logoUrl)
                if (logo != null) AsyncImage(model = logo, contentDescription = null, modifier = Modifier.height(32.dp))
                else Text(theme.brandName, color = Color.White, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                val people = ws?.headerAvatars ?: ws?.onlineAgents.orEmpty()
                Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                    people.take(3).forEach { p -> Avatar(p.name, store.api.absolute(p.avatar), 32.dp, Color.White) }
                }
                IconButton(onClick = onClose) { Icon(Icons.Filled.Close, "Close", tint = Color.White) }
            }
            Spacer(Modifier.height(16.dp))
            Text(first?.let { l.t("hiUser", mapOf("name" to it)) } ?: l.t("hello"), color = Color.White.copy(alpha = 0.8f), fontSize = 28.sp, fontWeight = FontWeight.Bold)
            Text(theme.welcome.ifEmpty { "How can we help?" }, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(16.dp))
        if (blocked) {
            Text("The Messenger isn’t available in this app.", Modifier.padding(16.dp))
        } else {
            Card(Modifier.clickable { onOpen(newConversationRoute(store)) }) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(l.t("startChat"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium)
                        Text(theme.greeting, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    }
                    Icon(Icons.AutoMirrored.Filled.Send, null, tint = theme.accent)
                }
            }
            Spacer(Modifier.height(12.dp))
            Card(Modifier.clickable(onClick = onHelp)) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(l.t("searchHelp"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                    Icon(Icons.Filled.Search, null, tint = theme.accent)
                }
            }
            if (convs.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                Card {
                    Column {
                        Text(l.t("recentConversations"), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(16.dp))
                        convs.take(3).forEach { c ->
                            HorizontalDivider()
                            ConversationRow(c, theme, l) { onOpen(Route.Chat(c.id)) }
                        }
                    }
                }
            }
        }
        if (ws?.showAttribution != false) {
            Text(ws?.attributionText ?: "Powered by Chai Shots", color = MaterialTheme.colorScheme.outline, fontSize = 12.sp,
                modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
    }
}

// ── Messages ──

@Composable
internal fun ConversationsScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onClose: () -> Unit, onOpen: (Route) -> Unit) {
    val convs by store.conversations.collectAsState()
    val list = convs.filter { !it.isTicket }
    Column(Modifier.fillMaxSize()) {
        Bar(l.t("messages"), onClose = onClose) {
            IconButton(onClick = { onOpen(newConversationRoute(store)) }) { Icon(Icons.Filled.Create, l.t("startChat")) }
        }
        if (list.isEmpty()) EmptyState(l.t("noConversations"))
        else LazyColumn { items(list, key = { it.id }) { c -> ConversationRow(c, theme, l) { onOpen(Route.Chat(c.id)) }; HorizontalDivider() } }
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
            Icon(if (c.isTicket) Icons.AutoMirrored.Filled.List else Icons.Filled.Email, null, tint = theme.accent, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.title?.takeIf { it.isNotEmpty() } ?: c.ticketNumber ?: "Conversation", maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = if (c.unread > 0) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                Text(relativeTime(c.updated), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(c.preview.ifEmpty { " " }, maxLines = 1, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                when {
                    c.unread > 0 -> Badge { Text("${c.unread}") }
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
