import SwiftUI

/// The Help tab: search, collections and popular articles from the knowledge base.
struct HelpHomeView: View {
    @ObservedObject var store: MessengerStore
    @Binding var path: [Route]
    let close: () -> Void
    @State private var home: HDHelpHome?
    @State private var query = ""
    @State private var results: [HDArticleSummary]?
    @State private var failed = false

    var body: some View {
        let l = store.localizer
        List {
            if let results {
                if results.isEmpty { Text(l.t("noResults")).foregroundStyle(.secondary) }
                ForEach(results) { a in articleRow(a) }
            } else if let home {
                if !home.collections.isEmpty {
                    Section {
                        ForEach(home.collections) { c in
                            NavigationLink(value: Route.collection(c.id)) {
                                HStack(spacing: 12) {
                                    Text(c.emoji ?? "📚").font(.title3)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(c.name).foregroundStyle(.primary)
                                        if let d = c.description, !d.isEmpty { Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                                        if let n = c.count { Text("\(n) articles").font(.caption2).foregroundStyle(.tertiary) }
                                    }
                                }
                            }
                        }
                    }
                }
                if !home.popular.isEmpty {
                    Section("Popular") { ForEach(home.popular) { a in articleRow(a) } }
                }
                if home.total == 0 { Text(l.t("noResults")).foregroundStyle(.secondary) }
            } else if failed {
                Text(l.t("noResults")).foregroundStyle(.secondary)
            } else {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: l.t("searchHelp"))
        .task(id: query) {
            let q = query.trimmingCharacters(in: .whitespaces)
            if q.isEmpty { results = nil; return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            if Task.isCancelled { return }
            results = (try? await store.helpSearch(q)) ?? []
        }
        .task {
            do { home = try await store.helpHome() } catch { failed = true }
        }
        .navigationTitle(l.t("help"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { CloseButton(close: close) } }
    }

    private func articleRow(_ a: HDArticleSummary) -> some View {
        NavigationLink(value: Route.article(a.id)) {
            VStack(alignment: .leading, spacing: 3) {
                Text(a.title).foregroundStyle(.primary)
                if let s = a.snippet, !s.isEmpty { Text(s).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
            }
        }
    }
}

struct CollectionView: View {
    @ObservedObject var store: MessengerStore
    let id: String
    @Binding var path: [Route]
    @State private var detail: HDCollectionDetail?

    var body: some View {
        List {
            if let d = detail?.description, !d.isEmpty { Text(d).foregroundStyle(.secondary) }
            ForEach(detail?.articles ?? []) { a in
                NavigationLink(value: Route.article(a.id)) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(a.title).foregroundStyle(.primary)
                        if let s = a.snippet, !s.isEmpty { Text(s).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
                    }
                }
            }
        }
        .navigationTitle(detail.map { "\($0.emoji ?? "") \($0.name)".trimmingCharacters(in: .whitespaces) } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task { detail = try? await store.helpCollection(id) }
    }
}

/// An article (Markdown: headings, lists, **bold**, links), with "Did this answer your question?".
struct ArticleView: View {
    @ObservedObject var store: MessengerStore
    let id: String
    @State private var article: HDArticle?
    @State private var voted = false

    var body: some View {
        let l = store.localizer
        let accent = Theme(store.workspace, l).accent
        ScrollView {
            if let a = article {
                VStack(alignment: .leading, spacing: 12) {
                    Text(a.title).font(.title2.bold())
                    if let who = a.authorName { Text(who).font(.caption).foregroundStyle(.secondary) }
                    MarkdownBlocks(text: a.body, accent: accent)
                    Divider().padding(.vertical, 8)
                    if voted {
                        Text(l.t("thanksFeedback")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity)
                    } else {
                        VStack(spacing: 10) {
                            Text(l.t("wasHelpful")).font(.subheadline)
                            HStack(spacing: 24) {
                                Button("👍 \(l.t("yes"))") { vote(true) }
                                Button("👎 \(l.t("no"))") { vote(false) }
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(20)
            } else {
                ProgressView().padding(40)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .task { article = try? await store.helpArticle(id) }
    }

    private func vote(_ helpful: Bool) {
        voted = true
        Task { await store.helpFeedback(id, helpful: helpful) }
    }
}

/// Simple block Markdown: #/##/### headings, - and 1. lists, paragraphs; inline Markdown within each.
struct MarkdownBlocks: View {
    let text: String
    let accent: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in block }
        }
        .tint(accent)
    }

    private var blocks: [AnyView] {
        var out: [AnyView] = []
        var paragraph: [String] = []
        func flush() {
            if !paragraph.isEmpty {
                out.append(AnyView(Text(MessageRow.rich(paragraph.joined(separator: "\n"))).fixedSize(horizontal: false, vertical: true)))
                paragraph = []
            }
        }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { flush(); continue }
            if line.hasPrefix("#") {
                flush()
                let level = line.prefix { $0 == "#" }.count
                let title = line.dropFirst(level).trimmingCharacters(in: .whitespaces)
                out.append(AnyView(Text(MessageRow.rich(title)).font(level == 1 ? .title3.bold() : .headline)))
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
                flush()
                out.append(AnyView(HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("•")
                    Text(MessageRow.rich(String(line.dropFirst(2)))).fixedSize(horizontal: false, vertical: true)
                }))
            } else if let dot = line.firstIndex(of: "."), line[..<dot].allSatisfy(\.isNumber), !line[..<dot].isEmpty {
                flush()
                out.append(AnyView(HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(line[...dot])
                    Text(MessageRow.rich(line[line.index(after: dot)...].trimmingCharacters(in: .whitespaces))).fixedSize(horizontal: false, vertical: true)
                }))
            } else {
                paragraph.append(line)
            }
        }
        flush()
        return out
    }
}
