package com.helpdesk.sdk.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.isSystemInDarkTheme
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.compose.runtime.DisposableEffect
import com.helpdesk.sdk.HDOutbound
import com.helpdesk.sdk.FlowButton
import com.helpdesk.sdk.HDAttachment
import com.helpdesk.sdk.HDConversation
import com.helpdesk.sdk.HDMessage
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** One conversation (or a new one: [startId] == null until the first message is sent). */
@Composable
internal fun ChatScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, startId: String?, onBack: () -> Unit, onClose: () -> Unit, onOpenArticle: (String) -> Unit = {}) {
    var conversationId by remember { mutableStateOf(startId) }
    val ws by store.workspace.collectAsState()
    val convs by store.conversations.collectAsState()
    val allMessages by store.messages.collectAsState()
    val typing by store.typing.collectAsState()
    val conversation = convs.firstOrNull { it.id == conversationId }
    val messages = conversationId?.let { allMessages[it] }.orEmpty()
    val flow = ws?.liveFlow
    val buttons = conversation?.bot?.let { b -> flow?.buttons(b) }.orEmpty()
    val botWaiting = conversation?.botActive == true
    val who = conversationId?.let { typing[it] }
    var draft by remember { mutableStateOf("") }
    val pending = remember { mutableStateListOf<HDAttachment>() }
    var busy by remember { mutableStateOf(false) }
    var flowBusy by remember { mutableStateOf(false) }
    var uploading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val context = LocalContext.current
    val pendingOutbound by store.pendingOutbound.collectAsState()
    var showGifs by remember { mutableStateOf(false) }
    // Chat flow details asked in the chat: answers so far (null = skipped), and the questions still to ask
    val intake = remember { mutableStateListOf<Pair<com.helpdesk.sdk.HDFlowQuestion, String?>>() }
    val intakeLeft = remember { mutableStateListOf<com.helpdesk.sdk.HDFlowQuestion>() }
    var intakeError by remember { mutableStateOf<String?>(null) }
    var cardText by remember { mutableStateOf("") }
    val inIntake = conversationId == null && intakeLeft.isNotEmpty()
    // Country for the phone question: the chat flow's default until the visitor picks another
    var intakeCountry by remember { mutableStateOf<String?>(null) }
    val phoneCountry = com.helpdesk.sdk.Countries.find(intakeCountry ?: flow?.defaultCountry) ?: com.helpdesk.sdk.Countries.find("IN")!!
    val dial = phoneCountry.dial
    var micError by remember { mutableStateOf<String?>(null) }

    // Left without replying: the proactive message isn't carried into the next new conversation
    DisposableEffect(Unit) { onDispose { if (conversationId == null) store.pendingOutbound.value = null } }

    // Back online: load what was missed in this chat
    val offlineNow by store.offline.collectAsState()
    LaunchedEffect(offlineNow) { if (!offlineNow) conversationId?.let { store.loadMessages(it) } }

    LaunchedEffect(conversationId) {
        val id = conversationId
        if (id == null) {
            // Chat flow on and nothing to ask: the bot starts the conversation with its menu
            // (not when answering a proactive message: that conversation is with its teammate)
            // Opened by presentMessageComposer: their text is in the box, so no bot menu first
            val prefilled = store.composerDraft.value
            if (prefilled != null) {
                store.composerDraft.value = null
                draft = prefilled
            } else if (flow != null && store.pendingOutbound.value == null) {
                val qs = intakeQuestions(store)
                if (qs.isNotEmpty() && intake.isEmpty()) { intakeLeft.clear(); intakeLeft.addAll(qs) }
                else runCatching { store.startChatFlow(emptyMap()) }.onSuccess { conversationId = it.id }.onFailure { error = it.message }
            }
        } else {
            store.loadMessages(id); store.markSeen(id)
        }
    }
    // Keep the latest message in view: whenever the list grows (opening, new messages, bot buttons, typing)
    // Hidden until the chat has scrolled to its last message, so opening it doesn't flash the top first
    var settled by remember(conversationId) { mutableStateOf(conversationId == null) }
    // The chat's messages took over a second to arrive: show the loading animation
    val loadingMessages = conversationId != null && allMessages[conversationId] == null
    var slow by remember(conversationId) { mutableStateOf(false) }
    LaunchedEffect(conversationId) { kotlinx.coroutines.delay(1000); settled = true; slow = true } // never stay hidden
    LaunchedEffect(conversationId) {
        var first = true
        snapshotFlow { listState.layoutInfo.totalItemsCount }.collect { n ->
            if (n <= 1) return@collect
            // Still loading (only the loading animation is listed): the first real scroll comes with the messages
            if (conversationId != null && store.messages.value[conversationId] == null) return@collect
            conversationId?.let { store.markSeen(it) }
            if (first) { listState.scrollToItem(n - 1); listState.scrollBy(100_000f); settled = true } else listState.animateScrollToItem(n - 1)
            first = false
        }
    }
    // Pictures and GIFs grow as they load, pushing the end out of view: stay pinned to the bottom until the
    // person scrolls up themselves (scrolling back to the end pins it again)
    var pinned by remember(conversationId) { mutableStateOf(true) }
    LaunchedEffect(conversationId) {
        listState.interactionSource.interactions.collect { i ->
            if (i is androidx.compose.foundation.interaction.DragInteraction.Start) pinned = false
            if (i is androidx.compose.foundation.interaction.DragInteraction.Stop || i is androidx.compose.foundation.interaction.DragInteraction.Cancel) {
                pinned = !listState.canScrollForward
            }
        }
    }
    LaunchedEffect(conversationId) {
        snapshotFlow { listState.layoutInfo.totalItemsCount to listState.layoutInfo.visibleItemsInfo.sumOf { it.size } }.collect { (n, _) ->
            if (n > 1 && pinned && listState.canScrollForward && !listState.isScrollInProgress) {
                listState.scrollToItem(n - 1)
                listState.scrollBy(100_000f) // to the very end of the last item
            }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            uploading = true; error = null
            runCatching {
                val bytes = withContext(Dispatchers.IO) { jpegBytes(context, uri) }
                store.upload(bytes, "photo-${System.currentTimeMillis()}.jpg", "image/jpeg")
            }.onSuccess { pending += it }.onFailure { error = it.message }
            uploading = false
        }
    }

    // Mic: the system's speech recognizer (it asks for the microphone itself); the words go into the message box
    val speech = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val heard = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()
        if (!heard.isNullOrEmpty()) { draft = if (draft.isEmpty() || draft.endsWith(" ")) draft + heard else "$draft $heard"; micError = null }
        else if (result.resultCode != android.app.Activity.RESULT_CANCELED) micError = l.t("micFailed")
    }
    val speechIntent = remember {
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, java.util.Locale.getDefault().toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PROMPT, l.t("speak"))
        }
    }
    val canDictate = remember { speechIntent.resolveActivity(context.packageManager) != null }

    /** An answer to the current details question (null = skipped). After the last one the conversation starts. */
    fun answerIntake(raw: String?) {
        val q = intakeLeft.firstOrNull() ?: return
        var value = raw?.trim()?.ifEmpty { null }
        if (value == null && q.required) { intakeError = "Please fill this in"; return }
        if (value != null && q.type == "phone") {
            var digits = value.replace(Regex("[\\s()-]"), "")
            // Typed without "+": a local number in the chat flow's default country
            if (!digits.startsWith("+")) digits = "+" + dial + digits.removePrefix("0")
            if (!Regex("^\\+[1-9][0-9]{7,14}$").matches(digits)) { intakeError = "Enter a valid mobile number"; return }
            value = digits
        }
        if (value != null && q.type == "email" && !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$").matches(value)) { intakeError = "Enter a valid email address"; return }
        intakeError = null; cardText = ""
        intake.add(q to value)
        intakeLeft.removeAt(0)
        if (intakeLeft.isNotEmpty()) return
        val answers = intake.mapNotNull { (qq, a) -> a?.let { qq.id to it } }.toMap()
        busy = true
        scope.launch {
            runCatching { store.startChatFlow(answers) }
                .onSuccess { conversationId = it.id }
                .onFailure {
                    // The server refused an answer: ask from the first question again
                    intakeError = it.message
                    intakeLeft.addAll(intake.map { p -> p.first }); intake.clear()
                }
            busy = false
        }
    }

    /** Send the message box, or just [only] (a picked GIF) leaving the typed text where it is. */
    fun send(only: List<HDAttachment>? = null) {
        if (inIntake && only == null) return
        val text = if (only == null) draft.trim() else ""
        val files = only ?: pending.toList()
        if (text.isEmpty() && files.isEmpty()) return
        busy = true; error = null
        if (only == null) { draft = ""; pending.clear() }
        scope.launch {
            runCatching {
                val id = conversationId
                if (id != null) store.send(text, files, id) else conversationId = store.startConversation(text, files).id
            }.onFailure { error = it.message; if (only == null) { draft = text; pending.addAll(files) } }
            busy = false
        }
    }

    if (showGifs) GifPickerSheet(store, l, onDismiss = { showGifs = false }, onPick = { g ->
        showGifs = false
        send(listOf(HDAttachment(name = if (g.title.isBlank() || g.title == "GIF") "GIF" else "${g.title.take(60)}.gif", url = g.url, type = "image")))
    })

    // The teammate helping (the last one who replied), and whether they're online now
    val helper = messages.lastOrNull { it.isTeammateReply }?.sender
    // When they went offline (null while online, or unknown); "Active now" for 5 minutes after leaving, like Intercom
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(60_000); now = System.currentTimeMillis() } }
    val presence = helper?.let { ws?.teammates?.get(it.id) }
    val helperLastSeen = presence?.lastSeen?.let { iso ->
        runCatching { java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSX", java.util.Locale.US).parse(iso)?.time }.getOrNull()
    }
    // The teammate left long ago (Chat header › 3, "hand back"): show your company and line 4/5 instead of "Active 2h ago"
    val handBackMinutes = ws?.chatHeader?.get("lastSeen")?.handBack ?: 30
    val active = helper != null && (if (presence != null) presence.online == true || (helperLastSeen != null && now - helperLastSeen < 300_000)
        else ws?.onlineAgents.orEmpty().any { it.id == helper.id })
    val handedBack = helper != null && !active && handBackMinutes > 0 &&
        (helperLastSeen == null || now - helperLastSeen >= handBackMinutes * 60_000L)
    // Each teammate's first reply gets "Rishi joined the conversation" above it
    val joinedAt = remember(messages) {
        val seen = mutableSetOf<String>()
        messages.filter { it.isTeammateReply && seen.add(it.sender.id) }.map { it.id }.toSet()
    }
    val waiting = conversationId != null && helper == null && !botWaiting && conversation?.isOpen != false && messages.any { it.isFromCustomer }

    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.ime)) {
        // Top bar: back · who you're talking to · close
        Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            RoundButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", onBack)
            Spacer(Modifier.width(12.dp))
            // Settings › Messenger › Chat header: the bot, the teammate who replied last, or your logo and company name
            val closed = conversation?.status == "resolved" || conversation?.status == "closed"
            val botChat = if (conversation == null) flow != null else conversation.botActive
            // Closed: your company, not the teammate
            val person = if (botChat || closed || handedBack) null else helper
            val logo = store.api.absolute(ws?.messenger?.logoUrl)
            Box {
                if (person != null) Avatar(person.name, store.api.absolute(person.avatar), 36.dp, avatarFill(), filled = true)
                else if (logo != null) Avatar(theme.brandName, logo, 36.dp, theme.accent)
                else Avatar(theme.brandName, null, 36.dp, avatarFill(), filled = true)
                if (active && person != null && !closed) Box(Modifier.align(Alignment.BottomEnd).size(11.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surface).padding(2.dp).clip(CircleShape).background(Color(0xFF16A34A)))
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(person?.name ?: theme.brandName, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium, maxLines = 1)
                // 1 bot · 6 closed · 2 teammate online · 3 teammate offline ("Active 15m ago") · 4/5 waiting / away
                val sub: String? = when {
                    botChat -> l.headerLine(ws, "bot", flow?.botSubtitle.orEmpty())
                    closed -> l.headerLine(ws, "closed", l.t("headerClosed"), showByDefault = false)
                    helper != null && !handedBack && active -> l.headerLine(ws, "active", l.t("headerActive"))
                    helper != null && !handedBack -> helperLastSeen?.let { since -> l.headerLine(ws, "lastSeen", l.t("headerLastSeen"))?.replace("{time}", agoShort(now - since)) }
                    else -> theme.greeting
                }
                if (!sub.isNullOrBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            RoundButton(Icons.Filled.Close, "Close", onClose)
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().alpha(if (settled) 1f else 0f).padding(horizontal = 14.dp), state = listState, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (offlineNow && loadingMessages) item {
                Box(Modifier.fillMaxWidth().padding(vertical = 16.dp)) { OfflineNotice(store, store.localizer) }
            } else if (slow && loadingMessages) item {
                Box(Modifier.fillMaxWidth().padding(vertical = 120.dp), contentAlignment = Alignment.Center) {
                    LoadingDots(if (theme.accentIsLight) MaterialTheme.colorScheme.onSurfaceVariant else theme.accent)
                }
            }
            item {
                Text(theme.welcome.ifBlank { theme.greeting }, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp))
            }
            // A tapped proactive message: it opens the conversation; the reply starts it
            val outbound = pendingOutbound
            if (conversationId == null && outbound != null) item { OutboundBubble(outbound, store, theme) }
            // Chat flow details, asked here before the conversation exists (the server then writes the same transcript)
            if (conversationId == null && flow != null && (intake.isNotEmpty() || intakeLeft.isNotEmpty())) {
                flow.welcome?.takeIf { it.isNotBlank() }?.let { w -> item { BotLine(flow.botName, fillDetails(w, intake.size + intakeLeft.size), theme) } }
                intake.forEachIndexed { i, (q, a) ->
                    item(key = "iq$i") { BotLine(flow.botName, q.label, theme) }
                    item(key = "ia$i") { MineLine(a ?: l.t("skip"), theme) }
                }
                // The question being asked: a card with its own box, so it's clear an answer is needed
                intakeLeft.firstOrNull()?.let { q ->
                    item(key = "iq-now-${q.id}") {
                        IntakeCard(q, cardText, { cardText = it; if (intakeError != null) intakeError = null }, intakeError, phoneCountry, { intakeCountry = it }, theme, busy, l,
                            onContinue = { answerIntake(cardText) }, onSkip = { answerIntake(null) })
                    }
                }
            }
            items(messages, key = { it.id }) { m ->
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (m.id in joinedAt) JoinedLine(m.sender.name, store.api.absolute(m.sender.avatar), theme, l)
                    if (m.metadataType == "csat_request" && conversation != null) RatingCard(store, conversation, theme, l)
                    else MessageRow(m, theme, store, l)
                    // Help articles shared in this message: open in the app's help center
                    if (m.linkedArticles.isNotEmpty()) ArticleLinks(m.linkedArticles, theme, onOpenArticle)
                }
            }
            if (buttons.isNotEmpty() && conversationId != null) item {
                FlowButtons(buttons, theme, flowBusy) { b ->
                    scope.launch {
                        flowBusy = true
                        runCatching { store.flowAction(b, conversationId!!) }.onFailure { error = it.message }
                        flowBusy = false
                    }
                }
            }
            if (who != null) item { Text(l.t("typing", mapOf("name" to who)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        if (waiting) {
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Avatar(theme.brandName, store.api.absolute(ws?.messenger?.logoUrl), 22.dp, theme.accent)
                Spacer(Modifier.width(8.dp))
                Text(l.t("waitingTeammate"), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        // Composer: a rounded box with the text on top and the tools below
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).clip(RoundedCornerShape(22.dp))
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(22.dp)).padding(horizontal = 6.dp, vertical = 4.dp),
        ) {
            micError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)) }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)) }
            if (pending.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(6.dp)) {
                pending.forEach { a ->
                    Text("${a.name}  ✕", style = MaterialTheme.typography.labelSmall,
                        modifier = Modifier.clip(RoundedCornerShape(50)).background(MaterialTheme.colorScheme.surfaceVariant).clickable { pending.remove(a) }.padding(horizontal = 8.dp, vertical = 4.dp))
                }
            }
            TextField(
                value = draft,
                onValueChange = { draft = it; conversationId?.let { id -> if (it.isNotEmpty()) store.userIsTyping(id) } },
                // Locked while a details question is open: it's answered in its card above
                enabled = !botWaiting && !inIntake,
                placeholder = { Text(if (inIntake) flow?.detailsPlaceholder.orEmpty() else if (botWaiting) flow?.menuPlaceholder.orEmpty() else l.t("askQuestion")) },
                maxLines = 5,
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent, disabledContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, disabledIndicatorColor = Color.Transparent),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (ws?.messengerInputs?.files != false && !inIntake) {
                    IconButton(onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = !uploading && !botWaiting) {
                        if (uploading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        else Icon(PaperclipIcon, "Attach a photo", tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp).rotate(45f))
                    }
                }
                if (ws?.messengerInputs?.gifs == true && !inIntake) {
                    IconButton(onClick = { showGifs = true }, enabled = !botWaiting && !busy) {
                        Text(l.t("gif"), fontSize = 11.sp, fontWeight = FontWeight.Black, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.border(1.5.dp, MaterialTheme.colorScheme.onSurfaceVariant, RoundedCornerShape(4.dp)).padding(horizontal = 4.dp, vertical = 1.dp))
                    }
                }
                if (canDictate && ws?.messengerInputs?.mic != false && !inIntake) {
                    IconButton(onClick = { micError = null; runCatching { speech.launch(speechIntent) }.onFailure { micError = l.t("micFailed") } }, enabled = !botWaiting) {
                        Icon(MicIcon, l.t("speak"), tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
                    }
                }
                Spacer(Modifier.weight(1f))
                val canSend = !botWaiting && !busy && !uploading && (draft.isNotBlank() || pending.isNotEmpty())
                IconButton(onClick = { send() }, enabled = canSend) {
                    Box(Modifier.size(38.dp).clip(CircleShape).background(if (canSend) theme.accent else MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
                        Icon(SendArrowIcon, "Send", tint = if (canSend) Color.White else MaterialTheme.colorScheme.outline, modifier = Modifier.size(20.dp))
                    }
                }
            }
        }
    }
}

/** The details question being asked, as a card in the chat: the question, a box, Continue (and Skip when optional). */
@Composable
private fun IntakeCard(
    q: com.helpdesk.sdk.HDFlowQuestion, text: String, onText: (String) -> Unit, error: String?,
    country: com.helpdesk.sdk.Countries.Country, onCountry: (String) -> Unit,
    theme: MessengerTheme, busy: Boolean, l: Localizer, onContinue: () -> Unit, onSkip: () -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    if (picking) CountryPickerSheet(country.code, onPick = { onCountry(it); picking = false }, onDismiss = { picking = false })
    val focus = remember { androidx.compose.ui.focus.FocusRequester() }
    LaunchedEffect(q.id) { runCatching { focus.requestFocus() } }
    val onAccent = if (theme.accent.luminance() > 0.6f) Color.Black else Color.White
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp))
            .background(if (isSystemInDarkTheme()) Color(0xFF2B2B2B) else Color(0xFFF3F3F3)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(q.label + if (q.required) " *" else "", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        OutlinedTextField(
            value = text, onValueChange = onText, singleLine = true,
            placeholder = { Text(q.placeholder.orEmpty()) },
            // Country code: the chat flow's default, any country in the world on tap
            leadingIcon = if (q.type == "phone") ({
                Row(Modifier.clickable { picking = true }.padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(com.helpdesk.sdk.Countries.flag(country.code) + " +" + country.dial, color = MaterialTheme.colorScheme.onSurface)
                    Text(" ▾", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
                }
            }) else null,
            isError = error != null,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                keyboardType = when (q.type) {
                    "phone" -> androidx.compose.ui.text.input.KeyboardType.Phone
                    "email" -> androidx.compose.ui.text.input.KeyboardType.Email
                    else -> androidx.compose.ui.text.input.KeyboardType.Text
                },
                capitalization = if (q.type == "name") androidx.compose.ui.text.input.KeyboardCapitalization.Words else androidx.compose.ui.text.input.KeyboardCapitalization.None,
                imeAction = androidx.compose.ui.text.input.ImeAction.Done,
            ),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { onContinue() }),
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = theme.accent, focusedContainerColor = MaterialTheme.colorScheme.surface, unfocusedContainerColor = MaterialTheme.colorScheme.surface),
            modifier = Modifier.fillMaxWidth().focusRequester(focus),
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = onContinue, enabled = !busy, shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = theme.accent, contentColor = onAccent),
                modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                Text(if (busy) l.t("submitting") else l.t("continue"), fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
            }
            if (!q.required) TextButton(onClick = onSkip, enabled = !busy) { Text(l.t("skip"), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

/** Every country with its calling code, searchable by name, code or number. */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun CountryPickerSheet(selected: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val q = query.trim().lowercase().removePrefix("+")
    val list = if (q.isEmpty()) com.helpdesk.sdk.Countries.all
        else com.helpdesk.sdk.Countries.all.filter { it.name.lowercase().contains(q) || it.code.lowercase() == q || it.dial.startsWith(q) }
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = onDismiss, sheetState = androidx.compose.material3.rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Text("Country code", fontWeight = FontWeight.SemiBold, fontSize = 18.sp, modifier = Modifier.padding(bottom = 10.dp))
            OutlinedTextField(query, { query = it }, singleLine = true, placeholder = { Text("Search country or code") },
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
            LazyColumn(Modifier.fillMaxWidth().height(520.dp).padding(top = 8.dp)) {
                items(list, key = { it.code }) { c ->
                    Row(Modifier.fillMaxWidth().clickable { onPick(c.code) }.padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(com.helpdesk.sdk.Countries.flag(c.code), fontSize = 20.sp)
                        Spacer(Modifier.width(12.dp))
                        Text(c.name, modifier = Modifier.weight(1f))
                        Text("+${c.dial}", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (c.code == selected) { Spacer(Modifier.width(8.dp)); Text("✓", color = MaterialTheme.colorScheme.primary) }
                    }
                }
            }
        }
    }
}

/** {details} in the chat flow welcome: how many questions this person is asked (details the app passed are skipped). */
internal fun fillDetails(text: String, count: Int): String =
    text.replace("{details}", if (count == 1) "1 quick detail" else if (count > 1) "$count quick details" else "a few quick details")

/** A chat flow line from the bot, drawn like its messages (details questions asked in the chat). */
@Composable
private fun BotLine(name: String, text: String, theme: MessengerTheme) {
    Row(Modifier.fillMaxWidth()) {
        Column(
            Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(22.dp))
                .background(if (isSystemInDarkTheme()) Color(0xFF2B2B2B) else Color(0xFFF3F3F3))
                .padding(horizontal = 18.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(name, null, 24.dp, avatarFill(), filled = true)
                Spacer(Modifier.width(8.dp))
                Text(name, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
            Text(richText(text, theme.accent), color = MaterialTheme.colorScheme.onSurface, fontSize = 17.sp, lineHeight = 24.sp)
        }
    }
}

/** The visitor's answer to a details question, drawn like their messages. */
@Composable
private fun MineLine(text: String, theme: MessengerTheme) {
    val onAccent = if (theme.bubble.luminance() > 0.6f) Color.Black else Color.White
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Text(text, color = onAccent, fontSize = 17.sp,
            modifier = Modifier.clip(RoundedCornerShape(22.dp)).background(theme.bubble).padding(horizontal = 18.dp, vertical = 14.dp))
    }
}

/** The proactive message a new conversation answers, drawn like a teammate's reply. */
@Composable
private fun OutboundBubble(o: HDOutbound, store: MessengerStore, theme: MessengerTheme) {
    val name = o.sender?.name ?: theme.brandName
    Row(Modifier.fillMaxWidth()) {
        Column(
            Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(22.dp))
                .background(if (isSystemInDarkTheme()) Color(0xFF2B2B2B) else Color(0xFFF3F3F3))
                .padding(horizontal = 18.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(name, store.api.absolute(o.sender?.avatar), 24.dp, avatarFill(), filled = true)
                Spacer(Modifier.width(8.dp))
                Text(name, fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
            Text(richText(o.body, theme.accent), color = MaterialTheme.colorScheme.onSurface, fontSize = 17.sp, lineHeight = 24.sp)
        }
    }
}

/** A paperclip, as on iOS (material-icons-core has none); drawn upright and tilted where it's used. */
private val PaperclipIcon: androidx.compose.ui.graphics.vector.ImageVector by lazy {
    androidx.compose.ui.graphics.vector.ImageVector.Builder("Paperclip", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString(
            "M16.5,6v11.5c0,2.21 -1.79,4 -4,4s-4,-1.79 -4,-4V5c0,-1.38 1.12,-2.5 2.5,-2.5s2.5,1.12 2.5,2.5v10.5c0,0.55 -0.45,1 -1,1s-1,-0.45 -1,-1V6H10v9.5c0,1.38 1.12,2.5 2.5,2.5s2.5,-1.12 2.5,-2.5V5c0,-2.21 -1.79,-4 -4,-4S7,2.79 7,5v12.5c0,3.04 2.46,5.5 5.5,5.5s5.5,-2.46 5.5,-5.5V6h-1.5z").toNodes(),
            fill = androidx.compose.ui.graphics.SolidColor(Color.Black))
    }.build()
}

/** The send button's arrow, as on iOS (an arrow, not a chevron). */
private val SendArrowIcon: androidx.compose.ui.graphics.vector.ImageVector by lazy {
    androidx.compose.ui.graphics.vector.ImageVector.Builder("SendArrow", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString(
            "M4,12l1.41,1.41L11,7.83V20h2V7.83l5.58,5.59L20,12l-8,-8 -8,8z").toNodes(),
            fill = androidx.compose.ui.graphics.SolidColor(Color.Black))
    }.build()
}

/** A microphone (material-icons-core has none). */
private val MicIcon: androidx.compose.ui.graphics.vector.ImageVector by lazy {
    androidx.compose.ui.graphics.vector.ImageVector.Builder("Mic", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString(
            "M12,14c1.66,0 3,-1.34 3,-3V5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6c0,1.66 1.34,3 3,3zM17.3,11c0,3 -2.54,5.1 -5.3,5.1S6.7,14 6.7,11H5c0,3.41 2.72,6.23 6,6.72V21h2v-3.28c3.28,-0.48 6,-3.3 6,-6.72h-1.7z").toNodes(),
            fill = androidx.compose.ui.graphics.SolidColor(Color.Black))
    }.build()
}

/** "(R) Rishi joined the conversation" */
@Composable
private fun JoinedLine(name: String, avatar: String?, theme: MessengerTheme, l: Localizer) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        Avatar(name, avatar, 24.dp, avatarFill(), filled = true)
        Spacer(Modifier.width(8.dp))
        val text = l.t("joined", mapOf("name" to name))
        val i = text.indexOf(name)
        Text(androidx.compose.ui.text.buildAnnotatedString {
            if (i >= 0) {
                append(text.substring(0, i))
                pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)); append(name); pop()
                append(text.substring(i + name.length))
            } else append(text)
        }, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Photos are sent as JPEG, scaled to at most 2048 px. */
private fun jpegBytes(context: android.content.Context, uri: Uri): ByteArray {
    val raw = context.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
    val bmp = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return raw
    val scale = minOf(1f, 2048f / maxOf(bmp.width, bmp.height))
    val scaled = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
    return ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
}

@Composable
private fun MessageRow(m: HDMessage, theme: MessengerTheme, store: MessengerStore, l: Localizer) {
    if (m.isSystemLine) {
        Text(m.content, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp))
        return
    }
    val mine = m.isFromCustomer
    val onAccent = if (theme.bubble.luminance() > 0.6f) Color.Black else Color.White
    // Only pictures or GIFs: shown on their own, without the coloured bubble around them
    val files = m.attachments.orEmpty()
    val pictureOnly = m.content.isEmpty() && files.isNotEmpty() && files.all { it.isImage }
    val bubbleColor = if (mine) theme.bubble else if (theme.bubbleClassic) MaterialTheme.colorScheme.surface else if (isSystemInDarkTheme()) Color(0xFF2B2B2B) else Color(0xFFF3F3F3)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
        Column(
            Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(22.dp))
                .then(if (theme.bubbleClassic && !mine && !pictureOnly) Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(22.dp)) else Modifier)
                .background(if (pictureOnly) Color.Transparent else bubbleColor)
                .padding(horizontal = if (pictureOnly) 0.dp else 18.dp, vertical = if (pictureOnly) 0.dp else 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (!mine) Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(m.sender.name, store.api.absolute(m.sender.avatar), 24.dp, avatarFill(), filled = true)
                Spacer(Modifier.width(8.dp))
                Text("${m.sender.name} • ${timeLabel(m.instant, l)}", fontSize = 15.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
            }
            m.attachments.orEmpty().forEach { a ->
                val url = store.api.absolute(a.url)
                // GIFs play (through the SDK's own image loader)
                // Pictures and GIFs fill a 240-wide frame (keeping their shape), as on iOS, however small the file is
                if (a.isImage && url != null) RemoteImage(url, Modifier.width(240.dp).heightIn(max = 280.dp).clip(RoundedCornerShape(if (pictureOnly) 18.dp else 12.dp)))
                else Text("📄 ${a.name}", color = if (mine) onAccent else theme.accent)
            }
            if (m.content.isNotEmpty()) Text(richText(m.content, if (mine) onAccent else theme.accent), color = if (mine) onAccent else MaterialTheme.colorScheme.onSurface,
                fontSize = 17.sp, lineHeight = 24.sp, letterSpacing = 0.sp)
        }
    }
}

@Composable
private fun FlowButtons(buttons: List<FlowButton>, theme: MessengerTheme, busy: Boolean, onTap: (FlowButton) -> Unit) {
    Column(Modifier.fillMaxWidth().alpha(if (busy) 0.5f else 1f), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        buttons.filter { !it.isNav }.forEach { b ->
            // A light brand colour (e.g. yellow) can't be read as text: dark text on a soft tint of it instead
            Text(b.label, color = if (theme.accentIsLight) MaterialTheme.colorScheme.onSurface else theme.accent, fontWeight = FontWeight.Medium, textAlign = TextAlign.End,
                modifier = Modifier.clip(RoundedCornerShape(18.dp))
                    .background(if (theme.accentIsLight) theme.accent.copy(alpha = 0.18f) else Color.Transparent)
                    .border(1.2.dp, theme.accent, RoundedCornerShape(18.dp))
                    .clickable(enabled = !busy) { onTap(b) }.padding(horizontal = 14.dp, vertical = 9.dp))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            buttons.filter { it.isNav }.forEach { b -> TextButton(onClick = { onTap(b) }, enabled = !busy) { Text(b.label, color = MaterialTheme.colorScheme.onSurfaceVariant) } }
        }
    }
}

private val FACES = listOf("😞", "🙁", "😐", "🙂", "😍")

/** "How would you rate the help you received?" with five faces, then an optional comment. */
@Composable
private fun RatingCard(store: MessengerStore, conversation: HDConversation, theme: MessengerTheme, l: Localizer) {
    var picked by remember { mutableStateOf<Int?>(null) }
    var comment by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val rated = conversation.rating?.score
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceVariant).padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(if (rated != null || sent) l.t("rateThanks") else l.t("rateTitle"), fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            (1..5).forEach { score ->
                val chosen = (rated ?: picked) == score
                Text(FACES[score - 1], fontSize = 28.sp, modifier = Modifier.clip(CircleShape)
                    .background(if (chosen) theme.accent.copy(alpha = 0.18f) else Color.Transparent)
                    .alpha(if (rated != null && !chosen) 0.35f else 1f)
                    .clickable(enabled = rated == null && !sent) { picked = score }.padding(8.dp))
            }
        }
        val p = picked
        if (rated == null && !sent && p != null) {
            OutlinedTextField(comment, { comment = it }, placeholder = { Text(l.t("rateComment")) }, maxLines = 4, modifier = Modifier.fillMaxWidth())
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            Button(onClick = {
                scope.launch {
                    busy = true
                    runCatching { store.rate(conversation.id, p, comment.ifBlank { null }) }.onSuccess { sent = true }.onFailure { error = it.message }
                    busy = false
                }
            }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = theme.accent), modifier = Modifier.fillMaxWidth()) {
                Text(if (busy) l.t("submitting") else l.t("submit"))
            }
        }
    }
}


/** 15m, 2h, 3d */
private fun agoShort(ms: Long): String {
    val min = maxOf(1L, ms / 60_000)
    if (min < 60) return "${min}m"
    val h = min / 60
    return if (h < 24) "${h}h" else "${h / 24}d"
}


/** Help article cards under a message; tapping one opens the article inside the Messenger. */
@Composable
private fun ArticleLinks(articles: List<com.helpdesk.sdk.HDArticleLink>, theme: MessengerTheme, onOpen: (String) -> Unit) {
    Column(Modifier.padding(start = 36.dp).widthIn(max = 300.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        articles.forEach { a ->
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surface)
                    .border(0.5.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
                    .clickable { onOpen(a.id) }.padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(theme.accent.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                    Icon(BookIcon, null, Modifier.size(16.dp), tint = theme.accent)
                }
                Spacer(Modifier.width(10.dp))
                Text(a.title, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.width(4.dp))
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
