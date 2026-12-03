import SwiftUI
import UIKit

/// A checklist's progress bar.
struct ChecklistBar: View {
    let done: Int
    let total: Int
    let accent: Color
    var body: some View {
        GeometryReader { g in
            Capsule().fill(Color.secondary.opacity(0.18))
                .overlay(alignment: .leading) {
                    Capsule().fill(accent).frame(width: g.size.width * CGFloat(done) / CGFloat(max(total, 1)))
                }
        }
        .frame(height: 6)
        .animation(.easeOut(duration: 0.3), value: done)
    }
}

/// The checklist's card on the Messenger home: title, progress, opens the tasks.
struct ChecklistCard: View {
    let list: HDOutbound
    let accent: Color
    let l: Localizer
    let open: () -> Void

    var body: some View {
        let tasks = list.tasks ?? []
        let done = tasks.filter { $0.done == true }.count
        Button(action: open) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(list.title ?? "").font(.headline).foregroundStyle(.primary)
                    Text(done == tasks.count ? l.t("allDone") : l.t("checklistProgress", ["done": "\(done)", "total": "\(tasks.count)"]))
                        .font(.subheadline).foregroundStyle(.secondary)
                    ChecklistBar(done: done, total: tasks.count, accent: accent).padding(.top, 6)
                }
                Image(systemName: "chevron.right").font(.system(size: 14, weight: .semibold)).foregroundStyle(.secondary)
            }
            .padding(18)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// The open checklist: every task, the next one open, with its button and "Mark as done".
struct ChecklistView: View {
    @ObservedObject var store: MessengerStore
    @Environment(\.dismiss) private var dismiss
    @State private var open: String?

    var body: some View {
        let theme = Theme(store.workspace, store.localizer)
        let l = store.localizer
        ScrollView {
            if let list = store.checklist {
                let tasks = list.tasks ?? []
                let done = tasks.filter { $0.done == true }.count
                VStack(alignment: .leading, spacing: 0) {
                    Text(list.title ?? "").font(.title3.weight(.bold))
                    if !list.body.isEmpty {
                        Text(MessageRow.rich(list.body)).font(.subheadline).foregroundStyle(.secondary).tint(theme.accent).padding(.top, 4)
                    }
                    HStack(spacing: 10) {
                        ChecklistBar(done: done, total: tasks.count, accent: theme.accent)
                        Text("\(done)/\(tasks.count)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                    .padding(.top, 14).padding(.bottom, 6)
                    ForEach(tasks) { task in
                        row(task, list: list, accent: theme.accent, l: l)
                        if task.id != tasks.last?.id { Divider() }
                    }
                }
                .padding(18)
                .background(Color(uiColor: .systemBackground), in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.1), radius: 8, y: 2)
                .padding(16)
                // Hide it for good (the team sees it as dismissed)
                Button { store.hideChecklist() } label: {
                    Label(l.t("hideChecklist"), systemImage: "xmark").font(.subheadline).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
        }
        .background(Color(uiColor: .secondarySystemBackground))
        .screenBar("")
        .onAppear { if open == nil { open = store.checklist?.tasks?.first(where: { $0.done != true })?.id } }
        .onReceive(store.$checklist) { if $0 == nil { dismiss() } }
    }

    @ViewBuilder private func row(_ task: HDChecklistTask, list: HDOutbound, accent: Color, l: Localizer) -> some View {
        let isDone = task.done == true
        let expanded = open == task.id
        let onAccent: Color = UIColor(accent).isLight ? .black : .white
        VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation(.easeInOut(duration: 0.2)) { open = expanded ? nil : task.id } } label: {
                HStack(spacing: 12) {
                    ZStack {
                        if isDone {
                            Circle().fill(accent)
                            Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(onAccent)
                        } else {
                            Circle().strokeBorder(Color.secondary.opacity(0.45), lineWidth: 1.5)
                        }
                    }
                    .frame(width: 22, height: 22)
                    Text(task.title).font(.body.weight(.medium))
                        .foregroundStyle(isDone ? Color.secondary : Color.primary)
                        .strikethrough(isDone)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if expanded {
                VStack(alignment: .leading, spacing: 12) {
                    if let b = task.body, !b.isEmpty {
                        Text(MessageRow.rich(b)).font(.subheadline).foregroundStyle(.secondary).tint(accent)
                    }
                    if !isDone {
                        HStack(spacing: 16) {
                            if let a = task.action, let url = URL(string: a.url) {
                                Button {
                                    if task.doneWhen == "click" { store.checklistTaskDone(task.id) }
                                    UIApplication.shared.open(url)
                                } label: {
                                    Text(a.label).font(.subheadline.weight(.semibold)).foregroundStyle(onAccent)
                                        .padding(.horizontal, 16).frame(height: 34).background(accent, in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                            if task.doneWhen == "click" {
                                Button {
                                    store.checklistTaskDone(task.id)
                                    withAnimation { open = list.tasks?.first(where: { $0.done != true && $0.id != task.id })?.id }
                                } label: { Text(l.t("markDone")).font(.subheadline.weight(.medium)).foregroundStyle(.primary) }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(.leading, 34)
            }
        }
        .padding(.vertical, 12)
    }
}
