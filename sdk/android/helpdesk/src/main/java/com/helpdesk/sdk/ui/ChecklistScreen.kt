package com.helpdesk.sdk.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.helpdesk.sdk.HDChecklistTask
import com.helpdesk.sdk.HDOutbound
import com.helpdesk.sdk.Localizer
import com.helpdesk.sdk.MessengerStore

/** A checklist's progress bar. */
@Composable
internal fun ChecklistBar(done: Int, total: Int, accent: Color, modifier: Modifier = Modifier) {
    val frac by animateFloatAsState(if (total > 0) done.toFloat() / total else 0f, tween(300), label = "checklist")
    Box(modifier.height(6.dp).clip(CircleShape).background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.1f))) {
        Box(Modifier.fillMaxWidth(frac).height(6.dp).clip(CircleShape).background(accent))
    }
}

/** The checklist's card on the Messenger home: title, progress, opens the tasks. */
@Composable
internal fun ChecklistCard(list: HDOutbound, accent: Color, l: Localizer) {
    val tasks = list.tasks.orEmpty()
    val done = tasks.count { it.done }
    Row(Modifier.fillMaxWidth().padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(list.title.orEmpty(), fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            Spacer(Modifier.height(4.dp))
            Text(if (done == tasks.size) l.t("allDone") else l.t("checklistProgress", mapOf("done" to "$done", "total" to "${tasks.size}")),
                fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(10.dp))
            ChecklistBar(done, tasks.size, accent, Modifier.fillMaxWidth())
        }
        Spacer(Modifier.width(12.dp))
        Icon(Icons.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** The open checklist: every task, the next one open, with its button and "Mark as done". */
@Composable
internal fun ChecklistScreen(store: MessengerStore, theme: MessengerTheme, l: Localizer, onBack: () -> Unit) {
    val list by store.checklist.collectAsState()
    val context = LocalContext.current
    var open by remember { mutableStateOf(store.checklist.value?.tasks?.firstOrNull { !it.done }?.id) }
    LaunchedEffect(list == null) { if (list == null) onBack() }
    val accent = theme.accent
    val onAccent = if (accent.luminance() > 0.6f) Color.Black else Color.White
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant)) {
        Bar("", onBack = onBack)
        val c = list ?: return@Column
        val tasks = c.tasks.orEmpty()
        val done = tasks.count { it.done }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Card {
                Column(Modifier.fillMaxWidth().padding(18.dp)) {
                    Text(c.title.orEmpty(), fontWeight = FontWeight.Bold, fontSize = 20.sp)
                    if (c.body.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(richText(c.body, accent), fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ChecklistBar(done, tasks.size, accent, Modifier.weight(1f))
                        Spacer(Modifier.width(10.dp))
                        Text("$done/${tasks.size}", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Spacer(Modifier.height(6.dp))
                    tasks.forEachIndexed { i, task ->
                        TaskRow(task, expanded = open == task.id, accent = accent, onAccent = onAccent, l = l,
                            onToggle = { open = if (open == task.id) null else task.id },
                            onAction = { url ->
                                if (task.doneWhen == "click") store.checklistTaskDone(task.id)
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                            },
                            onMarkDone = {
                                store.checklistTaskDone(task.id)
                                open = tasks.firstOrNull { !it.done && it.id != task.id }?.id
                            })
                        if (i < tasks.lastIndex) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
            }
            // Hide it for good (the team sees it as dismissed)
            Spacer(Modifier.height(16.dp))
            Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable { store.hideChecklist() }.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Close, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(4.dp))
                Text(l.t("hideChecklist"), fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun TaskRow(
    task: HDChecklistTask, expanded: Boolean, accent: Color, onAccent: Color, l: Localizer,
    onToggle: () -> Unit, onAction: (String) -> Unit, onMarkDone: () -> Unit,
) {
    val arrow by animateFloatAsState(if (expanded) 180f else 0f, tween(200), label = "arrow")
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(22.dp).clip(CircleShape)
                    .then(if (task.done) Modifier.background(accent) else Modifier.border(1.5.dp, MaterialTheme.colorScheme.outline, CircleShape)),
                contentAlignment = Alignment.Center,
            ) { if (task.done) Icon(Icons.Filled.Check, null, Modifier.size(14.dp), tint = onAccent) }
            Spacer(Modifier.width(12.dp))
            Text(task.title, Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.Medium,
                color = if (task.done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                textDecoration = if (task.done) TextDecoration.LineThrough else null)
            Icon(Icons.Filled.KeyboardArrowDown, null, Modifier.size(20.dp).rotate(arrow), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        AnimatedVisibility(expanded) {
            Column(Modifier.padding(start = 34.dp, top = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                task.body?.takeIf { it.isNotBlank() }?.let { Text(richText(it, accent), fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                if (!task.done) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    task.action?.let { a ->
                        Box(Modifier.height(34.dp).clip(CircleShape).background(accent).clickable { onAction(a.url) }.padding(horizontal = 16.dp),
                            contentAlignment = Alignment.Center) { Text(a.label, color = onAccent, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
                    }
                    if (task.doneWhen == "click") {
                        Text(l.t("markDone"), fontSize = 15.sp, fontWeight = FontWeight.Medium,
                            modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = onMarkDone).padding(4.dp))
                    }
                }
            }
        }
    }
}
