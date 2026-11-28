export const TACTILE_CONSTANTS = {
  // Physical-mm calibration: pxPerMm = Math.min(innerWidth, innerHeight) / deviceShortEdgeMm
  // Override via ?mm=64 after measuring the physical stage handset with a ruler.
  DEFAULT_MOBILE_SHORT_EDGE_MM: 66,
  DEFAULT_TABLET_SHORT_EDGE_MM: 148,
  EDGE_RAIL_HALF_WIDTH_MM: 1.0, // 2.0 mm magnetic contour corridor (zoom-compensated)
  OPEN_STROKE_TRACE_WIDTH_MM: 4.0, // Palani, Fink & Giudice (2020) active line-tracing width
  BEZEL_DEAD_ZONE_GUTTER_X_PX: 36, // 34–38 px outer horizontal gutter (prevents OS Swipe-Back)
  BEZEL_DEAD_ZONE_GUTTER_Y_PX: 18, // 16–20 px outer vertical gutter

  // Anti-"Speech-Interruption-Wall" 3-Tier Disclosure Gates
  FAST_SWEEP_SILENCE_PX_PER_SEC: 180, // Above this speed: ZERO TTS (haptics + non-speech audio only)
  SLOW_SPEAK_MAX_PX_PER_SEC: 120, // Must slow below this to trigger Tier-2 label
  TIER2_NAME_DWELL_MS: 150, // Concise 1–3 word cached region label
  TIER3_EXPLAIN_DWELL_MS: 850, // Deep dwell / double-tap full explanation
  MOTION_ACTIVE_MIN_PX_PER_SEC: 10, // Below this: stationary finger fades friction silent
  TEXTURE_REPEAT_COOLDOWN_MS: 250, // Prevents Android Chrome WebView/browser vibration IPC drops
  HAPTIC_MAX_HZ: 15, // Native bridge rate cap (<= 15 Hz)
  HAPTIC_MIN_LOCKOUT_MS: 65, // Minimum temporal lockout between discrete ticks
  HAPTIC_MIN_DISPLACEMENT_PX: 28, // Spatial displacement lockout inside filled regions
  RESTING_BPM: 72,
  SPRINT_BPM: 150, // bpmScale = 2.08 (~2.1x live acceleration)

  // DIN 32976 + BANA Swell-Paper Thermal Physics
  MIN_SWELL_STROKE_MM: 1.0, // Pure #000000 raised contour
  SWELL_KNOCKOUT_STROKE_MM: 6.0, // 1.0 + 2 * 2.5 mm = exact 2.5 mm BANA white gap/side
  SWELL_ORIENTATION_NOTCH_MM: 12.0, // Top-right corner tactile page-orientation mark
  BRAILLE_TARGET_RAISED_HEIGHT_MM: 0.6, // DIN 32976 >= 0.5 mm (0.6–0.7 mm tactile reading height)
  BRAILLE_DOT_PRE_SWELL_RADIUS_MM: 0.6, // 1.20 mm printed dot compensating thermal spread (1.17–1.43 mm)
  BRAILLE_DOT_NOMINAL_DIAMETER_MM: 1.5, // ISO 17351 Marburg-Medium tactile dot diameter
  BRAILLE_DOT_PITCH_MM: 2.5,
  BRAILLE_CELL_PITCH_MM: 6.0,
  BRAILLE_LINE_PITCH_MM: 10.0,
} as const;

export const ESPRESSO_LANGUAGES = [
  'en',
  'fr',
  'de',
  'es',
  'it',
  'pt-PT',
  'pt-BR',
  'nl',
  'ca',
  'eu',
  'gl',
  'cy',
  'ga',
  'mt',
  'sv',
  'da',
  'nb',
  'fi',
  'is',
  'pl',
  'cs',
  'sk',
  'hu',
  'sl',
  'hr',
  'ro',
  'et',
  'lv',
  'lt',
  'bg',
  'sr',
  'sr-Latn',
  'bs',
  'mk',
  'sq',
  'el',
  'tr',
  'uk',
  'ru',
  'be',
  'zh-Hans',
  'zh-Hant',
  'ja',
  'ko',
  'id',
  'ms',
  'fil',
  'vi',
  'th',
  'hi',
  'bn',
  'ar',
  'fa',
  'ur',
  'he',
] as const;

export type EspressoLanguage = (typeof ESPRESSO_LANGUAGES)[number];

export const SUPPORTED_APP_LOCALES = ['en', 'de'] as const;
export type AppLocale = (typeof SUPPORTED_APP_LOCALES)[number];

export const ESPRESSO_LIMITS = {
  MODEL: 'espresso',
  MAX_TEXT_CHARS: 8_000,
  MAX_REF_IMAGE_BYTES: 5 * 1024 * 1024,
  MAX_BODY_BYTES: 8 * 1024 * 1024,
  TIMEOUT_MS: 300_000,
  MAX_RETRIES: 0,
  MIN_QUEUE_SPACING_MS: 600,
} as const;

export const SVG_SANITIZER_LIMITS = {
  MAX_INPUT_BYTES: 1_500_000,
  MAX_ELEMENTS: 5_000,
  MAX_DEPTH: 32,
  MAX_ATTRS_PER_ELEMENT: 32,
  MAX_PATH_ATTR_CHARS: 100_000,
} as const;

export const GRADIUM_CONSTANTS = {
  API_BASE: 'https://api.gradium.ai/api',
  TOKEN_ENDPOINT: 'https://api.gradium.ai/api/api-keys/token',
  WS_ASR_URL: 'wss://api.gradium.ai/api/speech/asr',
  WS_TTS_URL: 'wss://api.gradium.ai/api/speech/tts',
  TTS_ROTATE_SECONDS: 240,
  MAX_IN_FLIGHT_TTS_REQS: 2,
  STT_DELAY_FRAMES: 6,
  VAD_HORIZON_S: 2.0,
  VAD_INACTIVITY_THRESHOLD: 0.72,
  DEFAULT_PADDING_BONUS: -0.8,
  VOICES: {
    dePrimary: 'aBNlTApBeOlVKa23', // Lorena
    deAlt: '3ZKKapPOvuWFcw9f', // Anton
    enPrimary: '4SZHfMpw-p46Ywgs', // Harper
    enAlt: 'POBHtemksfWQbng0', // Garrett
  },
} as const;

export const GEMINI_MODELS = {
  DECISION: 'gemini-decision-1',
  NEON: 'gemini-4-neon',
  HYDROGEN: 'gemini-4-hydrogen',
} as const;

export const EXPERIENCE_WS_LIMITS = {
  MAX_AUDIENCE_SOCKETS: 500,
  MAX_STAGE_SOCKETS: 16,
  CLIENT_SEND_HZ: 12,
  STAGE_BROADCAST_HZ: 30,
  STAGE_AUTH_TIMEOUT_MS: 3_000,
  MAX_FRAME_BYTES: 4_096,
} as const;

// Linear-time (star-height 1, ReDoS-safe) check for open cubic Bezier flow paths (M ... C ...).
export const FLOW_PATH_REGEX = /^M[\d\s.,-]+C[\d\s.,C-]+$/;
export const PLATE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
