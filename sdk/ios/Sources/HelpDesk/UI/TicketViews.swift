import SwiftUI

struct TicketStateBadge: View {
    let state: String
    let l: Localizer

    var body: some View {
        let (key, color): (String, Color) = {
            switch state {
            case "submitted": return ("stateSubmitted", .blue)
            case "open": return ("stateInProgress", .indigo)
            case "waiting": return ("stateWaiting", .orange)
            default: return ("stateResolved", .green)
            }
        }()
        Text(l.t(key)).font(.caption2.weight(.medium)).foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(color.opacity(0.12), in: Capsule())
    }
}

/// The Tickets tab: forms to submit, then this person's tickets with their state.
struct TicketListView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    let close: () -> Void

    var body: some View {
        let l = store.localizer
        List {
            if !store.ticketTypes.isEmpty {
                Section(l.t("submitTicket")) {
                    ForEach(store.ticketTypes) { type in typeRow(type) }
                }
            }
            Section(l.t("yourTickets")) { ticketRows(l) }
        }
        .navigationTitle(l.t("tickets"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { CloseButton(close: close) } }
        .refreshable { await store.refresh() }
    }

    private func typeRow(_ type: HDTicketType) -> some View {
        NavigationLink(value: Route.ticketForm(type)) {
            HStack(spacing: 12) {
                Text(type.emoji ?? "🎫").font(.title3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(type.name).foregroundStyle(.primary)
                    if let d = type.description, !d.isEmpty {
                        Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
            }
        }
    }

    @ViewBuilder private func ticketRows(_ l: Localizer) -> some View {
        let tickets = store.conversations.filter { $0.isTicket }
        let accent = Theme(store.workspace, l).accent
        if tickets.isEmpty {
            Text(l.t("noTickets")).foregroundStyle(.secondary)
        } else {
            ForEach(tickets) { c in
                ConversationRow(conversation: c, accent: accent, l: l)
                    .contentShape(Rectangle())
                    .onTapGesture { path.append(.chat(c.id)) }
                    .listRowInsets(EdgeInsets())
            }
        }
    }
}

/// One ticket type's form (Settings › Ticket types fields the customer can fill in).
struct TicketFormView: View {
    @ObservedObject var store: MessengerStore
    let type: HDTicketType
    @Binding var path: [Route]
    @State private var title = ""
    @State private var details = ""
    @State private var text: [String: String] = [:]
    @State private var flags: [String: Bool] = [:]
    @State private var dates: [String: Date] = [:]
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let l = store.localizer
        Form {
            if let d = type.description, !d.isEmpty { Section { Text(d).foregroundStyle(.secondary) } }
            Section {
                TextField(l.t("ticketTitleHint"), text: $title)
            } header: { Text(l.t("ticketTitle") + " *") }
            ForEach(type.fields) { f in
                Section { field(f, l) } header: { Text(f.label + (f.required == true ? " *" : "")) }
            }
            Section(l.t("ticketDetails")) {
                TextField("", text: $details, axis: .vertical).lineLimit(3...8)
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
            Section {
                Button { Task { await submit() } } label: {
                    HStack { Spacer(); Text(busy ? l.t("submitting") : l.t("submit")).bold(); Spacer() }
                }
                .disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .navigationTitle("\(type.emoji ?? "🎫") \(type.name)")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func field(_ f: HDTicketField, _ l: Localizer) -> some View {
        switch f.type {
        case "boolean":
            Toggle(f.label, isOn: Binding(get: { flags[f.key] ?? false }, set: { flags[f.key] = $0 }))
        case "list":
            Picker(f.label, selection: Binding(get: { text[f.key] ?? "" }, set: { text[f.key] = $0 })) {
                Text(l.t("choose")).tag("")
                ForEach(f.options ?? [], id: \.self) { Text($0).tag($0) }
            }
        case "date":
            DatePicker(f.label, selection: Binding(get: { dates[f.key] ?? Date() }, set: { dates[f.key] = $0 }), displayedComponents: .date)
        case "number":
            TextField(f.label, text: Binding(get: { text[f.key] ?? "" }, set: { text[f.key] = $0 })).keyboardType(.decimalPad)
        case "longtext":
            TextField(f.label, text: Binding(get: { text[f.key] ?? "" }, set: { text[f.key] = $0 }), axis: .vertical).lineLimit(3...6)
        default:
            TextField(f.label, text: Binding(get: { text[f.key] ?? "" }, set: { text[f.key] = $0 }))
        }
    }

    private func submit() async {
        var values: [String: JSONValue] = [:]
        for f in type.fields {
            switch f.type {
            case "boolean": if let b = flags[f.key] { values[f.key] = .bool(b) }
            case "date": if let d = dates[f.key] { values[f.key] = .string(d.formatted(.iso8601.year().month().day())) }
            case "number":
                if let s = text[f.key], !s.isEmpty {
                    guard let n = Double(s.replacingOccurrences(of: ",", with: ".")) else { error = "\(f.label) must be a number"; return }
                    values[f.key] = .number(n)
                }
            default: if let s = text[f.key]?.trimmingCharacters(in: .whitespaces), !s.isEmpty { values[f.key] = .string(s) }
            }
        }
        if let missing = type.fields.first(where: { $0.required == true && values[$0.key] == nil }) {
            error = "Fill in \(missing.label)"
            return
        }
        busy = true; error = nil
        do {
            let conv = try await store.submitTicket(type: type, title: title.trimmingCharacters(in: .whitespaces), fields: values, details: details)
            path.removeLast()
            path.append(.chat(conv.id))
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }
}

/// Chat flow: the questions the bot asks before its menu (name, phone, email, anything else).
struct FlowIntakeView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    @State private var answers: [String: String] = [:]
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let l = store.localizer
        let flow = store.workspace?.liveFlow
        let questions = (flow?.questions ?? []).filter { !["name", "email", "phone"].contains($0.type) || store.knownDetails[$0.type] == nil }
        Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(flow?.botName ?? "").font(.headline)
                    if let s = flow?.botSubtitle, !s.isEmpty { Text(s).font(.subheadline).foregroundStyle(.secondary) }
                }
            }
            ForEach(questions) { q in
                Section {
                    TextField(q.placeholder ?? "", text: Binding(get: { answers[q.id] ?? "" }, set: { answers[q.id] = $0 }))
                        .keyboardType(q.type == "phone" ? .phonePad : q.type == "email" ? .emailAddress : .default)
                        .textContentType(q.type == "phone" ? .telephoneNumber : q.type == "email" ? .emailAddress : q.type == "name" ? .name : nil)
                        .textInputAutocapitalization(q.type == "email" ? .never : .words)
                } header: { Text(q.label + (q.required ? " *" : "")) }
                  footer: { if q.type == "phone" { Text("Include your country code, e.g. +91 98765 43210") } }
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
            Section {
                Button { Task { await start() } } label: {
                    HStack { Spacer(); Text(busy ? l.t("submitting") : l.t("continue")).bold(); Spacer() }
                }
                .disabled(busy)
            }
        }
        .navigationTitle(flow?.botName ?? "")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func start() async {
        busy = true; error = nil
        do {
            let clean = answers.mapValues { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.value.isEmpty }
            let conv = try await store.startChatFlow(answers: clean)
            path.removeLast()
            path.append(.chat(conv.id))
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }
}
