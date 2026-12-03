package com.helpdesk.demo

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.helpdesk.sdk.HelpDesk
import com.helpdesk.sdk.HelpDeskUser

/** A tiny host app for trying the HelpDesk SDK. The emulator reaches the Mac's localhost at 10.0.2.2. */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        val prefs = getSharedPreferences("demo", Context.MODE_PRIVATE)
        // Set up before reading a tapped notification, so it can open its conversation
        prefs.getString("appId", null)?.takeIf { it.isNotEmpty() }?.let {
            HelpDesk.setup(applicationContext, it, prefs.getString("server", "http://10.0.2.2:3000")!!)
        }
        handleNotification(intent)
        setContent {
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    var server by remember { mutableStateOf(prefs.getString("server", "http://10.0.2.2:3000")!!) }
                    var appId by remember { mutableStateOf(prefs.getString("appId", "")!!) }
                    var userId by remember { mutableStateOf(prefs.getString("userId", "")!!) }
                    var name by remember { mutableStateOf(prefs.getString("name", "")!!) }
                    var email by remember { mutableStateOf(prefs.getString("email", "")!!) }
                    var ready by remember { mutableStateOf(false) }
                    var unread by remember { mutableIntStateOf(0) }
                    fun setup() {
                        prefs.edit().putString("server", server).putString("appId", appId).apply()
                        HelpDesk.setup(applicationContext, appId, server)
                        HelpDesk.onUnreadCountChange = { unread = it }
                        ready = true
                    }
                    // A saved App ID: set up once at launch (not while typing a new one)
                    androidx.compose.runtime.LaunchedEffect(Unit) {
                        if (appId.isNotEmpty()) { HelpDesk.onUnreadCountChange = { unread = it }; ready = true }
                    }
                    Column(Modifier.verticalScroll(rememberScrollState()).systemBarsPadding().padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("HelpDesk demo", style = MaterialTheme.typography.headlineMedium)
                        OutlinedTextField(server, { server = it }, label = { Text("Server") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(appId, { appId = it }, label = { Text("App ID") }, modifier = Modifier.fillMaxWidth())
                        Button(onClick = ::setup, enabled = appId.isNotEmpty()) { Text(if (ready) "Set up again" else "Set up") }
                        Text("Signed-in user (optional)", style = MaterialTheme.typography.titleSmall)
                        OutlinedTextField(userId, { userId = it }, label = { Text("User ID") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(name, { name = it }, label = { Text("Name") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(email, { email = it }, label = { Text("Email") }, modifier = Modifier.fillMaxWidth())
                        Button(onClick = {
                            prefs.edit().putString("userId", userId).putString("name", name).putString("email", email).apply()
                            HelpDesk.loginUser(HelpDeskUser(userId, email.ifEmpty { null }, name.ifEmpty { null }))
                        }, enabled = ready && userId.isNotEmpty()) { Text("Log in") }
                        OutlinedButton(onClick = { HelpDesk.logout() }, enabled = ready) { Text("Log out") }
                        Button(onClick = { HelpDesk.present(this@MainActivity) }, enabled = ready, modifier = Modifier.fillMaxWidth()) {
                            Text(if (unread > 0) "Open Messenger ($unread unread)" else "Open Messenger")
                        }
                        OutlinedButton(onClick = { HelpDesk.presentMessageComposer(this@MainActivity, "Hi, I need help with my order") }, enabled = ready, modifier = Modifier.fillMaxWidth()) {
                            Text("New message (prefilled)")
                        }
                        // Ticks off a checklist task that's done by this event (Settings › Proactive messages › Checklist)
                        OutlinedButton(onClick = { HelpDesk.logEvent("invited_teammate") }, enabled = ready, modifier = Modifier.fillMaxWidth()) {
                            Text("Log event “invited_teammate”")
                        }
                        Text("SDK ${HelpDesk.sdkVersion}", style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleNotification(intent)
    }

    /** A tapped FCM notification opens this activity with its data as extras. */
    private fun handleNotification(intent: Intent?) {
        val extras = intent?.extras ?: return
        val data = extras.keySet().associateWith { extras.getString(it).orEmpty() }
        if (HelpDesk.isHelpDeskPush(data)) HelpDesk.handlePush(this, data)
    }
}
