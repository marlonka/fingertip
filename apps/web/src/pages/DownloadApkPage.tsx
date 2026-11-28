import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { encode as encodeQr } from 'uqr';
import { useA11yStore } from '../state/a11yStore';
import { F13FiducialDots, F13Mark } from '../components/F13Icons';

const APK_RELEASE_URL =
  'https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk';
const APK_SHA256_URL =
  'https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk.sha256';

let lastDownloadCopyText = '';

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
      className="block h-[196px] w-[196px] bg-[#FFFFFF]"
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
        navExplore: 'Erkunden',
        heroTitle: 'Jede Grafik ertasten.',
        heroSub:
          'Native Vektorgrafiken zum Ertasten, synchronen Hören und Drucken auf Schwellpapier. Entwickelt für Unabhängigkeit, spielbar für alle.',
        downloadCta: 'APK laden',
        verifySha: 'SHA-256 prüfen',
        copyUrl: 'URL kopieren',
        copied: 'Kopiert',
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
      navExplore: 'Explore',
      heroTitle: 'Feel any diagram.',
      heroSub:
        'Native vector graphics you can trace by touch, hear in sync and print on swell paper. Built for blind independence, playable by everyone.',
      downloadCta: 'Download APK',
      verifySha: 'Verify SHA-256',
      copyUrl: 'Copy URL',
      copied: 'Copied',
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
    let msg = ok ? copy.copied : copy.copyFailed;
    if (msg === lastDownloadCopyText) {
      msg = `${msg}\u00A0`;
    }
    lastDownloadCopyText = msg;
    setCopyState(ok ? 'copied' : 'failed');
    setCopyStatus('');
    requestAnimationFrame(() => {
      setCopyStatus(msg);
    });
    timerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setCopyStatus('');
    }, 2_200);
  }, [copy.copied, copy.copyFailed]);

  return (
    <div className="min-h-dvh bg-[#FFFFFF] text-[#000000]">
      <div className="mx-auto min-h-dvh w-full max-w-[776px] border-x-[0.5px] border-[#8C8C8C] bg-[#FFFFFF]">
        {/* Architectural Blueprint Top Header */}
        <header className="flex h-[72px] items-stretch border-b-[0.5px] border-[#8C8C8C]">
          <Link
            href="/"
            aria-label="Fingertip"
            className="flex w-[72px] shrink-0 items-center justify-center border-r-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] transition-colors duration-150 hover:bg-[#F5F5F5]"
          >
            <F13Mark className="h-auto w-[35px] text-[#000000]" />
          </Link>

          <div className="flex min-w-0 flex-1 items-center gap-3 px-4">
            <span className="text-[14px] font-medium tracking-[0.24px] text-[#000000]">
              Fingertip
            </span>
            <span aria-hidden="true" className="h-4 w-[0.5px] bg-[#8C8C8C]" />
            <span className="truncate text-[12px] font-normal tracking-[0.24px] text-[#595959]">
              Espresso · F13
            </span>
          </div>

          <button
            type="button"
            onClick={() => setLocale(locale === 'en' ? 'de' : 'en')}
            className="min-w-[56px] border-l-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-3 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
          >
            {locale === 'en' ? 'DE' : 'EN'}
          </button>

          <Link
            href="/"
            className="flex items-center border-l-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
          >
            {copy.navExplore}
          </Link>
        </header>

        <main>
          {/* Hero Section */}
          <section className="border-b-[0.5px] border-[#8C8C8C] px-5 py-10 md:px-10 md:py-14">
            <h1 className="text-[32px] font-normal leading-[1.08] tracking-[-0.02em] text-[#000000] sm:text-[42px]">
              {copy.heroTitle}
            </h1>
            <p className="mt-4 max-w-[56ch] text-[14px] font-normal leading-[1.45] tracking-[0.14px] text-[#595959]">
              {copy.heroSub}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={APK_RELEASE_URL}
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] items-center rounded-none border-[0.5px] border-[#000000] bg-[#FFCF22] px-6 text-[13px] font-normal tracking-[0.24px] text-[#000000] hover:bg-[#FFDC5E]"
              >
                {copy.downloadCta}
              </a>
              <a
                href={APK_SHA256_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[48px] items-center rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[13px] font-normal tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
              >
                {copy.verifySha}
              </a>
            </div>
          </section>

          {/* Android APK + Sharp 0px QR Specimen Band */}
          <section className="grid grid-cols-1 border-b-[0.5px] border-[#8C8C8C] md:grid-cols-[300px_1fr]">
            <div className="flex flex-col items-center justify-center border-b-[0.5px] border-[#8C8C8C] bg-[#F5F5F5] p-8 md:border-b-0 md:border-r-[0.5px]">
              <div className="relative border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] p-4">
                <F13FiducialDots variant="outer" />
                <BlueprintQr url={APK_RELEASE_URL} label={copy.qrLabel} />
              </div>
              <p className="mt-5 text-center text-[11px] tracking-[0.2px] tabular-nums text-[#595959]">
                apk-latest / fingertip.apk
              </p>
            </div>

            <div className="flex flex-col justify-between p-6 md:p-8">
              <div>
                <h2 className="text-[20px] font-normal leading-[1.2] tracking-[0.2px] text-[#000000]">
                  {copy.androidHeading}
                </h2>
                <p className="mt-2 text-[12px] leading-[1.35] tracking-[0.2px] tabular-nums text-[#595959]">
                  {copy.androidMeta}
                </p>

                <ol className="mt-5 space-y-2.5 text-[13px] leading-[1.45] text-[#000000]">
                  {copy.androidSteps.map((step, index) => (
                    <li key={step} className="flex items-baseline gap-3">
                      <span className="w-[2.2ch] shrink-0 tabular-nums text-[#595959]">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3 border-t-[0.5px] border-[#8C8C8C] pt-4">
                <button
                  type="button"
                  data-copied={copyState === 'copied' ? '' : undefined}
                  data-failed={copyState === 'failed' ? '' : undefined}
                  onClick={() => void handleCopyReleaseUrl()}
                  className="min-h-[44px] rounded-none border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-4 text-[12px] tracking-[0.24px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
                >
                  {copy.copyUrl}
                </button>
                <span
                  role="status"
                  className={`text-[12px] transition-opacity duration-150 ${
                    copyStatus.length > 0 ? 'opacity-100' : 'opacity-0'
                  } ${copyState === 'failed' ? 'text-[#B30000]' : 'text-[#05661E]'}`}
                >
                  {copyStatus}
                </span>
              </div>
            </div>
          </section>

          {/* Honest Two-Tier iOS Path */}
          <section className="border-b-[0.5px] border-[#8C8C8C] px-5 py-8 md:px-10">
            <h2 className="text-[20px] font-normal leading-[1.2] tracking-[0.2px] text-[#000000]">
              {copy.iosHeading}
            </h2>

            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="border-t-[0.5px] border-[#8C8C8C] pt-4">
                <h3 className="text-[13px] font-medium leading-[1.3] tracking-[0.2px] text-[#000000]">
                  {copy.iosTier1Title}
                </h3>
                <p className="mt-2 text-[13px] leading-[1.45] text-[#595959]">
                  {copy.iosTier1Body}
                </p>
                <ol className="mt-4 space-y-2 text-[13px] leading-[1.4] text-[#000000]">
                  {copy.iosTier1Steps.map((step, index) => (
                    <li key={step} className="flex items-baseline gap-3">
                      <span className="w-[2.2ch] shrink-0 tabular-nums text-[#595959]">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="border-t-[0.5px] border-[#8C8C8C] pt-4">
                <h3 className="text-[13px] font-medium leading-[1.3] tracking-[0.2px] text-[#000000]">
                  {copy.iosTier2Title}
                </h3>
                <p className="mt-2 text-[13px] leading-[1.45] text-[#595959]">
                  {copy.iosTier2Body}
                </p>
                <p className="mt-4 text-[12px] leading-[1.4] tabular-nums text-[#595959]">
                  apps/web/ios · TactileHapticsPlugin.swift · .github/workflows/build-ios.yml
                </p>
              </div>
            </div>
          </section>
        </main>

        {/* Utility Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-10">
          <div className="flex items-center gap-2 text-[12px] text-[#595959]">
            <F13Mark className="h-auto w-[15px] text-[#000000]" />
            <span>Fingertip</span>
          </div>
          <nav aria-label="Secondary" className="flex flex-wrap items-center gap-5 text-[12px]">
            <Link href="/commons" className="text-[#000000] underline-offset-4 hover:underline">
              {copy.footCommons}
            </Link>
            <Link
              href="/feel/human-heart"
              className="text-[#000000] underline-offset-4 hover:underline"
            >
              {copy.footPostcard}
            </Link>
            <Link href="/experience" className="text-[#000000] underline-offset-4 hover:underline">
              {copy.footExperience}
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

export default DownloadApkPage;
