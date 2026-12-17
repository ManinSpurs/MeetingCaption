import Foundation
import Testing
@testable import CaptionCore

@Suite("Korean–English translation direction")
struct CaptionTranslationTargetTests {
    @Test func koreanSpeechIsTranslatedIntoEnglishAndEverythingElseIntoKorean() {
        #expect(CaptionTranslationTarget.languageCode(forSource: "ko-KR") == "en")
        #expect(CaptionTranslationTarget.languageCode(forSource: "ko_KR") == "en")
        #expect(CaptionTranslationTarget.languageCode(forSource: "en-US") == "ko")
        #expect(CaptionTranslationTarget.languageCode(forSource: "ja-JP") == "ko")
        #expect(CaptionTranslationTarget.localeIdentifier(forSource: "ko-KR") == "en-US")
        #expect(CaptionTranslationTarget.localeIdentifier(forSource: "en-US") == "ko-KR")
        #expect(CaptionTranslationTarget.displayName(forSource: "ko-KR") == "영어")
        #expect(CaptionTranslationTarget.displayName(forSource: "en-GB") == "한국어")
        #expect(CaptionTranslationTarget.directionLabel(forSource: "ko-KR") == "한국어 → 영어")
        #expect(CaptionTranslationTarget.directionLabel(forSource: "en-US") == "영어 → 한국어")
    }

    @Test func koreanRecordExportsAnEnglishSidecar() throws {
        var transcript = Transcript(title: "회의", locale: "ko-KR", source: "system")
        transcript.captions = [Caption(start: 0, end: 1.5, text: "안녕하세요", koreanText: "Hello")]
        #expect(transcript.koreanTranscript.locale == "en-US")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let written = try TranscriptExport.write(transcript, to: directory.appendingPathComponent("meeting.txt"), format: .txt)
        #expect(written.map(\.lastPathComponent).sorted() == ["meeting.bilingual.txt", "meeting.en.txt", "meeting.txt"])
        #expect(try String(contentsOf: directory.appendingPathComponent("meeting.en.txt"), encoding: .utf8) == "Hello")
    }

    @Test func fixedKoreanRenderingsComeBackAsTheEnglishTerm() throws {
        let glossary = Glossary(entries: [GlossaryEntry(term: "heap", korean: "힙"),
                                          GlossaryEntry(term: "eigenvalue", korean: "고유값")])
        let protection = try #require(glossary.protectKorean("힙에서 고유값을 구합니다."))
        #expect(protection.text == "QXZ0Q에서 QXZ1Q을 구합니다.")
        #expect(protection.renderings == ["heap", "eigenvalue"])
        #expect(protection.restore("We find the QXZ1Q in the QXZ0Q.") == "We find the eigenvalue in the heap.")
        // A rendering inside a longer word is left for the translator.
        #expect(glossary.protectKorean("힙합 공연") == nil)
        #expect(glossary.protectKorean("최고유값") == nil)
        #expect(glossary.protectKorean("용어가 없습니다.") == nil)
        // Stacked particles still mark the end of the term.
        #expect(glossary.protectKorean("힙에서는 찾습니다.")?.text == "QXZ0Q에서는 찾습니다.")
        #expect(glossary.protectKorean("힙에서도 찾습니다.")?.text == "QXZ0Q에서도 찾습니다.")
        #expect(glossary.protectKorean("고유값에서는 다릅니다.")?.text == "QXZ0Q에서는 다릅니다.")
    }

    @Test func oneSyllableRenderingsDoNotSwallowLongerWords() {
        let glossary = Glossary(entries: [GlossaryEntry(term: "soup", korean: "국")])
        #expect(glossary.protectKorean("국가 정책을 설명합니다.") == nil)
        #expect(glossary.protectKorean("국가는 다릅니다.") == nil)
        #expect(glossary.protectKorean("국 맛이 좋습니다.")?.text == "QXZ0Q 맛이 좋습니다.")
        #expect(glossary.protectKorean("국에서 맛이 납니다.")?.text == "QXZ0Q에서 맛이 납니다.")
    }

    @Test func sharedKoreanRenderingsAreLeftForTheTranslator() {
        for entries in [[GlossaryEntry(term: "apple", korean: "사과"), GlossaryEntry(term: "apology", korean: "사과")],
                        [GlossaryEntry(term: "apology", korean: "사과"), GlossaryEntry(term: "apple", korean: "사과")]] {
            let glossary = Glossary(entries: entries + [GlossaryEntry(term: "heap", korean: "힙")])
            #expect(glossary.protectKorean("사과를 받아들였습니다.") == nil)
            let protection = glossary.protectKorean("힙에서 사과를 찾습니다.")
            #expect(protection?.text == "QXZ0Q에서 사과를 찾습니다.")
            #expect(protection?.renderings == ["heap"])
        }
        // The same term saved twice with one rendering is not ambiguous.
        let repeated = Glossary(entries: [GlossaryEntry(term: "heap", korean: "힙"), GlossaryEntry(term: "Heap", korean: "힙")])
        #expect(repeated.protectKorean("힙에서")?.renderings.count == 1)
    }
}
