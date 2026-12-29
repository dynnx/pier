import SwiftUI

/// Languages and region: what metadata is written in, where "now in cinemas" looks, and the audio and subtitle order.
struct SettingsLanguagesSection: View {
    private var settings: AppSettings { .shared }

    var body: some View {
        SettingsStack {
            SettingsHeading("Titles and descriptions")
            SettingsLinkRow(symbol: "character.book.closed", title: "Metadata language",
                            detail: "Titles, synopses and artwork text from TMDB", value: SettingsLocaleData.languageName(settings[.metadataLanguage])) {
                SettingsChoiceScreen.route(
                    id: "metadata-language", title: "Metadata language",
                    subtitle: "Needs a TMDB key. Without one, Cinemeta answers in English.",
                    options: SettingsLocaleData.options(SettingsLocaleData.metadataLanguages, including: settings[.metadataLanguage],
                                                        name: SettingsLocaleData.languageName),
                    selection: changing(.metadataLanguage))
            }
            ToggleRow(symbol: "textformat", title: "Translate titles", detail: "Off keeps original English titles on cards",
                      isOn: changingBool(.metadataTranslateTitles))
            ToggleRow(symbol: "text.alignleft", title: "Translate descriptions", isOn: changingBool(.metadataTranslateDescriptions))

            SettingsHeading("Region")
            SettingsLinkRow(symbol: "mappin.and.ellipse", title: "Country",
                            detail: "Cinema release windows, certificates and where a title can be streamed",
                            value: SettingsLocaleData.regionName(settings[.region])) {
                SettingsChoiceScreen.route(
                    id: "region", title: "Country",
                    options: SettingsLocaleData.options(SettingsLocaleData.regions, including: settings[.region].uppercased(),
                                                        name: SettingsLocaleData.regionName),
                    selection: changing(.region))
            }

            SettingsHeading("Audio and subtitles")
            SettingsLinkRow(symbol: "globe", title: "Languages I understand",
                            detail: "Pier picks sources, sound and subtitles in these languages, the first one first",
                            value: MyLanguages.summary(settings.languagesIUnderstand)) {
                SettingsOrderedPickScreen.route(
                    id: "my-languages", title: "Languages I understand",
                    subtitle: "Pier picks sources, sound and subtitles in these languages, the first one first.",
                    options: LanguageBook.entries().map { SettingsOption(id: $0.code, name: $0.name, detail: $0.own == $0.name ? nil : $0.own) },
                    selection: Binding(get: { settings.languagesIUnderstand }, set: { settings.setMyLanguages($0) }), isSearched: true)
            }
            SettingsLinkRow(symbol: "speaker.wave.2", title: "Audio languages",
                            detail: "The first one a video has is played; streams in these languages rank higher",
                            value: MyLanguages.audioFollows(settings[.audioLanguages], settings.languagesIUnderstand) ? "Same as above" : SettingsLocaleData.summary(settings[.audioLanguages])) {
                SettingsOrderedPickScreen.route(
                    id: "audio-languages", title: "Audio languages", subtitle: "First match wins. Most people need only one.",
                    options: SettingsLocaleData.languages, selection: settings.binding(.audioLanguages), minimum: 1)
            }
            SettingsLinkRow(symbol: "captions.bubble", title: "Subtitle languages",
                            detail: "The order subtitles are searched and offered in",
                            value: MyLanguages.subtitlesFollow(settings[.subtitleLanguages], settings.languagesIUnderstand) ? "Same as above" : SettingsLocaleData.summary(settings[.subtitleLanguages])) {
                SettingsOrderedPickScreen.route(
                    id: "subtitle-languages", title: "Subtitle languages", subtitle: "First match wins. Most people need only one.",
                    options: SettingsLocaleData.languages, selection: settings.binding(.subtitleLanguages), minimum: 1)
            }
            SettingsLinkRow(symbol: "waveform", title: "I mainly watch", detail: MainVoice.detail, value: settings[.animeMainVoice].title) {
                SettingsChoiceScreen.route(id: "main-voice", title: "I mainly watch", options: MainVoice.allCases.map { SettingsOption(id: $0.rawValue, name: $0.title) },
                                           selection: Binding(get: { settings[.animeMainVoice].rawValue }, set: { settings[.animeMainVoice] = MainVoice(rawValue: $0) ?? .none }))
            }
            SettingsNote("Pier's own menus are in English on Apple TV.")
        }
    }

    /// Rows refetch when the language or region changes.
    private func changing(_ key: SettingKey<String>) -> Binding<String> {
        Binding(get: { settings[key] }, set: { value in
            guard value != settings[key] else { return }
            settings[key] = value
            NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
        })
    }

    private func changingBool(_ key: SettingKey<Bool>) -> Binding<Bool> {
        Binding(get: { settings[key] }, set: { value in
            settings[key] = value
            NotificationCenter.default.post(name: .harborSourcesChanged, object: nil)
        })
    }
}

/// Subtitle sources and language order, then Subling. Size and style live with the player's settings.
struct SettingsSubtitlesSection: View {
    private var settings: AppSettings { .shared }

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            SettingsStack {
                SettingsHeading("Languages")
                SettingsLinkRow(symbol: "captions.bubble", title: "Subtitle languages",
                                detail: "The order subtitles are searched and offered in",
                                value: SettingsLocaleData.summary(settings[.subtitleLanguages])) {
                    SettingsOrderedPickScreen.route(
                        id: "subtitle-languages", title: "Subtitle languages", subtitle: "First match wins. Most people need only one.",
                        options: SettingsLocaleData.languages, selection: settings.binding(.subtitleLanguages), minimum: 1)
                }

                SettingsHeading("Where subtitles come from")
                ToggleRow(symbol: "text.bubble", title: "OpenSubtitles", detail: "The free OpenSubtitles v3 add-on",
                          isOn: settings.binding(.subtitlesUseOpenSubtitles))
                ToggleRow(symbol: "puzzlepiece.extension", title: "Subtitle add-ons", detail: "Every installed add-on that offers subtitles",
                          isOn: settings.binding(.subtitlesUseAddons))
                ToggleRow(symbol: "sparkle.magnifyingglass", title: "Wyzie Subs", detail: "Searches several subtitle sites at once. Needs a Wyzie key.",
                          isOn: settings.binding(.subtitlesUseWyzie))
                SettingsLinkRow(symbol: "key", title: "Wyzie key", value: SettingsKeyCatalog.wyzie.rowValue) { SettingsKeyCatalog.wyzie.route }

                SettingsNote("Subtitle size, style and the forced or hearing-impaired preferences are under Player.")
                SettingsLinkRow(symbol: "play.rectangle", title: "Player settings") { .settingsSection("player") }
            }
            SublingSettingsSection()
        }
    }
}
