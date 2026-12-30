package com.helpdesk.sdk

import kotlinx.serialization.json.jsonObject
import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.util.UUID

/** Everything the Messenger shows, kept up to date from the server and live events. */
internal class MessengerStore(context: Context, val appId: String, server: String) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("helpdesk_sdk", Context.MODE_PRIVATE)
    private val idKey = "customerId.$appId"
    // Name, email and phone the visitor typed into the details form, so it doesn't ask them again
    private val detailsKeys = listOf("name", "email", "phone").associateWith { "details.$it.$appId" }
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val api = ApiClient(server, appId)
    val localizer = Localizer()
    val device = DeviceInfo.from(app)

    val workspace = MutableStateFlow<HDWorkspace?>(null)
    val conversations = MutableStateFlow<List<HDConversation>>(emptyList())

    /** Open-chat limit (Settings › Messenger › Conversation): the chat to continue when this customer may not
     *  start another, else null. Tickets and resolved or closed chats don't count. */
    internal fun chatToContinue(): HDConversation? {
        val look = workspace.value?.messenger?.conversation
        val limit = if (look?.allowNewWhileOpen == false) 1 else (look?.maxOpen ?: 0)
        if (limit <= 0) return null
        val open = conversations.value
            .filter { (it.kind ?: "conversation") == "conversation" && it.status !in setOf("resolved", "closed", "archived") }
            .sortedByDescending { it.updated }
        return if (open.size >= limit) open.first() else null
    }
    val messages = MutableStateFlow<Map<String, List<HDMessage>>>(emptyMap())
    val typing = MutableStateFlow<Map<String, String>>(emptyMap())
    val ticketTypes = MutableStateFlow<List<HDTicketType>>(emptyList())
    val blocked = MutableStateFlow(false)
    /** The first load (workspace and conversations) has finished: until then the screens show skeletons */
    val loaded = MutableStateFlow(false)
    /** The server can't be reached (for a few seconds now): screens show "Can't connect right now" with Retry.
     *  What was cached from the last visit (logo, colours, chats) still shows meanwhile. */
    val offline = MutableStateFlow(false)
    val unreadCount = MutableStateFlow(0)
    /** Bumps when translations arrive, so screens redraw their text. */
    val textVersion = MutableStateFlow(0)
    /** A conversation to open (a tapped notification or banner). */
    val openRequest = MutableStateFlow<String?>(null)
    /** True while the Messenger is on screen (no banner then). */
    @Volatile var messengerVisible = false
    /** A teammate's new reply to show as a banner over the app while the Messenger is closed. */
    val banner = MutableStateFlow<HDMessage?>(null)
    /** Open tracker issues' public notices, on the home screen. */
    val knownIssues = MutableStateFlow<List<HDKnownIssue>>(emptyList())
    /** Proactive messages (Settings › Proactive messages) for this person, shown over the app. */
    val outboundChat = MutableStateFlow<HDOutbound?>(null)
    val outboundBanner = MutableStateFlow<HDOutbound?>(null)
    val carousel = MutableStateFlow<HDOutbound?>(null)
    val survey = MutableStateFlow<HDOutbound?>(null)
    /** A checklist on the home screen, until every task is done or it's hidden. */
    val checklist = MutableStateFlow<HDOutbound?>(null)
    /** Survey answers go out one after another, so a later save never lands before an earlier one. */
    private val surveySend = kotlinx.coroutines.sync.Mutex()
    /** A proactive chat message the person tapped: the new conversation starts with it. */
    val pendingOutbound = MutableStateFlow<HDOutbound?>(null)
    /** Text to put in the message box of the next new conversation (HelpDesk.presentMessageComposer). */
    val composerDraft = MutableStateFlow<String?>(null)

    var user: HelpDeskUser? = null
        private set
    var onUnreadCountChange: ((Int) -> Unit)? = null
    private var pushToken: String? = null
    private var customerId: String = prefs.getString(idKey, null) ?: UUID.randomUUID().toString().also { prefs.edit().putString(idKey, it).apply() }
        set(value) { field = value; api.customerId = value; prefs.edit().putString(idKey, value).apply() }
    private val typingJobs = mutableMapOf<String, Job>()
    private var lastTypingSent = 0L

    private val realtime = Realtime(server, api.http,
        // Connected again after the server was down: load what was missed
        onConnect = { scope.launch { joinRoom(); retryNow() } },
        onEvent = { name, payload -> scope.launch { handle(name, payload) } })

    init {
        api.customerId = customerId
        restoreCache()
        // Dropped: check the server now, so "Can't connect" shows (and retries start) while the Messenger is open
        realtime.onDisconnect = { scope.launch { refresh() } }
    }

    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null
    private var lifecycleCallbacks: android.app.Application.ActivityLifecycleCallbacks? = null
    /** When the server last heard from this app: coming back after 30 minutes or more is a new visit (Analytics › active users). */
    private var lastPingAt = 0L

    fun boot() {
        realtime.start()
        scope.launch { refresh(ping = true) }
        // The network came back: don't wait for the next retry
        runCatching {
            val cm = app.getSystemService(android.net.ConnectivityManager::class.java)
            val cb = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) { scope.launch { retryNow() } }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        }
        // Back from the background (no screen of the app was showing): catch up on replies and proactive
        // messages, and check in again after 30 minutes away so the person counts as active that day
        (app as? android.app.Application)?.let { application ->
            val cb = object : android.app.Application.ActivityLifecycleCallbacks {
                private var started = 0
                private var wasAway = false
                override fun onActivityStarted(activity: android.app.Activity) {
                    if (started++ == 0 && wasAway) scope.launch {
                        refresh(ping = pingPending || System.currentTimeMillis() - lastPingAt >= 30 * 60_000L)
                        checkOutbound()
                    }
                }
                override fun onActivityStopped(activity: android.app.Activity) {
                    if (started > 0 && --started == 0) wasAway = true
                }
                override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) {}
                override fun onActivityResumed(activity: android.app.Activity) {}
                override fun onActivityPaused(activity: android.app.Activity) {}
                override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) {}
                override fun onActivityDestroyed(activity: android.app.Activity) {}
            }
            application.registerActivityLifecycleCallbacks(cb)
            lifecycleCallbacks = cb
        }
    }

    fun shutdown() {
        realtime.stop()
        networkCallback?.let { cb -> runCatching { app.getSystemService(android.net.ConnectivityManager::class.java).unregisterNetworkCallback(cb) } }
        networkCallback = null
        lifecycleCallbacks?.let { cb -> (app as? android.app.Application)?.unregisterActivityLifecycleCallbacks(cb) }
        lifecycleCallbacks = null
        retryJob?.cancel(); retryJob = null
        offlineJob?.cancel(); offlineJob = null
    }

    // ── Offline cache ──

    /** The last workspace, chats and their latest messages, so the Messenger still shows them without a connection. */
    @kotlinx.serialization.Serializable
    private data class Snapshot(
        val customerId: String,
        val workspace: HDWorkspace? = null,
        val conversations: List<HDConversation> = emptyList(),
        val knownIssues: List<HDKnownIssue> = emptyList(),
        val messages: Map<String, List<HDMessage>> = emptyMap(),
    )

    private val cacheFile get() = java.io.File(app.cacheDir, "helpdesk/messenger-${appId.filter { it.isLetterOrDigit() }}.json")

    private fun restoreCache() {
        val snap = runCatching { json.decodeFromString(Snapshot.serializer(), cacheFile.readText()) }.getOrNull() ?: return
        workspace.value = snap.workspace
        knownIssues.value = snap.knownIssues
        // Chats belong to one person: only theirs
        if (snap.customerId == customerId) {
            conversations.value = snap.conversations
            messages.value = snap.messages
            recountUnread()
        }
        loaded.value = workspace.value != null
    }

    private fun saveCache() {
        val ws = workspace.value ?: return
        // Messages of the latest few chats only (the home's Recent message and what was opened last)
        val keep = conversations.value.take(10).map { it.id }.toSet()
        val snap = Snapshot(customerId, ws, conversations.value, knownIssues.value, messages.value.filterKeys { it in keep })
        val file = cacheFile
        scope.launch(Dispatchers.IO) {
            runCatching {
                file.parentFile?.mkdirs()
                val tmp = java.io.File(file.path + ".tmp")
                tmp.writeText(json.encodeToString(Snapshot.serializer(), snap))
                tmp.renameTo(file)
            }
        }
    }

    // ── Retry ──

    private var retryJob: Job? = null
    private var offlineJob: Job? = null
    private var failures = 0
    private var pingPending = false

    /** A load failed: try again after 2, 4, 8, 16, then every 30 seconds; after 3 seconds say so on screen. */
    private fun loadFailed(ping: Boolean) {
        if (ping) pingPending = true
        failures++
        if (offlineJob == null && !offline.value) offlineJob = scope.launch {
            delay(3_000)
            offline.value = true
            offlineJob = null
        }
        if (retryJob != null) return
        val delayMs = (minOf(30.0, Math.pow(2.0, minOf(failures, 5).toDouble())) * 1000).toLong()
        retryJob = scope.launch {
            delay(delayMs)
            retryJob = null
            refresh(ping = pingPending)
        }
    }

    private fun loadSucceeded() {
        failures = 0
        retryJob?.cancel(); retryJob = null
        offlineJob?.cancel(); offlineJob = null
        offline.value = false
    }

    /** Try again now (the Retry button, the app coming back, the network or live connection returning). */
    fun retryNow() {
        if (failures == 0 && !offline.value) return
        retryJob?.cancel(); retryJob = null
        scope.launch { refresh(ping = pingPending) }
    }

    fun login(u: HelpDeskUser?) {
        user = u
        scope.launch { refresh(ping = true) }
    }

    fun logout() {
        user = null
        prefs.edit().apply { detailsKeys.values.forEach { remove(it) } }.apply()
        conversations.value = emptyList()
        messages.value = emptyMap()
        typing.value = emptyMap()
        outboundChat.value = null; outboundBanner.value = null; carousel.value = null; survey.value = null; checklist.value = null; pendingOutbound.value = null
        recountUnread()
        saveCache()
        scope.launch {
            unregisterPush()            // the old person's device token, while their id is still in use
            customerId = UUID.randomUUID().toString()
            joinRoom()
            refresh(ping = true)
        }
    }

    suspend fun refresh(ping: Boolean = false) {
        if (ping) pingPending = !sendPing()
        scope.launch { loadLocation() }
        val ws = scope.async { runCatching { api.get<HDWorkspace>("/api/workspace/public") }.getOrNull() }
        val convs = scope.async { runCatching { api.get<List<HDConversation>>("/api/messenger/conversations") }.getOrNull() }
        val types = scope.async { runCatching { api.get<List<HDTicketType>>("/api/messenger/ticket-types") }.getOrNull() }
        val issues = scope.async { runCatching { api.get<List<HDKnownIssue>>("/api/messenger/known-issues") }.getOrNull() }
        ws.await()?.let { w ->
            val languageChanged = w.messenger?.autoLanguage != workspace.value?.messenger?.autoLanguage
            workspace.value = w
            if ((languageChanged || ping) && w.messenger?.autoLanguage == true) { localizer.load(api); textVersion.update { it + 1 } }
        }
        val c = convs.await()
        c?.let { conversations.value = it.sortedByDescending { c -> c.updated }; recountUnread() }
        issues.await()?.let { knownIssues.value = it }
        // Nothing came back: the server is down or unreachable; keep what's on screen and try again
        if (ws.await() == null || c == null) loadFailed(ping) else loadSucceeded()
        // The header and greeting show as soon as the workspace is in; the cards wait for this
        if (workspace.value != null) loaded.value = true
        // The home screen's "Recent message" shows who wrote last: have that conversation's messages
        if (!offline.value) conversations.value.firstOrNull()?.let { if (messages.value[it.id] == null) loadMessages(it.id) }
        types.await()?.let { ticketTypes.value = it }
        saveCache()
        if (ping) { registerPush(); checkOutbound() }
    }

    /** The app came back to the foreground: catch up on replies (the unread count) and proactive messages. */
    fun onForeground() {
        scope.launch { refresh(); checkOutbound() }
    }

    // ── Proactive messages, GIFs ──

    /** Live proactive messages for this person in the Android app (on launch, sign-in and return to the app). */
    suspend fun checkOutbound() {
        if (blocked.value) return
        val body = buildJsonObject { put("customerId", customerId); put("url", ""); put("platform", "android") }
        val list = runCatching { api.post<List<HDOutbound>>("/api/messenger/outbound", body) }.getOrNull() ?: return
        if (outboundChat.value == null) list.firstOrNull { it.kind == "chat" }?.takeIf { it.id != pendingOutbound.value?.id }?.let { outboundChat.value = it }
        if (outboundBanner.value == null) list.firstOrNull { it.kind == "banner" }?.let { outboundBanner.value = it }
        if (carousel.value == null) list.firstOrNull { it.kind == "carousel" && !it.screens.isNullOrEmpty() }?.let { carousel.value = it }
        if (survey.value == null) list.firstOrNull { it.kind == "survey" && !it.questions.isNullOrEmpty() }?.let { survey.value = it }
        applyChecklist(list)
    }

    /** The Messenger opened: the checklist's progress may have moved on (an event, another device). */
    suspend fun refreshChecklist() {
        if (blocked.value) return
        val body = buildJsonObject { put("customerId", customerId); put("url", ""); put("platform", "android") }
        val list = runCatching { api.post<List<HDOutbound>>("/api/messenger/outbound", body) }.getOrNull() ?: return
        applyChecklist(list)
    }

    private fun applyChecklist(list: List<HDOutbound>) {
        checklist.value = list.firstOrNull { it.kind == "checklist" && !it.tasks.isNullOrEmpty() }
    }

    @kotlinx.serialization.Serializable private data class TaskList(val tasks: List<HDChecklistTask>)

    /** A checklist task finished (its button or "Mark as done"). */
    fun checklistTaskDone(taskId: String) {
        val c = checklist.value ?: return
        checklist.value = c.copy(tasks = c.tasks?.map { if (it.id == taskId) it.copy(done = true) else it })
        scope.launch {
            val r = runCatching { api.post<TaskList>("/api/messenger/outbound/${c.id}/tasks", buildJsonObject { put("customerId", customerId); put("taskId", taskId) }) }.getOrNull()
            if (r != null && checklist.value?.id == c.id) checklist.value = checklist.value?.copy(tasks = r.tasks)
        }
    }

    /** "Hide": the checklist goes away for good (counted as dismissed unless it was finished). */
    fun hideChecklist() {
        val c = checklist.value ?: return
        if (c.tasks.orEmpty().any { !it.done }) outboundEvent(c.id, "dismissed")
        checklist.value = null
    }

    /** Save a survey's answers so far (after each step); [done] once they reach the end. Values: Int, String or List<String>. */
    fun sendSurveyAnswers(id: String, answers: Map<String, Any>, done: Boolean) {
        val body = buildJsonObject {
            put("customerId", customerId); put("done", done)
            put("answers", buildJsonObject {
                answers.forEach { (k, v) ->
                    when (v) {
                        is Int -> put(k, v)
                        is String -> put(k, v)
                        is List<*> -> put(k, kotlinx.serialization.json.JsonArray(v.map { kotlinx.serialization.json.JsonPrimitive(it.toString()) }))
                    }
                }
            })
        }
        scope.launch { surveySend.withLock { runCatching { api.sendJson("/api/messenger/outbound/$id/answers", body) } } }
    }

    /** "opened" (tapped, or a carousel finished) or "dismissed". */
    fun outboundEvent(id: String, event: String) {
        scope.launch { runCatching { api.sendJson("/api/messenger/outbound/$id/event", buildJsonObject { put("customerId", customerId); put("event", event) }) } }
    }

    /** The proactive chat message was tapped: open the Messenger on a new conversation that starts with it. */
    fun openOutboundChat() {
        val chat = outboundChat.value ?: return
        outboundEvent(chat.id, "opened")
        pendingOutbound.value = chat
        outboundChat.value = null
        openRequest.value = NEW_CONVERSATION
    }

    /** GIF search (trending when [query] is empty). Null when GIFs are off. */
    internal suspend fun searchGifs(query: String): List<HDGif>? {
        val r = runCatching { api.get<HDGifResult>("/api/messenger/gifs?q=${java.net.URLEncoder.encode(query, "UTF-8")}") }.getOrNull() ?: return null
        return if (r.enabled == false) null else r.gifs.orEmpty()
    }

    companion object {
        /** [openRequest] value for "a new conversation". */
        const val NEW_CONVERSATION = "__new__"
    }

    private fun deviceJson() = buildJsonObject {
        put("os", device.os); put("model", device.model); put("appVersion", device.appVersion); put("sdkVersion", device.sdkVersion)
    }

    /** False when the server couldn't be reached (it's sent again with the next retry). */
    private suspend fun sendPing(): Boolean {
        val body = buildJsonObject {
            put("host", device.appHost); put("kind", "mobile"); put("platform", "android"); put("customerId", customerId)
            user?.let { u ->
                put("userId", u.userId); u.userHash?.let { put("userHash", it) }
                u.name?.let { put("name", it) }; u.email?.let { put("email", it) }; u.phone?.let { put("phone", it) }
            }
            put("device", deviceJson())
            if (pendingAttributes.isNotEmpty()) put("attributes", attributesJson(pendingAttributes))
        }
        val sent = pendingAttributes.toMap()
        val r = runCatching { api.post<PingResult>("/api/messenger/ping", body) }.getOrNull() ?: return false
        lastPingAt = System.currentTimeMillis()
        // Sent: drop them, unless they changed while the ping was on its way
        if (sent.isNotEmpty() && pendingAttributes == sent) pendingAttributes.clear()
        if (r.allowed == false) { blocked.value = true; return true }
        blocked.value = false
        if (r.identity == "rejected") Log.w("HelpDesk", "Identity verification failed (missing or wrong userHash). Continuing as an anonymous visitor.")
        val canonical = r.customerId
        if (canonical != null && canonical != customerId) { customerId = canonical; joinRoom() }
        return true
    }

    // ── Custom attributes and events from the app ──

    /** Custom attributes not yet sent (updateUser(attributes)); they go with the next ping. */
    private val pendingAttributes = mutableMapOf<String, Any>()

    fun updateAttributes(attributes: Map<String, Any?>) {
        attributes.forEach { (k, v) ->
            when (v) {
                is String, is Boolean -> pendingAttributes[k] = v
                is Number -> pendingAttributes[k] = v.toDouble()
                null -> pendingAttributes[k] = ""   // empty clears the attribute
                else -> Log.w("HelpDesk", "Attribute \"$k\" skipped: use text, a number or true/false")
            }
        }
        scope.launch { sendPing() }
    }

    private fun attributesJson(m: Map<String, Any>) = buildJsonObject {
        m.forEach { (k, v) -> when (v) { is String -> put(k, v); is Boolean -> put(k, v); is Double -> put(k, v) } }
    }

    @kotlinx.serialization.Serializable
    private data class Ok(val ok: Boolean? = null)

    fun logEvent(name: String) {
        val event = name.trim()
        if (event.isEmpty()) return
        scope.launch {
            runCatching { api.post<Ok>("/api/messenger/events", buildJsonObject { put("customerId", customerId); put("name", event) }) }
                .onFailure { Log.w("HelpDesk", "logEvent(\"$event\") failed: ${it.message}") }
            if (checklist.value != null) refreshChecklist() // the event may have ticked off a checklist task
        }
    }

    private fun joinRoom() { realtime.emit("messenger:join", mapOf("customerId" to customerId, "appId" to appId)) }

    // ── Conversations ──

    suspend fun loadMessages(conversationId: String) {
        val list = runCatching { api.get<List<HDMessage>>("/api/messages/$conversationId") }.getOrNull() ?: return
        messages.update { it + (conversationId to list.filter(HDMessage::visible)) }
    }

    private fun session() = buildJsonObject {
        put("os", device.os); put("device", device.model); put("currentPage", device.appName); put("timezone", java.util.TimeZone.getDefault().id)
        // Where the person is, from their IP (as the website Messenger does), for the dashboard's Location
        prefs.getString(geoKey, null)?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }?.let { g ->
            g["country"]?.jsonPrimitive?.contentOrNull?.let { put("country", it) }
            g["ip"]?.jsonPrimitive?.contentOrNull?.let { put("ip", it) }
        }
    }

    private val geoKey = "geo_info"
    private val geoUntilKey = "geo_until"

    /** City and country from the IP (ipapi.co, like the website Messenger), kept for a day. */
    private suspend fun loadLocation() {
        if (System.currentTimeMillis() < prefs.getLong(geoUntilKey, 0)) return
        val text = runCatching {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                (java.net.URL("https://ipapi.co/json/").openConnection() as java.net.HttpURLConnection).run {
                    connectTimeout = 5000; readTimeout = 5000
                    // ipapi.co turns away Android's generic "Dalvik" user agent: say who we are
                    setRequestProperty("User-Agent", "HelpDeskSDK-Android/${device.sdkVersion}")
                    try { inputStream.bufferedReader().readText() } finally { disconnect() }
                }
            }
        }.getOrNull() ?: return  // no internet for it: the server fills the location in
        val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
        val country = o["country_name"]?.jsonPrimitive?.contentOrNull ?: return
        val city = o["city"]?.jsonPrimitive?.contentOrNull
        val geo = buildJsonObject {
            put("country", if (city.isNullOrBlank()) country else "$city, $country")
            o["ip"]?.jsonPrimitive?.contentOrNull?.let { put("ip", it) }
        }
        prefs.edit().putString(geoKey, geo.toString()).putLong(geoUntilKey, System.currentTimeMillis() + 24 * 3600_000L).apply()
    }

    private fun identityFields(b: kotlinx.serialization.json.JsonObjectBuilder) {
        user?.let { u ->
            b.put("externalUserId", u.userId); u.userHash?.let { b.put("userHash", it) }
            u.name?.let { b.put("name", it) }; u.email?.let { b.put("email", it) }; u.phone?.let { b.put("phone", it) }
        }
    }

    private fun attachmentsJson(list: List<HDAttachment>) = json.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(HDAttachment.serializer()), list)

    private fun messageMetadata() = buildJsonObject {
        put("platform", "android"); put("channel", "app"); put("os", device.os); put("device", device.model); put("appName", device.appName)
    }

    /** After a tapped proactive chat message, that message opens the conversation (from its teammate). */
    suspend fun startConversation(text: String, attachments: List<HDAttachment> = emptyList()): HDConversation {
        val outbound = pendingOutbound.value
        val body = buildJsonObject {
            put("customerId", customerId); identityFields(this)
            put("initialMessage", text)
            if (attachments.isNotEmpty()) put("initialAttachments", attachmentsJson(attachments))
            put("messageMetadata", messageMetadata()); put("session", session())
            outbound?.let { put("outboundId", it.id) }
        }
        val conv = api.post<HDConversation>("/api/tickets", body)
        if (outbound != null) pendingOutbound.value = null
        upsert(conv); loadMessages(conv.id); sendPing()
        return conv
    }

    suspend fun send(text: String, attachments: List<HDAttachment>, conversationId: String) {
        val body = buildJsonObject {
            put("conversationId", conversationId)
            putJsonObject("sender") { put("id", customerId); put("name", user?.name ?: "Visitor"); put("type", "customer") }
            put("content", text); put("attachments", attachmentsJson(attachments)); put("metadata", messageMetadata())
        }
        append(api.post<HDMessage>("/api/messages", body))
    }

    suspend fun upload(bytes: ByteArray, filename: String, mime: String) = api.upload(bytes, filename, mime)

    fun markSeen(conversationId: String) {
        val c = conversations.value.firstOrNull { it.id == conversationId } ?: return
        if (c.unread == 0) return
        scope.launch { runCatching { api.sendJson("/api/messages/seen/$conversationId", buildJsonObject { put("role", "customer") }, "PUT") } }
    }

    fun userIsTyping(conversationId: String) {
        val now = System.currentTimeMillis()
        if (now - lastTypingSent < 2000) return
        lastTypingSent = now
        realtime.emit("customer:typing", mapOf("conversationId" to conversationId))
    }

    // ── Chat flow ──

    val knownDetails: Map<String, String>
        // What the visitor typed before on this device, then what your app passed (which wins)
        get() = buildMap { detailsKeys.forEach { (type, key) -> prefs.getString(key, null)?.let { put(type, it) } }; user?.name?.let { put("name", it) }; user?.email?.let { put("email", it) }; user?.phone?.let { put("phone", it) } }

    /** The details form is done (or not needed): the bot greets and shows its menu. */
    suspend fun startChatFlow(answers: Map<String, String>): HDConversation {
        val body = buildJsonObject {
            put("customerId", customerId)
            user?.let { put("externalUserId", it.userId); it.userHash?.let { h -> put("userHash", h) } }
            putJsonObject("answers") { answers.forEach { (k, v) -> put(k, v) } }
            putJsonObject("known") { knownDetails.forEach { (k, v) -> put(k, v) } }
            put("session", session())
        }
        val conv = api.post<HDConversation>("/api/chat-flow/start", body)
        rememberDetails(answers)
        upsert(conv); loadMessages(conv.id); sendPing()
        return conv
    }

    /** Keep the name, email and phone just typed so the next new conversation skips those questions. */
    private fun rememberDetails(answers: Map<String, String>) {
        val edit = prefs.edit()
        workspace.value?.liveFlow?.questions.orEmpty().forEach { q ->
            val key = detailsKeys[q.type] ?: return@forEach
            answers[q.id]?.takeIf { it.isNotBlank() }?.let { edit.putString(key, it) }
        }
        edit.apply()
    }

    suspend fun flowAction(b: FlowButton, conversationId: String) {
        val body = buildJsonObject { put("conversationId", conversationId); put("action", b.action); b.optionId?.let { put("optionId", it) } }
        upsert(api.post<HDConversation>("/api/chat-flow/action", body))
        loadMessages(conversationId)
    }

    // ── CSAT ──

    suspend fun rate(conversationId: String, score: Int, comment: String?) {
        api.sendJson("/api/conversations/$conversationId/rating", buildJsonObject { put("score", score); comment?.let { put("comment", it) } })
        runCatching { api.get<List<HDConversation>>("/api/messenger/conversations") }.getOrNull()?.let { conversations.value = it; recountUnread() }
    }

    // ── Tickets ──

    suspend fun submitTicket(type: HDTicketType, title: String, fields: Map<String, JsonElement>, details: String?): HDConversation {
        val body = buildJsonObject {
            put("customerId", customerId); identityFields(this)
            put("ticketTypeId", type.id); put("title", title)
            put("ticketFields", JsonObject(fields))
            if (!details.isNullOrBlank()) put("initialMessage", details)
            put("messageMetadata", messageMetadata())
        }
        val conv = api.post<HDConversation>("/api/tickets", body)
        upsert(conv); sendPing()
        return conv
    }

    // ── Help center ──

    suspend fun helpHome() = api.get<HDHelpHome>("/api/help/home")
    suspend fun helpCollection(id: String) = api.get<HDCollectionDetail>("/api/help/collections/$id")
    suspend fun helpArticle(id: String) = api.get<HDArticle>("/api/help/articles/$id")
    suspend fun helpSearch(q: String) = api.get<List<HDArticleSummary>>("/api/help/search?q=${java.net.URLEncoder.encode(q, "UTF-8")}")
    fun helpFeedback(id: String, helpful: Boolean) {
        scope.launch { runCatching { api.sendJson("/api/help/articles/$id/feedback", buildJsonObject { put("helpful", helpful) }) } }
    }

    // ── Push (Firebase Cloud Messaging) ──

    fun setPushToken(token: String) {
        pushToken = token
        scope.launch { registerPush() }
    }

    private suspend fun registerPush() {
        val token = pushToken ?: return
        runCatching {
            api.sendJson("/api/messenger/push-token", buildJsonObject {
                put("customerId", customerId); put("token", token); put("platform", "android"); put("bundleId", device.appHost)
            })
        }
    }

    private suspend fun unregisterPush() {
        val token = pushToken ?: return
        runCatching {
            api.sendJson("/api/messenger/push-token", buildJsonObject {
                put("customerId", customerId); put("token", token); put("platform", "android"); put("remove", "true")
            })
        }
    }

    // ── Live events ──

    private fun handle(event: String, payload: JsonElement) {
        val obj = payload as? JsonObject
        when (event) {
            "message:new", "message:update" -> {
                val msg = runCatching { json.decodeFromJsonElement(HDMessage.serializer(), payload) }.getOrNull() ?: return
                if (event == "message:new") {
                    typing.update { it - msg.conversationId }
                    if (!messengerVisible && HDMessage.visible(msg) && msg.isTeammateReply) banner.value = msg
                }
                append(msg)
            }
            "message:deleted" -> {
                val id = obj?.get("messageId")?.jsonPrimitive?.contentOrNull
                val conv = obj?.get("conversationId")?.jsonPrimitive?.contentOrNull
                if (id != null && conv != null) messages.update { m -> m + (conv to m[conv].orEmpty().filter { it.id != id }) }
            }
            "conversation:new", "conversation:update" ->
                runCatching { json.decodeFromJsonElement(HDConversation.serializer(), payload) }.getOrNull()?.let(::upsert)
            "conversation:deleted" -> {
                val id = (payload as? JsonPrimitive)?.contentOrNull ?: return
                conversations.update { list -> list.filter { it.id != id } }
                messages.update { it - id }
                recountUnread()
            }
            "agent:typing" -> {
                val conv = obj?.get("conversationId")?.jsonPrimitive?.contentOrNull ?: return
                if (obj["isTyping"]?.jsonPrimitive?.booleanOrNull == true) {
                    typing.update { it + (conv to (obj["agentName"]?.jsonPrimitive?.contentOrNull ?: "Someone")) }
                    typingJobs[conv]?.cancel()
                    typingJobs[conv] = scope.launch { delay(6000); typing.update { it - conv } }
                } else typing.update { it - conv }
            }
            "chatflow:updated", "availability:changed", "messenger:updated" -> scope.launch {
                runCatching { api.get<HDWorkspace>("/api/workspace/public") }.getOrNull()?.let { workspace.value = it }
            }
        }
    }

    private fun append(msg: HDMessage) {
        if (!HDMessage.visible(msg)) return
        messages.update { m ->
            val list = m[msg.conversationId].orEmpty()
            val next = if (list.any { it.id == msg.id }) list.map { if (it.id == msg.id) msg else it } else list + msg
            m + (msg.conversationId to next)
        }
    }

    private fun upsert(conv: HDConversation) {
        conversations.update { list -> (listOf(conv) + list.filter { it.id != conv.id }).sortedByDescending { it.updated } }
        recountUnread()
    }

    private fun recountUnread() {
        val n = conversations.value.sumOf { it.unread }
        if (n != unreadCount.value) { unreadCount.value = n; onUnreadCountChange?.invoke(n) }
    }
}
