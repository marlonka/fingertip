import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { encode as encodeQr } from 'uqr';
import { announceToAT } from '../platform/a11yAnnouncer';
import { useA11yStore } from '../state/a11yStore';
import { F13FiducialDots, FingertipMark } from '../components/F13Icons';

const APK_RELEASE_URL =
  'https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk';
const APK_SHA256_URL =
  'https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk.sha256';

function BlueprintQr({ url, label }: { url: string; label: string }) {
  const qr = useMemo(() => encodeQr(url, { ecc: 'M', border: 2 }), [url]);

  const cells = useMemo(() => {
    const list: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < qr.data.length; y += 1) {
      const row = qr.data[y];
      if (!row) {
        continue;
      }
      for (let x = 0; x < row.length; x += 1) {
        if (row[x]) {
          list.push({ x, y });
        }
      }
    }
    return list;
  }, [qr]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={196}
      height={196}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className="block h-[196px] w-[196px] max-w-full bg-[#FFFFFF]"
    >
      <rect x={0} y={0} width={qr.size} height={qr.size} fill="#FFFFFF" />
      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill="#000000"
        />
      ))}
    </svg>
  );
}

export function DownloadApkPage() {
  const locale = useA11yStore((state) => state.locale);
  const setLocale = useA11yStore((state) => state.setLocale);
  const [copyStatus, setCopyStatus] = useState<string>('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const pageRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = useMemo(() => {
    if (locale === 'de') {
      return {
        skipToMain: 'Zum Hauptinhalt springen',
        navExplore: 'Erkunden',
        heroTitle: 'Jede Grafik ertasten.',
        heroSub:
          'Native Vektorgrafiken zum Ertasten, synchronen Hören und Drucken auf Schwellpapier. Entwickelt für Unabhängigkeit, spielbar für alle.',
        downloadCta: 'APK laden',
        verifySha: 'SHA-256 prüfen',
        copyUrl: 'URL kopieren',
        copied: 'Kopiert',
        copiedAnnounce: 'APK-URL kopiert.',
        copyFailed: 'Kopieren fehlgeschlagen',
        androidHeading: 'Android-App mit nativen LRA-Haptiken',
        androidMeta: 'Android 10+ · 12 Offline-Tastgrafiken · Keine API-Schlüssel im Paket',
        androidSteps: [
          'QR-Code scannen oder APK laden wählen.',
          'Installation aus dem Browser einmalig zulassen.',
          'Fingertip öffnen und einen Finger auf die Fläche legen.',
        ],
        iosHeading: 'iPhone und iPad',
        iosTier1Title: 'Sofort in Safari installieren (PWA)',
        iosTier1Body:
          'Web Audio Reibung unter 10 ms, 65–140 Hz Gehäuse-Impulse, Gradium-Sprache, Kamera-Linse und das Publikums-Erlebnis laufen direkt ohne App Store.',
        iosTier1Steps: [
          'Fingertip in Safari öffnen.',
          'Unten auf Teilen tippen.',
          'Zum Home-Bildschirm wählen und Hinzufügen tippen.',
        ],
        iosTier2Title: 'Nativer CoreHaptics-Build im Repository',
        iosTier2Body:
          'Das Capacitor-8-Swift-Plugin für CHHapticEngine und der iOS-Workflow liegen im öffentlichen Repository bereit für TestFlight mit Apple-Developer-Zertifikat.',
        qrLabel: 'QR-Code für den Android APK-Download von Fingertip',
        footCommons: 'Bibliothek',
        footPostcard: 'Tastkarte',
        footExperience: 'Publikumsmodus',
      };
    }
    return {
      skipToMain: 'Skip to main content',
      navExplore: 'Explore',
      heroTitle: 'Feel any diagram.',
      heroSub:
        'Native vector graphics you can trace by touch, hear in sync and print on swell paper. Built for blind independence, playable by everyone.',
      downloadCta: 'Download APK',
      verifySha: 'Verify SHA-256',
      copyUrl: 'Copy URL',
      copied: 'Copied',
      copiedAnnounce: 'APK URL copied.',
      copyFailed: 'Copy failed',
      androidHeading: 'Android app with native LRA haptics',
      androidMeta: 'Android 10+ · 12 offline tactile plates · Zero secrets in bundle',
      androidSteps: [
        'Scan the QR code or select Download APK.',
        'Allow installation from your browser once when prompted.',
        'Open Fingertip and rest one finger on the plate.',
      ],
      iosHeading: 'iPhone and iPad',
      iosTier1Title: 'Install today in Safari (PWA)',
      iosTier1Body:
        'Sub-10 ms Web Audio friction, 65–140 Hz chassis thumps, Gradium voice, Camera Lens and audience mode run immediately with no Mac or App Store delay.',
      iosTier1Steps: [
        'Open Fingertip in Safari.',
        'Tap the Share icon in the bottom toolbar.',
        'Select Add to Home Screen, then tap Add.',
      ],
      iosTier2Title: 'Native CoreHaptics build in repository',
      iosTier2Body:
        'The Capacitor 8 Swift CHHapticEngine plugin and iOS build workflow live in the public repository, ready for TestFlight archive with an Apple Developer certificate.',
      qrLabel: 'QR code linking to the Fingertip Android APK release',
      footCommons: 'Commons',
      footPostcard: 'Postcard',
      footExperience: 'Audience mode',
    };
  }, [locale]);

  const handleCopyReleaseUrl = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(APK_RELEASE_URL);
      ok = true;
    } catch {
      ok = false;
    }
    setCopyState(ok ? 'copied' : 'failed');
    setCopyStatus(ok ? copy.copied : copy.copyFailed);
    announceToAT(ok ? copy.copiedAnnounce : copy.copyFailed, ok ? 'normal' : 'high', pageRef.current, {
      allowDuringGradiumSpeech: true,
    });
    timerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setCopyStatus('');
    }, 2_200);
  }, [copy.copied, copy.copiedAnnounce, copy.copyFailed]);

  return (
    <div
      ref={pageRef}
      lang={locale}
      className="min-h-dvh bg-[var(--ft-bg)] text-[var(--ft-fg)]"
    >
      <div id="ft-live-polite" aria-live="polite" aria-atomic="true" className="visually-hidden" />
      <div
        id="ft-live-assertive"
        aria-live="assertive"
        aria-atomic="true"
        className="visually-hidden"
      />
      <a
        href="#download-main"
        className="visually-hidden fixed left-2 top-2 z-50 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-3 py-2 text-[0.875rem] leading-[1.35] text-[var(--ft-accent-ink)]"
      >
        {copy.skipToMain}
      </a>

      <div className="mx-auto min-h-dvh w-full max-w-[776px] border-x-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)]">
        {/* Architectural Blueprint Top Header */}
        <header className="flex min-h-[56px] flex-wrap items-stretch border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] sm:min-h-[72px]">
          <Link
            href="/"
            aria-label="Fingertip"
            className="flex min-h-[48px] w-[56px] shrink-0 items-center justify-center border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] sm:w-[72px]"
          >
            <FingertipMark className="h-[28px] w-auto text-[var(--ft-fg)] sm:h-[34px]" />
          </Link>

          <div className="flex min-h-[48px] min-w-[140px] flex-1 flex-wrap items-center gap-x-2.5 gap-y-0.5 px-3 py-2 sm:px-4">
            <span className="text-[length:var(--ft-min-body-size)] font-medium leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)]">
              Fingertip
            </span>
            <span
              aria-hidden="true"
              className="hidden h-4 w-[var(--ft-hairline-width)] bg-[var(--ft-hairline)] sm:inline-block"
            />
            <span className="min-w-0 break-words text-[0.75rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
              Espresso · F13
            </span>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-stretch">
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
              className="min-h-[48px] min-w-[56px] border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {locale === 'en' ? 'DE' : 'EN'}
            </button>

            <Link
              href="/"
              className="inline-flex min-h-[48px] min-w-0 max-w-full items-center break-words border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
            >
              {copy.navExplore}
            </Link>
          </div>
        </header>

        <main id="download-main" tabIndex={-1}>
          {/* Hero Section */}
          <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-[16px] py-8 md:px-10 md:py-14">
            <h1 className="break-words text-[1.75rem] font-normal leading-[1.08] tracking-[-0.02em] text-[var(--ft-fg)] sm:text-[2.625rem]">
              {copy.heroTitle}
            </h1>
            <p className="mt-4 max-w-[56ch] break-words text-[length:var(--ft-min-body-size)] font-normal leading-[1.45] tracking-[0.14px] text-[var(--ft-ink-secondary)]">
              {copy.heroSub}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={APK_RELEASE_URL}
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] max-w-full items-center break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-fg)] bg-[var(--ft-accent)] px-5 py-2 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)]"
              >
                {copy.downloadCta}
              </a>
              <a
                href={APK_SHA256_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] max-w-full items-center break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-[length:var(--ft-min-body-size)] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
              >
                {copy.verifySha}
              </a>
            </div>
          </section>

          {/* Android APK + Sharp 0px QR Specimen Band */}
          <section className="grid grid-cols-1 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col items-center justify-center border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] p-[20px] md:border-b-0 md:border-r-[length:var(--ft-hairline-width)] md:p-8">
              <div className="relative max-w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[#FFFFFF] p-[16px]">
                <F13FiducialDots variant="outer" />
                <BlueprintQr url={APK_RELEASE_URL} label={copy.qrLabel} />
              </div>
              <p className="f13-tnum mt-5 max-w-full break-words text-center text-[0.75rem] leading-[1.35] tracking-[0.2px] text-[var(--ft-ink-secondary)]">
                apk-latest / fingertip.apk
              </p>
            </div>

            <div className="flex min-w-0 flex-col justify-between p-[16px] md:p-8">
              <div className="min-w-0">
                <h2 className="break-words text-[1.25rem] font-normal leading-[1.2] tracking-[0.2px] text-[var(--ft-fg)]">
                  {copy.androidHeading}
                </h2>
                <p className="f13-tnum mt-2 break-words text-[0.75rem] leading-[1.35] tracking-[0.2px] text-[var(--ft-ink-secondary)]">
                  {copy.androidMeta}
                </p>

                <ol className="mt-5 space-y-2.5 text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-fg)]">
                  {copy.androidSteps.map((step, index) => (
                    <li key={step} className="flex min-w-0 items-baseline gap-3">
                      <span className="f13-tnum w-[2.2ch] shrink-0 text-[var(--ft-ink-secondary)]">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1 break-words">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="mt-6 flex min-w-0 flex-wrap items-center gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-4">
                <button
                  type="button"
                  data-copied={copyState === 'copied' ? '' : undefined}
                  data-failed={copyState === 'failed' ? '' : undefined}
                  onClick={() => void handleCopyReleaseUrl()}
                  className="min-h-[48px] max-w-full break-words rounded-none border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-2 text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                >
                  {copy.copyUrl}
                </button>
                <span
                  className={`min-w-0 break-words text-[0.8125rem] leading-[1.35] transition-opacity duration-150 ${
                    copyStatus.length > 0 ? 'opacity-100' : 'opacity-0'
                  } ${
                    copyState === 'failed'
                      ? 'text-[var(--ft-alert-text)]'
                      : 'text-[var(--ft-success-text)]'
                  }`}
                >
                  {copyStatus}
                </span>
              </div>
            </div>
          </section>

          {/* Honest Two-Tier iOS Path */}
          <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-[16px] py-8 md:px-10">
            <h2 className="break-words text-[1.25rem] font-normal leading-[1.2] tracking-[0.2px] text-[var(--ft-fg)]">
              {copy.iosHeading}
            </h2>

            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="min-w-0 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-4">
                <h3 className="break-words text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.2px] text-[var(--ft-fg)]">
                  {copy.iosTier1Title}
                </h3>
                <p className="mt-2 break-words text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-ink-secondary)]">
                  {copy.iosTier1Body}
                </p>
                <ol className="mt-4 space-y-2 text-[length:var(--ft-min-body-size)] leading-[1.4] text-[var(--ft-fg)]">
                  {copy.iosTier1Steps.map((step, index) => (
                    <li key={step} className="flex min-w-0 items-baseline gap-3">
                      <span className="f13-tnum w-[2.2ch] shrink-0 text-[var(--ft-ink-secondary)]">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1 break-words">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="min-w-0 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-4">
                <h3 className="break-words text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.2px] text-[var(--ft-fg)]">
                  {copy.iosTier2Title}
                </h3>
                <p className="mt-2 break-words text-[length:var(--ft-min-body-size)] leading-[1.45] text-[var(--ft-ink-secondary)]">
                  {copy.iosTier2Body}
                </p>
                <p className="f13-tnum mt-4 break-words text-[0.75rem] leading-[1.4] text-[var(--ft-ink-secondary)] [overflow-wrap:anywhere]">
                  apps/web/ios · TactileHapticsPlugin.swift · .github/workflows/build-ios.yml
                </p>
              </div>
            </div>
          </section>
        </main>

        {/* Utility Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-4 px-[16px] py-4 md:px-10">
          <div className="flex items-center gap-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
            <FingertipMark className="h-[18px] w-auto shrink-0 text-[var(--ft-fg)]" />
            <span>Fingertip</span>
          </div>
          <nav
            aria-label="Secondary"
            className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-[0.8125rem] leading-[1.35]"
          >
            <Link
              href="/commons"
              className="inline-flex min-h-[48px] items-center text-[var(--ft-fg)] underline-offset-4 hover:underline"
            >
              {copy.footCommons}
            </Link>
            <Link
              href="/feel/human-heart"
              className="inline-flex min-h-[48px] items-center text-[var(--ft-fg)] underline-offset-4 hover:underline"
            >
              {copy.footPostcard}
            </Link>
            <Link
              href="/experience"
              className="inline-flex min-h-[48px] items-center text-[var(--ft-fg)] underline-offset-4 hover:underline"
            >
              {copy.footExperience}
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

export default DownloadApkPage;
