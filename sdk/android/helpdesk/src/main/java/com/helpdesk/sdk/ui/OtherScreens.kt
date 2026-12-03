package com.helpdesk.sdk.ui

import androidx.compose.foundation.background
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.helpdesk.sdk.HDArticle
import com.helpdesk.sdk.HDArticleSummary
import com.helpdesk.sdk.HDCollectionDetail
import com.helpdesk.sdk.HDHelpHome
import com.helpdesk.sdk.HDTicketField
import com.helpdesk.sdk.HDTicketType
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

// ── Help center ──

@Composable
internal fun HelpHomeScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onBack: () -> Unit, onOpen: (Route) -> Unit) {
    var home by remember { mutableStateOf<HDHelpHome?>(null) }
    var failed by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<HDArticleSummary>?>(null) }
    LaunchedEffect(Unit) { runCatching { store.helpHome() }.onSuccess { home = it }.onFailure { failed = true } }
    LaunchedEffect(query) {
        val q = query.trim()
        if (q.isEmpty()) { results = null; return@LaunchedEffect }
        delay(300)
        results = runCatching { store.helpSearch(q) }.getOrDefault(emptyList())
    }
    Column(Modifier.fillMaxSize()) {
        Bar(l.t("help"), onBack = onBack)
        OutlinedTextField(query, { query = it }, leadingIcon = { Icon(Icons.Filled.Search, null) }, placeholder = { Text(l.t("searchHelp")) },
            singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
        val r = results
        val h = home
        LazyColumn(Modifier.fillMaxSize()) {
            when {
                r != null -> {
                    if (r.isEmpty()) item { Text(l.t("noResults"), Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    items(r, key = { it.id }) { a -> ArticleRow(a) { onOpen(Route.Article(a.id)) } }
                }
                h != null -> {
                    items(h.collections, key = { it.id }) { c ->
                        Row(Modifier.fillMaxWidth().clickable { onOpen(Route.Collection(c.id)) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(c.emoji ?: "📚", style = MaterialTheme.typography.titleLarge)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(c.name, fontWeight = FontWeight.Medium)
                                c.description?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2) }
                                c.count?.let { Text("$it articles", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline) }
                            }
                            Text("›", color = MaterialTheme.colorScheme.outline)
                        }
                        HorizontalDivider()
                    }
                    if (h.popular.isNotEmpty()) {
                        item { Text(l.t("popular"), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp)) }
                        items(h.popular, key = { "p" + it.id }) { a -> ArticleRow(a) { onOpen(Route.Article(a.id)) } }
                    }
                    if (h.total == 0) item { Text(l.t("noResults"), Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
                failed -> item { Text(l.t("noResults"), Modifier.padding(16.dp)) }
                else -> item { Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() } }
            }
        }
    }
}

@Composable
private fun ArticleRow(a: HDArticleSummary, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)) {
        Text(a.title, fontWeight = FontWeight.Medium)
        a.snippet?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2) }
    }
    HorizontalDivider()
}

@Composable
internal fun CollectionScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, id: String, onBack: () -> Unit, onOpen: (Route) -> Unit) {
    var detail by remember { mutableStateOf<HDCollectionDetail?>(null) }
    LaunchedEffect(id) { detail = runCatching { store.helpCollection(id) }.getOrNull() }
    Column(Modifier.fillMaxSize()) {
        Bar(detail?.let { "${it.emoji ?: ""} ${it.name}".trim() } ?: "", onBack = onBack)
        LazyColumn {
            detail?.description?.takeIf { it.isNotEmpty() }?.let { d -> item { Text(d, Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) } }
            items(detail?.articles.orEmpty(), key = { it.id }) { a -> ArticleRow(a) { onOpen(Route.Article(a.id)) } }
        }
    }
}

@Composable
internal fun ArticleScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, id: String, onBack: () -> Unit) {
    var article by remember { mutableStateOf<HDArticle?>(null) }
    var voted by remember { mutableStateOf(false) }
    LaunchedEffect(id) { article = runCatching { store.helpArticle(id) }.getOrNull() }
    Column(Modifier.fillMaxSize()) {
        Bar("", onBack = onBack)
        val a = article
        if (a == null) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        else Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(a.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            a.authorName?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            MarkdownBlocks(a.body, theme.accent)
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            if (voted) Text(l.t("thanksFeedback"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.CenterHorizontally))
            else Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(l.t("wasHelpful"))
                Row {
                    TextButton(onClick = { voted = true; store.helpFeedback(id, true) }) { Text("👍 ${l.t("yes")}", color = theme.accent) }
                    TextButton(onClick = { voted = true; store.helpFeedback(id, false) }) { Text("👎 ${l.t("no")}", color = theme.accent) }
                }
            }
        }
    }
}

// ── Tickets ──

@Composable
internal fun TicketsScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onBack: () -> Unit, onOpen: (Route) -> Unit) {
    val types by store.ticketTypes.collectAsState()
    val convs by store.conversations.collectAsState()
    val tickets = convs.filter { it.isTicket }
    // Grouped list on a light grey page, as on iOS
    Column(Modifier.fillMaxSize().background(GroupedBackground)) {
        Bar(l.t("tickets"), onBack = onBack)
        LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
            if (types.isNotEmpty()) {
                item { SectionTitle(l.t("submitTicket")) }
                item {
                    Group {
                        types.forEachIndexed { i, t ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 56.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                            Row(Modifier.fillMaxWidth().clickable { onOpen(Route.TicketForm(t)) }.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(t.emoji ?: "🎫", style = MaterialTheme.typography.titleLarge)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(t.name)
                                    t.description?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2) }
                                }
                                Text("›", color = MaterialTheme.colorScheme.outline, fontSize = 20.sp)
                            }
                        }
                    }
                }
            }
            item { SectionTitle(l.t("yourTickets")) }
            item {
                Group {
                    if (tickets.isEmpty()) Text(l.t("noTickets"), Modifier.padding(horizontal = 16.dp, vertical = 14.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    tickets.forEachIndexed { i, c ->
                        if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                        ConversationRow(c, theme, l) { onOpen(Route.Chat(c.id)) }
                    }
                }
            }
        }
    }
}

private val GroupedBackground = Color(0xFFF2F2F7)

/** A white rounded block of rows (iOS's inset grouped list). */
@Composable
private fun Group(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(16.dp)).background(Color.White), content = content)
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = Color(0xFF8E8E93), modifier = Modifier.padding(start = 32.dp, top = 16.dp, bottom = 8.dp))
}

@Composable
internal fun TicketFormScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, type: HDTicketType, onBack: () -> Unit, onSubmitted: (String) -> Unit) {
    var title by remember { mutableStateOf("") }
    var details by remember { mutableStateOf("") }
    val text = remember { mutableStateMapOf<String, String>() }
    val flags = remember { mutableStateMapOf<String, Boolean>() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun submit() {
        val values = mutableMapOf<String, JsonElement>()
        for (f in type.fields) {
            when (f.type) {
                "boolean" -> flags[f.key]?.let { values[f.key] = JsonPrimitive(it) }
                "number" -> text[f.key]?.trim()?.takeIf { it.isNotEmpty() }?.let {
                    val n = it.replace(',', '.').toDoubleOrNull() ?: run { error = "${f.label} must be a number"; return }
                    values[f.key] = JsonPrimitive(n)
                }
                else -> text[f.key]?.trim()?.takeIf { it.isNotEmpty() }?.let { values[f.key] = JsonPrimitive(it) }
            }
        }
        type.fields.firstOrNull { it.required == true && values[it.key] == null }?.let { error = "Fill in ${it.label}"; return }
        busy = true; error = null
        scope.launch {
            runCatching { store.submitTicket(type, title.trim(), values, details) }
                .onSuccess { onSubmitted(it.id) }.onFailure { error = it.message }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.ime)) {
        Bar("${type.emoji ?: "🎫"} ${type.name}", onBack = onBack)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            type.description?.takeIf { it.isNotEmpty() }?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            OutlinedTextField(title, { title = it }, label = { Text(l.t("ticketTitle") + " *") }, placeholder = { Text(l.t("ticketTitleHint")) }, singleLine = true, modifier = Modifier.fillMaxWidth())
            type.fields.forEach { f -> TicketField(f, l, text, flags) }
            OutlinedTextField(details, { details = it }, label = { Text(l.t("ticketDetails")) }, minLines = 3, modifier = Modifier.fillMaxWidth())
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = ::submit, enabled = !busy && title.isNotBlank(), colors = ButtonDefaults.buttonColors(containerColor = theme.accent), modifier = Modifier.fillMaxWidth()) {
                Text(if (busy) l.t("submitting") else l.t("submit"))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TicketField(f: HDTicketField, l: Localizer, text: MutableMap<String, String>, flags: MutableMap<String, Boolean>) {
    val label = f.label + if (f.required == true) " *" else ""
    when (f.type) {
        "boolean" -> Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f))
            Switch(flags[f.key] ?: false, { flags[f.key] = it })
        }
        "list" -> {
            var open by remember { mutableStateOf(false) }
            ExposedDropdownMenuBox(open, { open = it }) {
                OutlinedTextField(text[f.key] ?: "", {}, readOnly = true, label = { Text(label) }, placeholder = { Text(l.t("choose")) },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
                    modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable))
                ExposedDropdownMenu(open, { open = false }) {
                    f.options.orEmpty().forEach { o -> DropdownMenuItem(text = { Text(o) }, onClick = { text[f.key] = o; open = false }) }
                }
            }
        }
        else -> OutlinedTextField(
            text[f.key] ?: "", { text[f.key] = it }, label = { Text(label) },
            placeholder = { if (f.type == "date") Text("YYYY-MM-DD") },
            singleLine = f.type != "longtext", minLines = if (f.type == "longtext") 3 else 1,
            keyboardOptions = KeyboardOptions(keyboardType = if (f.type == "number") KeyboardType.Decimal else KeyboardType.Text),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

// ── Chat flow: the details form ──

@Composable
internal fun FlowIntakeScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onBack: () -> Unit, onStarted: (String) -> Unit) {
    val ws by store.workspace.collectAsState()
    val flow = ws?.liveFlow
    val questions = flow?.questions.orEmpty().filter { it.type !in setOf("name", "email", "phone") || store.knownDetails[it.type] == null }
    val answers = remember { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.ime)) {
        Bar(flow?.botName.orEmpty(), onBack = onBack)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            flow?.botSubtitle?.takeIf { it.isNotEmpty() }?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            questions.forEach { q ->
                OutlinedTextField(
                    answers[q.id] ?: "", { answers[q.id] = it },
                    label = { Text(q.label + if (q.required) " *" else "") },
                    placeholder = { Text(q.placeholder.orEmpty()) },
                    supportingText = { if (q.type == "phone") Text(l.t("phoneHint")) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = when (q.type) { "phone" -> KeyboardType.Phone; "email" -> KeyboardType.Email; else -> KeyboardType.Text }),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = {
                busy = true; error = null
                scope.launch {
                    runCatching { store.startChatFlow(answers.mapValues { it.value.trim() }.filterValues { it.isNotEmpty() }) }
                        .onSuccess { onStarted(it.id) }.onFailure { error = it.message }
                    busy = false
                }
            }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = theme.accent), modifier = Modifier.fillMaxWidth()) {
                Text(if (busy) l.t("submitting") else l.t("continue"))
            }
        }
    }
}
