export const TACTILE_CONSTANTS = {
  DEFAULT_MOBILE_SHORT_EDGE_MM: 66,
  DEFAULT_TABLET_SHORT_EDGE_MM: 148,
  EDGE_RAIL_HALF_WIDTH_MM: 1.0,
  BEZEL_DEAD_ZONE_GUTTER_X_PX: 36,
  BEZEL_DEAD_ZONE_GUTTER_Y_PX: 18,
  MOTION_ACTIVE_MIN_PX_PER_SEC: 10,
  TEXTURE_REPEAT_COOLDOWN_MS: 250,
  HAPTIC_MAX_HZ: 15,
  HAPTIC_MIN_LOCKOUT_MS: 65,
  HAPTIC_MIN_DISPLACEMENT_PX: 28,
  RESTING_BPM: 72,
  SPRINT_BPM: 150,
} as const;

export const ESPRESSO_LANGUAGES = [
  'en', 'fr', 'de', 'es', 'it', 'pt-PT', 'pt-BR', 'nl', 'ca', 'eu', 'gl', 'cy', 'ga', 'mt',
  'sv', 'da', 'nb', 'fi', 'is', 'pl', 'cs', 'sk', 'hu', 'sl', 'hr', 'ro', 'et', 'lv', 'lt',
  'bg', 'sr', 'sr-Latn', 'bs', 'mk', 'sq', 'el', 'tr', 'uk', 'ru', 'be', 'zh-Hans', 'zh-Hant',
  'ja', 'ko', 'id', 'ms', 'fil', 'vi', 'th', 'hi', 'bn', 'ar', 'fa', 'ur', 'he',
] as const;

export type EspressoLanguage = (typeof ESPRESSO_LANGUAGES)[number];

export const SUPPORTED_APP_LOCALES = ['en'] as const;
export type AppLocale = (typeof SUPPORTED_APP_LOCALES)[number];

export const ESPRESSO_LIMITS = {
  MODEL: 'espresso',
  MAX_TEXT_CHARS: 8_000,
  MAX_REF_IMAGE_BYTES: 5 * 1024 * 1024,
  MAX_BODY_BYTES: 8 * 1024 * 1024,
  TIMEOUT_MS: 300_000,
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
  VOICES: { enPrimary: '4SZHfMpw-p46Ywgs', enAlt: 'POBHtemksfWQbng0' },
} as const;

export const GEMINI_MODELS = {
  NEON: 'gemini-4-neon',
  LIVE: 'gemini-3.8-live',
} as const;

export const GEMINI_LIVE_CONSTANTS = {
  MODEL: 'gemini-3.8-live',
  WS_CONSTRAINED_URL:
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained',
  INPUT_SAMPLE_RATE_HZ: 16_000,
  OUTPUT_SAMPLE_RATE_HZ: 24_000,
  DEFAULT_VOICE_NAME: 'Aoede',
  SESSION_EXPIRE_MINUTES: 30,
  NEW_SESSION_EXPIRE_MINUTES: 2,
  VOICE_ZOOM_IN_FACTOR: 3,
  VOICE_ZOOM_OUT_FACTOR: 1,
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
