package com.helpdesk.sdk

import android.content.Context
import android.content.Intent
import android.util.Log
import com.helpdesk.sdk.ui.MessengerActivity

/**
 * A signed-in user of your app. [userId] is your own id for them; [userHash] is the HMAC-SHA256 of [userId] made on
 * your server with a key from Settings › Security › Messenger (required when identity verification is enforced).
 */
data class HelpDeskUser(
    val userId: String,
    val email: String? = null,
    val name: String? = null,
    val phone: String? = null,
    val userHash: String? = null,
)

/**
 * The help desk Messenger for Android.
 *
 * ```kotlin
 * // Application.onCreate
 * HelpDesk.setup(this, appId = "abc123", server = "https://help.example.com")
 *
 * // When someone signs in
 * HelpDesk.loginUser(HelpDeskUser(userId = "42", email = "asha@example.com", name = "Asha", userHash = hash))
 *
 * // Open the Messenger
 * HelpDesk.present(context)
 *
 * // When they sign out
 * HelpDesk.logout()
 * ```
 */
object HelpDesk {
    const val sdkVersion = BuildConfig.SDK_VERSION

    @Volatile internal var store: MessengerStore? = null
    private var banner: com.helpdesk.sdk.ui.InAppBanner? = null

    /** Call once (e.g. in Application.onCreate) with your App ID and your help desk's address. */
    @JvmStatic
    fun setup(context: Context, appId: String, server: String) {
        store?.shutdown()
        // The screen showing now, so a banner can appear before the person moves to another one
        val showing = banner?.currentActivity ?: (context as? android.app.Activity)
        banner?.stop()
        val s = MessengerStore(context, appId, server).also { it.boot() }
        store = s
        // New replies while the Messenger is closed show as a card over the app
        (context.applicationContext as? android.app.Application)?.let { app -> banner = com.helpdesk.sdk.ui.InAppBanner(app, s).also { it.start(showing) } }
    }

    /** Someone signed in to your app: their conversations follow them across devices. */
    @JvmStatic
    fun loginUser(user: HelpDeskUser) { requireSetup()?.login(user) }

    /** Use the Messenger without a signed-in user (the default after [setup]). */
    @JvmStatic
    fun loginUnidentifiedUser() { requireSetup()?.login(null) }

    /**
     * Update the signed-in user's name, email or phone, and/or custom attributes.
     *
     * Attributes work for signed-in users and anonymous visitors. Values are text, numbers or true/false, and only
     * attributes set up in the dashboard (Settings › People data) are kept, e.g.
     * `HelpDesk.updateUser(attributes = mapOf("plan" to "pro", "seats" to 5))`.
     */
    @JvmStatic
    @JvmOverloads
    fun updateUser(email: String? = null, name: String? = null, phone: String? = null, attributes: Map<String, Any?>? = null) {
        val s = requireSetup() ?: return
        if (!attributes.isNullOrEmpty()) s.updateAttributes(attributes)
        if (email == null && name == null && phone == null) return
        val u = s.user ?: return
        s.login(u.copy(email = email ?: u.email, name = name ?: u.name, phone = phone ?: u.phone))
    }

    /**
     * Record that something happened in your app, e.g. `HelpDesk.logEvent("checkout_failed")`. The contact in the
     * dashboard shows each event's count and when it last happened.
     */
    @JvmStatic
    fun logEvent(name: String) { requireSetup()?.logEvent(name) }

    /** Someone signed out: forget them on this device and start over as a new visitor. */
    @JvmStatic
    fun logout() { requireSetup()?.logout() }

    internal val inAppVisible = kotlinx.coroutines.flow.MutableStateFlow(true)

    /**
     * Show or hide in-app messages (a teammate's new reply at the bottom, proactive banners and carousels) over your app.
     * Visible by default, on every screen. Hide them on screens where they'd get in the way (checkout, a video player…)
     * and show them again when the person leaves: anything that arrived meanwhile then appears.
     */
    @JvmStatic
    fun setInAppMessageVisibility(visible: Boolean) { inAppVisible.value = visible }

    /** Open the Messenger. */
    @JvmStatic
    fun present(context: Context) {
        if (requireSetup() == null) return
        context.startActivity(Intent(context, MessengerActivity::class.java).apply {
            if (context !is android.app.Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    /**
     * Open the Messenger straight on a new message, with [message] already typed in the box (the person
     * can edit it before sending). Like Intercom's presentMessageComposer.
     */
    @JvmStatic
    @JvmOverloads
    fun presentMessageComposer(context: Context, message: String = "") {
        val s = requireSetup() ?: return
        s.composerDraft.value = message
        s.openRequest.value = MessengerStore.NEW_CONVERSATION
        if (!s.messengerVisible) present(context)
    }

    /** Unread replies across this person's conversations. */
    @JvmStatic
    val unreadCount: Int get() = store?.unreadCount?.value ?: 0

    /** Called on the main thread whenever [unreadCount] changes. */
    @JvmStatic
    var onUnreadCountChange: ((Int) -> Unit)?
        get() = store?.onUnreadCountChange
        set(value) { store?.onUnreadCountChange = value }

    // ── Push notifications (Firebase Cloud Messaging) ──

    /** Pass the FCM registration token (FirebaseMessagingService.onNewToken, or FirebaseMessaging.getInstance().token). */
    @JvmStatic
    fun setPushToken(token: String) { requireSetup()?.setPushToken(token) }

    /** Is this push from the help desk? (Check RemoteMessage.data before handling your own.) */
    @JvmStatic
    fun isHelpDeskPush(data: Map<String, String>): Boolean = data["helpdesk"] == "1"

    /**
     * Handle a tapped help desk push: a reply opens the Messenger at its conversation; a push message from
     * Settings › Proactive messages opens its link (a web page or your app's own deep link), if it has one.
     * Returns false for other pushes.
     */
    @JvmStatic
    fun handlePush(context: Context, data: Map<String, String>): Boolean {
        if (!isHelpDeskPush(data)) return false
        val s = requireSetup() ?: return false
        data["outboundId"]?.let { id ->
            s.outboundEvent(id, "opened")
            data["url"]?.let { url ->
                runCatching {
                    context.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)).apply {
                        if (context !is android.app.Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    })
                }.onFailure { Log.w("HelpDesk", "Couldn't open $url: ${it.message}") }
            }
            return true
        }
        s.openRequest.value = data["conversationId"]
        present(context)
        return true
    }

    private fun requireSetup(): MessengerStore? = store ?: run {
        Log.w("HelpDesk", "Call HelpDesk.setup(context, appId, server) first.")
        null
    }
}
