# Fingertip auf dem iPhone testen

**Ziel** ist ein kostenloser, lokal signierter Entwicklungsbuild auf einem echten iPhone. Der Test nutzt das mitgelieferte Herz und läuft ohne Backend und ohne F13 Espresso.

Das [Capacitor-Projekt](../../../apps/web/ios/App/App.xcodeproj/project.pbxproj) und das registrierte [Swift-Plugin für Core Haptics](../../../apps/web/ios/App/App/SceneDelegate.swift) sind bereits vorhanden. Xcode signiert und installiert Fingertip über dein kostenloses Apple-Konto als **Personal Team**. Bei diesem Weg läuft das Profil nach sieben Tagen ab. Danach kannst du die App erneut mit Xcode ausführen und installieren. [Apple zum Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account) · [Apple zum Start auf einem Gerät](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)

## 1. Offline-Build auf dem Mac vorbereiten

- [ ] Öffne auf dem Mac den Branch `ios-version` mit der Offline-Build-Vorbereitung.
- [ ] Installiere Xcode **26 oder neuer** in einer Version, die das iOS deines iPhones unterstützt. Öffne Xcode einmal für die Ersteinrichtung und prüfe, ob `xcodebuild -version` im Terminal die erwartete Version ausgibt. [Capacitor-8-Anforderungen](https://capacitorjs.com/docs/v8/getting-started/environment-setup)
- [ ] Verwende die Node-Version aus [`.nvmrc`](../../../.nvmrc), aktuell `26.13.1`, mit npm 11 oder neuer. Führe die Paketinstallation gemäß `AGENTS.md` über [Aikido Safe Chain](https://github.com/AikidoSec/safe-chain#installation) aus.
- [ ] Führe im Repo-Stamm die folgenden Befehle aus. Für diese App-Vorbereitung brauchst du keine `.env` und keinen gestarteten Server.

```bash
npm ci
bash scripts/prepare-ios-offline.sh
open apps/web/ios/App/App.xcodeproj
```

Das [Offline-Skript](../../../scripts/prepare-ios-offline.sh) baut das Frontend mit leerer API-URL und kopiert es ins iOS-Projekt. Es prüft, ob die Startseite und das Herz im nativen Projekt liegen und ob die WebView die lokalen Dateien verwendet. Bei Erfolg gibt es den `open`-Befehl aus. Warte in Xcode, bis die Swift-Pakete aufgelöst sind.

## 2. Fingertip direkt aufs iPhone installieren

- [ ] Verbinde das entsperrte iPhone per USB mit dem Mac und bestätige bei Bedarf **Diesem Computer vertrauen**.
- [ ] Melde dich in Xcode unter **Settings → Accounts** mit deinem Apple-Konto an. Wähle im Projekt das Target **App** und unter **Signing & Capabilities** die Option **Automatically manage signing**. Stelle **Team** auf dein **Personal Team**. Damit verwaltet Xcode das Entwicklungszertifikat und das Installationsprofil für dich.
- [ ] Falls Xcode meldet, dass `app.fingertip.mobile` für dein Team nicht registriert werden kann, trage für den lokalen Test im Target eine eindeutige Bundle-ID ein, etwa `app.fingertip.mobile.dev.<kuerzel>` mit deinem Kürzel. Behalte Änderungen an Team und Test-Bundle-ID lokal in deinem Checkout.
- [ ] Wähle das physische iPhone neben dem Scheme **App** als Ziel. Falls Developer Mode fehlt, öffne auf dem iPhone **Einstellungen → Datenschutz & Sicherheit → Entwicklermodus**, aktiviere ihn, starte das iPhone neu und bestätige ihn danach. Falls der Menüpunkt fehlt, kopple das Gerät zuerst in Xcode und versuche einmal, die App auszuführen. [Apple zum Entwicklermodus](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)
- [ ] Drücke **Run** (`⌘R`). Xcode soll Fingertip auf dem iPhone installieren und öffnen. Falls iOS **Nicht vertrauenswürdiger Entwickler** meldet, prüfe unter **Einstellungen → Allgemein → VPN & Geräteverwaltung**, ob dein Entwicklerprofil zur Bestätigung angeboten wird. Wenn der Start fehlschlägt, halte die erste konkrete Xcode-Fehlermeldung samt iOS- und Xcode-Version fest.

## 3. Auf dem iPhone ohne F13 prüfen

| Prüfung | Erwartetes Ergebnis |
| --- | --- |
| App beenden, auf dem iPhone Flugmodus einschalten und WLAN ausgeschaltet lassen. Fingertip vom Home-Bildschirm öffnen. | Das mitgelieferte [Herz](../../../apps/web/src/state/defaultHeartPlate.ts) erscheint und ist direkt erkundbar. |
| Das Herz bei ausgeschaltetem VoiceOver mit einem Finger abtasten. Erst die Außenkontur, dann eine Innenlinie und freie Fläche überstreichen. | An den Linien ist Haptik spürbar. Außen- und Innenlinien lassen sich unterscheiden und freie Fläche bleibt vibrationsfrei. |
| Bei hörbarer Lautstärke die Zeichnung erneut erkunden. | Das lokale akustische Feedback reagiert auf die Bewegung. |
| VoiceOver einschalten und das Tastbild fokussieren. Zweimal tippen, um die Übersicht zu hören. Erneut doppeltippen, um ein Bauteil zu erkunden. | VoiceOver erreicht das Tastbild und die App führt durch die Bestandteile. |
| Zum Home-Bildschirm wechseln, dann Fingertip erneut öffnen und das Herz weiter erkunden. | Die Zeichnung ist wieder sichtbar. Touch, Audio und Haptik reagieren erneut. |

- [ ] Trage iPhone-Modell, iOS-Version, Xcode-Version und Commit (`git rev-parse --short HEAD`) zum Testergebnis ein. Notiere je Prüfung das Ergebnis und bei Abweichungen die Schritte zur Reproduktion.

Bis Januar bleiben neue Zeichnungen aus Espresso und die Live-Sprache außerhalb dieses Gerätetests. Falls wir vorher den Ablauf für neue Zeichnungen testen müssen, kann ein lokaler Testserver ein vorhandenes Tastbild als feste Antwort liefern. Die echte Generierung prüfen wir, sobald F13 wieder verfügbar ist.

Nach Änderungen am Frontend wiederhole `bash scripts/prepare-ios-offline.sh`. Starte die App anschließend erneut über Xcode.
