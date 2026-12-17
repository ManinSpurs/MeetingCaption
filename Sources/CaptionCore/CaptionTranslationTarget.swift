import Foundation

/// Which language a record's captions are translated into. Korean speech is translated into
/// English and every other language into Korean, so one app covers both directions of a
/// Korean–English conversation. The translation is still stored in `Caption.koreanText`,
/// whose name is kept so existing records decode unchanged.
public enum CaptionTranslationTarget {
    /// "ko-KR", "ko_KR", "KO" → "ko".
    public static func sourceLanguage(_ locale: String) -> String {
        locale.replacingOccurrences(of: "_", with: "-")
            .split(separator: "-").first.map { $0.lowercased() } ?? ""
    }

    public static func isKorean(_ locale: String) -> Bool { sourceLanguage(locale) == "ko" }

    /// The translation's language code: "en" for Korean speech, otherwise "ko".
    public static func languageCode(forSource locale: String) -> String { isKorean(locale) ? "en" : "ko" }

    /// The translation's locale identifier, used for the translated transcript.
    public static func localeIdentifier(forSource locale: String) -> String { isKorean(locale) ? "en-US" : "ko-KR" }

    /// The translation's language in Korean, for labels: "영어" or "한국어".
    public static func displayName(forSource locale: String) -> String { isKorean(locale) ? "영어" : "한국어" }

    /// The direction in Korean, for labels: "한국어 → 영어" or "영어 → 한국어" for an English record.
    public static func directionLabel(forSource locale: String) -> String {
        if isKorean(locale) { return "한국어 → 영어" }
        let source = sourceLanguage(locale)
        let name = source == "en" ? "영어"
            : (Locale(identifier: "ko").localizedString(forLanguageCode: source) ?? source)
        return "\(name) → 한국어"
    }
}
