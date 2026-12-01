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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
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
internal fun ChatScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, startId: String?, onBack: () -> Unit) {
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

    LaunchedEffect(conversationId) {
        val id = conversationId
        if (id == null) {
            // Chat flow on and nothing to ask: the bot starts the conversation with its menu
            if (flow != null) runCatching { store.startChatFlow(emptyMap()) }.onSuccess { conversationId = it.id }.onFailure { error = it.message }
        } else {
            store.loadMessages(id); store.markSeen(id)
        }
    }
    val rowCount = messages.size + (if (buttons.isNotEmpty()) 1 else 0) + (if (who != null) 1 else 0) + 1
    LaunchedEffect(rowCount, conversationId) {
        conversationId?.let { store.markSeen(it) }
        delay(120)
        listState.animateScrollToItem(maxOf(0, rowCount - 1))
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

    fun send() {
        val text = draft.trim()
        val files = pending.toList()
        if (text.isEmpty() && files.isEmpty()) return
        busy = true; error = null; draft = ""; pending.clear()
        scope.launch {
            runCatching {
                val id = conversationId
                if (id != null) store.send(text, files, id) else conversationId = store.startConversation(text, files).id
            }.onFailure { error = it.message; draft = text; pending.addAll(files) }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.ime)) {
        Bar(conversation?.title?.takeIf { it.isNotEmpty() } ?: theme.brandName, onBack = onBack)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 14.dp), state = listState, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Avatar(theme.brandName, store.api.absolute(ws?.messenger?.logoUrl), 44.dp, theme.accent)
                    Text(theme.brandName, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
                    Text(theme.greeting, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                }
            }
            items(messages, key = { it.id }) { m ->
                if (m.metadataType == "csat_request" && conversation != null) RatingCard(store, conversation, theme, l)
                else MessageRow(m, theme, store)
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
        // Composer
        Surface(tonalElevation = 2.dp) {
            Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(4.dp)) }
                if (pending.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(4.dp)) {
                    pending.forEach { a ->
                        Text("${a.name}  ✕", style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.clip(RoundedCornerShape(50)).background(MaterialTheme.colorScheme.surfaceVariant).clickable { pending.remove(a) }.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                }
                Row(verticalAlignment = Alignment.Bottom) {
                    if (ws?.messengerInputs?.files != false) {
                        IconButton(onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = !uploading && !botWaiting) {
                            if (uploading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Icon(Icons.Filled.Add, "Attach a photo", tint = theme.accent)
                        }
                    }
                    TextField(
                        value = draft,
                        onValueChange = { draft = it; conversationId?.let { id -> if (it.isNotEmpty()) store.userIsTyping(id) } },
                        enabled = !botWaiting,
                        placeholder = { Text(if (botWaiting) flow?.menuPlaceholder.orEmpty() else l.t("message")) },
                        maxLines = 5,
                        shape = RoundedCornerShape(20.dp),
                        colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, disabledIndicatorColor = Color.Transparent),
                        modifier = Modifier.weight(1f),
                    )
                    val canSend = !botWaiting && !busy && !uploading && (draft.isNotBlank() || pending.isNotEmpty())
                    IconButton(onClick = ::send, enabled = canSend) {
                        Box(Modifier.size(36.dp).clip(CircleShape).background(if (canSend) theme.accent else Color.Gray.copy(alpha = 0.4f)), contentAlignment = Alignment.Center) {
                            Icon(Icons.AutoMirrored.Filled.Send, "Send", tint = Color.White, modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
        }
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
private fun MessageRow(m: HDMessage, theme: MessengerTheme, store: MessengerStore) {
    if (m.isSystemLine) {
        Text(m.content, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp))
        return
    }
    val mine = m.isFromCustomer
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start, verticalAlignment = Alignment.Bottom) {
        if (!mine) { Avatar(m.sender.name, store.api.absolute(m.sender.avatar), 28.dp, theme.accent); Spacer(Modifier.width(8.dp)) }
        Column(horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
            Column(
                Modifier.widthIn(max = 290.dp).clip(RoundedCornerShape(18.dp))
                    .background(if (mine) theme.accent else MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 13.dp, vertical = 9.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                m.attachments.orEmpty().forEach { a ->
                    val url = store.api.absolute(a.url)
                    if (a.isImage && url != null) AsyncImage(url, null, Modifier.widthIn(max = 220.dp).heightIn(max = 260.dp).clip(RoundedCornerShape(12.dp)))
                    else Text("📄 ${a.name}", color = if (mine) Color.White else theme.accent)
                }
                if (m.content.isNotEmpty()) Text(richText(m.content, if (mine) Color.White else theme.accent), color = if (mine) Color.White else MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyLarge)
            }
            if (!mine) Text("${m.sender.name} · ${relativeTime(m.instant)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 2.dp))
        }
    }
}

@Composable
private fun FlowButtons(buttons: List<FlowButton>, theme: MessengerTheme, busy: Boolean, onTap: (FlowButton) -> Unit) {
    Column(Modifier.fillMaxWidth().alpha(if (busy) 0.5f else 1f), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        buttons.filter { !it.isNav }.forEach { b ->
            Text(b.label, color = theme.accent, fontWeight = FontWeight.Medium, textAlign = TextAlign.End,
                modifier = Modifier.clip(RoundedCornerShape(18.dp)).border(1.2.dp, theme.accent, RoundedCornerShape(18.dp))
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

