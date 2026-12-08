export type Lang = 'en' | 'sw';

const dict = {
  en: {
    brand: 'ECO AI',
    nav_scan: 'Scan',
    nav_dashboard: 'Dashboard',
    offline_banner: 'You are offline. Saved scans will upload once you reconnect.',
    scanner_title: 'Scan Waste',
    scanner_sub: 'Take or upload a photo to see what kind of waste it is, where to put it, and how it affects nature.',
    upload_drop: 'Drop a photo here, or choose one below',
    btn_camera: 'Take Photo',
    btn_gallery: 'Upload Photo',
    btn_analyze: 'Scan Waste',
    btn_retry: 'Try Again',
    stage_uploading: 'Uploading photo...',
    stage_analysing: 'Identifying waste...',
    stage_identifying: 'Checking disposal rules...',
    stage_preparing: 'Preparing your result...',
    ai_disclaimer: 'AI can make mistakes. For batteries, chemicals, or medical waste, always follow local safety rules.',
  },
  sw: {
    brand: 'ECO AI',
    nav_scan: 'Changanua',
    nav_dashboard: 'Historia',
    offline_banner: 'Huna mtandao. Picha zitatumwa mtandao ukirudi.',
    scanner_title: 'Changanua Taka',
    scanner_sub: 'Piga au pakia picha kujua aina ya taka, mahali pa kuitupa, na athari zake kwa mazingira.',
    upload_drop: 'Weka picha hapa, au chagua hapa chini',
    btn_camera: 'Piga Picha',
    btn_gallery: 'Pakia Picha',
    btn_analyze: 'Changanua Taka',
    btn_retry: 'Jaribu Tena',
    stage_uploading: 'Inapakia picha...',
    stage_analysing: 'Inatambua taka...',
    stage_identifying: 'Inakagua mahali pa kutupa...',
    stage_preparing: 'Inaandaa majibu...',
    ai_disclaimer: 'AI inaweza kukosea. Kwa betri, kemikali, au taka za hospitali, fuata sheria za usalama.',
  },
} as const;

export type I18nKey = keyof typeof dict.en;

export function t(lang: Lang, key: I18nKey): string {
  return dict[lang]?.[key] ?? dict.en[key];
}
