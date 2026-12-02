package com.helpdesk.sdk.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.Text
import com.helpdesk.sdk.HelpDesk

/** The Messenger, full screen. Opened with HelpDesk.present(context). */
class MessengerActivity : ComponentActivity() {
    override fun onResume() { super.onResume(); HelpDesk.store?.messengerVisible = true }
    override fun onPause() { super.onPause(); HelpDesk.store?.messengerVisible = false }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val store = HelpDesk.store
        setContent {
            if (store == null) Text("Call HelpDesk.setup(context, appId, server) first.")
            else MessengerApp(store, onClose = { finish() })
        }
    }
}
