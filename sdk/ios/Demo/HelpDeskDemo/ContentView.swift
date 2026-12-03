import SwiftUI
import HelpDesk

/// A tiny host app for trying the HelpDesk SDK against a local or hosted help desk.
struct ContentView: View {
    @AppStorage("demo.server") private var server = "http://localhost:3000"
    @AppStorage("demo.appId") private var appId = ""
    @AppStorage("demo.userId") private var userId = ""
    @AppStorage("demo.name") private var name = ""
    @AppStorage("demo.email") private var email = ""
    @State private var ready = false
    @State private var unread = 0
    @State private var showMessenger = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Help desk") {
                    TextField("Server", text: $server).textInputAutocapitalization(.never).keyboardType(.URL)
                    TextField("App ID (Settings › Messenger › Install)", text: $appId).textInputAutocapitalization(.never)
                    Button(ready ? "Set up again" : "Set up") { setup() }.disabled(appId.isEmpty || URL(string: server) == nil)
                }
                Section("Signed-in user (optional)") {
                    TextField("User ID", text: $userId).textInputAutocapitalization(.never)
                    TextField("Name", text: $name)
                    TextField("Email", text: $email).textInputAutocapitalization(.never).keyboardType(.emailAddress)
                    Button("Log in") {
                        HelpDesk.loginUser(HelpDeskUser(userId: userId, email: email.isEmpty ? nil : email, name: name.isEmpty ? nil : name))
                    }
                    .disabled(!ready || userId.isEmpty)
                    Button("Log out", role: .destructive) { HelpDesk.logout() }.disabled(!ready)
                }
                Section {
                    Button { HelpDesk.present() } label: {
                        HStack {
                            Label("Open Messenger (UIKit)", systemImage: "bubble.left.and.bubble.right")
                            Spacer()
                            if unread > 0 {
                                Text("\(unread)").font(.caption.bold()).foregroundStyle(.white)
                                    .padding(.horizontal, 7).padding(.vertical, 2).background(.red, in: Capsule())
                            }
                        }
                    }
                    Button { showMessenger = true } label: { Label("Open Messenger (SwiftUI sheet)", systemImage: "rectangle.bottomhalf.inset.filled") }
                    Button { HelpDesk.presentMessageComposer("Hi, I need help with my order") } label: { Label("New message (prefilled)", systemImage: "square.and.pencil") }
                    // Ticks off a checklist task that's done by this event (Settings › Proactive messages › Checklist)
                    Button { HelpDesk.logEvent("invited_teammate") } label: { Label("Log event “invited_teammate”", systemImage: "bolt") }
                }
                .disabled(!ready)
                Section { Text("SDK \(HelpDesk.sdkVersion)").font(.footnote).foregroundStyle(.secondary) }
            }
            .navigationTitle("HelpDesk demo")
            .sheet(isPresented: $showMessenger) { HelpDeskMessenger() }
            .onAppear { if !appId.isEmpty { setup() } }
        }
    }

    private func setup() {
        guard let url = URL(string: server) else { return }
        HelpDesk.setup(appId: appId, server: url)
        HelpDesk.onUnreadCountChange = { unread = $0 }
        unread = HelpDesk.unreadCount
        ready = true
    }
}
