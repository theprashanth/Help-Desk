import SwiftUI
import UIKit

/// A survey (Settings › Proactive messages › Survey): a card that slides up over the app, one question
/// at a time. Stars, emoji, 0–10 and single choices move on by themselves; several choices and text
/// answers have Next. Answers are saved after every step, so a half-finished survey still counts.
struct SurveyView: View {
    let survey: HDOutbound
    let accent: Color
    let l: Localizer
    /// Answers so far, and whether this was the last step.
    let onAnswer: ([String: HDSurveyValue], Bool) -> Void
    /// Closed: `finished` is true after the thank-you.
    let onClose: (_ finished: Bool) -> Void

    @State private var step = 0
    @State private var answers: [String: HDSurveyValue] = [:]
    @State private var picked: [String] = []
    @State private var text = ""
    @State private var finished = false
    @State private var shown = false
    @FocusState private var typing: Bool

    /// The faces of the emoji scale, worst to best (same as the dashboard and the website).
    static let emoji = ["😡", "😕", "😐", "🙂", "😍"]

    private var questions: [HDSurveyQuestion] { survey.questions ?? [] }
    private var q: HDSurveyQuestion? { questions.indices.contains(step) ? questions[step] : nil }
    private var isLast: Bool { step >= questions.count - 1 }
    /// The first step shows the heading and intro (when there are any) above the question.
    private var hasIntro: Bool { step == 0 && !finished && (!(survey.title ?? "").isEmpty || !survey.body.isEmpty) }
    private var onAccent: Color { UIColor(accent).isLight ? .black : .white }

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(shown ? 0.3 : 0).ignoresSafeArea()
            if shown {
                card
                    .transition(.move(edge: .bottom))
            }
        }
        .onAppear { withAnimation(.spring(duration: 0.35)) { shown = true } }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Progress
            GeometryReader { g in
                Capsule().fill(Color(white: 0.92))
                    .overlay(alignment: .leading) {
                        Capsule().fill(accent)
                            .frame(width: g.size.width * CGFloat(finished ? questions.count : step) / CGFloat(max(questions.count, 1)))
                    }
            }
            .frame(height: 4)
            .padding(.bottom, 16)
            .accessibilityHidden(true)

            // Top row: the heading and intro on the first step, else the question itself, beside the close button
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    if hasIntro {
                        if let t = survey.title, !t.isEmpty { Text(t).font(.system(size: 17, weight: .semibold)) }
                        if !survey.body.isEmpty { Text(MessageRow.rich(survey.body)).font(.system(size: 15)).foregroundStyle(.secondary) }
                    } else if let q, !finished {
                        Text(q.prompt).font(.system(size: 17, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.top, 4)
                Spacer(minLength: 0)
                Button { close() } label: {
                    Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(.primary)
                        .frame(width: 30, height: 30).background(Color(white: 0.94), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }

            if finished {
                VStack(spacing: 10) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 44)).foregroundStyle(accent)
                    Text(survey.thanks?.isEmpty == false ? survey.thanks! : l.t("surveyThanks"))
                        .font(.system(size: 17, weight: .semibold)).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            } else if let q {
                if hasIntro {
                    Text(q.prompt).font(.system(size: 17, weight: .semibold)).padding(.top, 14)
                        .fixedSize(horizontal: false, vertical: true)
                }
                answerArea(q).padding(.top, 16)
                footer(q).padding(.top, 18)
            }
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 20)
        // White down to the screen's bottom edge (under the home indicator)
        .background(alignment: .top) {
            UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24).fill(Color.white)
                .shadow(color: .black.opacity(0.12), radius: 20, y: -4)
                .ignoresSafeArea(edges: .bottom)
        }
        .environment(\.colorScheme, .light)
        // Swipe down to close, without taking taps from the answers
        .simultaneousGesture(DragGesture(minimumDistance: 24).onEnded { if $0.translation.height > 60 { close() } })
    }

    @ViewBuilder private func answerArea(_ q: HDSurveyQuestion) -> some View {
        switch q.type {
        case "rating":
            HStack(spacing: 10) {
                ForEach(1...5, id: \.self) { n in
                    let on = (current(q) ?? 0) >= n
                    Button { choose(q, .number(n)) } label: {
                        Image(systemName: on ? "star.fill" : "star").font(.system(size: 32)).foregroundStyle(on ? accent : Color(white: 0.78))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(n) of 5")
                }
            }
            .frame(maxWidth: .infinity)
        case "emoji":
            HStack {
                ForEach(1...5, id: \.self) { n in
                    let on = current(q) == n
                    Button { choose(q, .number(n)) } label: {
                        Text(Self.emoji[n - 1]).font(.system(size: 36)).scaleEffect(on ? 1.2 : 1).opacity(current(q) == nil || on ? 1 : 0.45)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(n) of 5")
                    if n < 5 { Spacer() }
                }
            }
            .padding(.horizontal, 8)
        case "nps":
            VStack(spacing: 6) {
                HStack(spacing: 4) {
                    ForEach(0...10, id: \.self) { n in
                        let on = current(q) == n
                        Button { choose(q, .number(n)) } label: {
                            Text("\(n)").font(.system(size: 14, weight: .medium)).foregroundStyle(on ? onAccent : .primary)
                                .frame(maxWidth: .infinity).frame(height: 36)
                                .background(on ? accent : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                                .overlay(RoundedRectangle(cornerRadius: 8).stroke(on ? accent : Color(white: 0.85)))
                        }
                        .buttonStyle(.plain)
                    }
                }
                HStack {
                    Text(l.t("notLikely")); Spacer(); Text(l.t("veryLikely"))
                }
                .font(.system(size: 12)).foregroundStyle(.secondary)
            }
        case "choice":
            VStack(spacing: 8) {
                ForEach(q.options ?? [], id: \.self) { o in
                    let on = picked.contains(o)
                    Button { toggle(q, o) } label: {
                        HStack(spacing: 10) {
                            mark(on: on, multiple: q.multiple == true)
                            Text(o).font(.system(size: 15)).foregroundStyle(.primary).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .background(on ? accent.opacity(0.08) : Color.clear, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(on ? accent : Color(white: 0.87)))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        default:
            TextField(l.t("typeAnswer"), text: $text, axis: .vertical)
                .lineLimit(3...5)
                .font(.system(size: 15))
                .focused($typing)
                .padding(12)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(typing ? accent : Color(white: 0.85)))
        }
    }

    @ViewBuilder private func footer(_ q: HDSurveyQuestion) -> some View {
        let needsButton = q.type == "text" || (q.type == "choice" && q.multiple == true)
        let canGo = q.type == "text" ? !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty : !picked.isEmpty
        HStack {
            Text(l.t("stepOf", ["n": "\(step + 1)", "total": "\(questions.count)"])).font(.system(size: 13)).foregroundStyle(.secondary)
            Spacer()
            if q.required != true {
                Button(l.t("skip")) { advance(q, nil) }
                    .font(.system(size: 15)).foregroundStyle(.secondary).padding(.trailing, needsButton ? 8 : 0)
            }
            if needsButton {
                Button {
                    advance(q, q.type == "text" ? .text(text.trimmingCharacters(in: .whitespacesAndNewlines)) : .list(picked))
                } label: {
                    Text(isLast ? l.t("submit") : l.t("next")).font(.system(size: 15, weight: .semibold)).foregroundStyle(onAccent)
                        .padding(.horizontal, 20).frame(height: 38).background(accent, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!canGo)
                .opacity(canGo ? 1 : 0.4)
            }
        }
    }

    /// Checkbox (several) or radio (one), with a tick that's readable on any brand colour.
    @ViewBuilder private func mark(on: Bool, multiple: Bool) -> some View {
        if multiple {
            RoundedRectangle(cornerRadius: 5)
                .fill(on ? accent : Color.clear)
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(on ? accent : Color(white: 0.7), lineWidth: 1.5))
                .overlay { if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(onAccent) } }
                .frame(width: 20, height: 20)
        } else {
            Circle()
                .stroke(on ? accent : Color(white: 0.7), lineWidth: on ? 6 : 1.5)
                .frame(width: 20, height: 20)
        }
    }

    private func current(_ q: HDSurveyQuestion) -> Int? {
        if case .number(let n)? = answers[q.id] { return n }
        return nil
    }

    /// A one-tap answer: show it chosen for a moment, then move on.
    private func choose(_ q: HDSurveyQuestion, _ v: HDSurveyValue) {
        answers[q.id] = v
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { if self.q?.id == q.id { advance(q, v) } }
    }

    private func toggle(_ q: HDSurveyQuestion, _ o: String) {
        if q.multiple == true {
            if let i = picked.firstIndex(of: o) { picked.remove(at: i) } else { picked.append(o) }
        } else {
            picked = [o]
            choose(q, .list([o]))
        }
    }

    private func advance(_ q: HDSurveyQuestion, _ v: HDSurveyValue?) {
        if let v { answers[q.id] = v } else { answers[q.id] = nil }
        typing = false
        let done = isLast
        onAnswer(answers, done)
        withAnimation(.easeInOut(duration: 0.2)) {
            if done { finished = true } else { step += 1; picked = []; text = "" }
        }
        if done {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { close() }
        }
    }

    private func close() {
        guard shown else { return }
        withAnimation(.easeIn(duration: 0.25)) { shown = false }
        let f = finished
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { onClose(f) }
    }
}
