export type Lang = 'he' | 'en';
const dict = {
  he: {
    title: 'תחזית שטפונות',
    subtitle: 'נחלים בישראל · 72 שעות',
    now: 'עכשיו',
    level0: 'ללא סיכון צפוי', level1: 'מעקב', level2: 'סיכון בינוני', level3: 'סיכון גבוה',
    basinArea: 'שטח אגן הניקוז (מסומן במפה)', km2: 'קמ"ר',
    version: 'גרסה', versionOk: 'הגרסה העדכנית', versionOld: 'יש גרסה חדשה {v}',
    reported: 'דווח', closuresTitle: 'כבישים שנחסמו בגלל שיטפונות', road: 'כביש', reportsTitle: 'דווח שיטפון בחדשות', reportsNote: 'נאסף אוטומטית מכותרות חדשות, כולל הודעות משטרה, ומתעדכן כל 15 דקות. ייתכנו טעויות.',
    verification: 'בדיקת אמינות העונה: מתוך {n} שיטפונות שדווחו בחדשות, {hit} נצפו מראש בסיכון בינוני ומעלה, {partial} בסיכון נמוך ו-{miss} לא נצפו.', verificationNone: 'בדיקת אמינות העונה: עדיין לא דווחו שיטפונות שאפשר לבדוק מולם.',
    soonRed: 'שיטפון בשעה שבסליידר או ב-3 השעות שאחריה',
    conf1: 'ביטחון נמוך', conf2: 'ביטחון בינוני', conf3: 'ביטחון גבוה',
    conf1d: 'תחזית עקרונית (מעבר ל-24 שעות או אי-הסכמה בין המודלים)',
    conf2d: 'תחזית לטווח קצר שהמודלים מסכימים עליה',
    conf3d: 'שיטפון צפוי ב-12 השעות הקרובות, או גשם שנמדד במכ"ם בשעתיים האחרונות',
    radar: 'מכ"ם גשם', legend: 'מקרא', outlook: 'תחזית כללית לשבוע',
    outlookNote: 'ימים 4–7 לרקע בלבד. מפת השטפונות מוגבלת ל-72 שעות.',
    topRisks: 'נחלים בסיכון ב-72 השעות הקרובות', noRisks: 'לא צפויים שטפונות ב-72 השעות הקרובות',
    flowWindow: 'זרימה צפויה במורד הנחל', from: 'מ-', to: 'עד', lag: 'זמן הגעה משוער מהאגן העליון',
    hours: 'שעות', peakQ: 'ספיקת שיא משוערת', estimate: 'הערכה גסה', prob: 'הסתברות',
    rainChart: 'גשם שעתי צפוי באגן (מ"מ)', median: 'חציון', p90: 'תרחיש רטוב (90%)',
    antecedent: 'גשם ב-72 השעות האחרונות', mm: 'מ"מ', observed: 'גשם שנמדד בתחנות סמוכות',
    length: 'אורך', km: 'ק"מ', maxIn72: 'שיא ב-72 שעות',
    zone_arid: 'אזור מדברי', zone_semiarid: 'אזור צחיח-למחצה', zone_mediterranean: 'אזור ים-תיכוני',
    follow: 'קבל התראות על הנחל', unfollow: 'הפסק התראות', share: 'שתף',
    notifyAll: 'התראה על כל סיכון בינוני ומעלה בארץ', notifications: 'התראות',
    pushUnsupported: 'הדפדפן לא תומך בהתראות. באייפון יש להוסיף את האתר למסך הבית קודם.',
    pushNotConfigured: 'התראות פוש יופעלו בקרוב.',
    pushDenied: 'ההתראות חסומות בהגדרות הדפדפן.',
    pushOn: 'ההתראות פעילות', pushEnable: 'הפעל התראות',
    updated: 'עודכן', unavailable: 'התחזית אינה זמינה כרגע (שרת התחזיות לא הגיב). מנסים שוב כל 15 דקות.', stale: 'הנתונים לא עודכנו בזמן: מוצגת התחזית הקודמת', demo: 'נתוני הדגמה בלבד',
    disclaimerTitle: 'לפני שמתחילים',
    disclaimer: 'זו אינה מערכת התרעה רשמית. התחזית מחושבת אוטומטית ממודלים מטאורולוגיים ועלולה לטעות, במיוחד מעבר ל-24 שעות. שטפון יכול להגיע מגשם שירד רחוק ממך, גם בשמיים בהירים. לפני יציאה לנחלים בדקו את התחזיות וההתרעות הרשמיות של השירות המטאורולוגי, ואל תיכנסו לנחל זורם. בחירום: 100 / 101 / 102.',
    official: 'התרעות רשמיות של השירות המטאורולוגי', understood: 'הבנתי',
    about: 'אודות ומקורות', play: 'הפעל', pause: 'עצור', close: 'סגור', search: 'חיפוש נחל',
    sources: 'מקורות (כולם חינמיים): תחזית אנסמבל Open-Meteo (מודל ICON של שירות מזג האוויר הגרמני), מכ"ם גשם RainViewer, תחזית השיטפונות הרשמית של השירות המטאורולוגי, רשת נחלים OpenStreetMap. ספיקות הן הערכה ממודל, לא מדידה.',
    method: 'שיטה: לכל נחל מחושב אגן הניקוז שלו ממודל גובה. הגשם בכל חלק של האגן הופך לנגר לפי סוג השטח שם: סלע מדברי מנקז כמעט הכל, קרקע וקרסט בהר סופגים הרבה. הנגר זורם למוצא באיחור לפי מרחק הזרימה, ובדרך חלק ממנו נבלע בערוץ. הספיקה המחושבת במוצא מושווית לספי זרימה ושיטפון לפי גודל האגן. כך גשם בירושלים יכול להציף את נחלי ים המלח גם כשבמדבר לא יורד גשם. החישוב רץ לכל אחד מעשרות תרחישי האנסמבל. הרמה המוצגת היא הגבוהה ביותר שלפחות 30% מהתרחישים מגיעים אליה (לרמת "מעקב" מספיקים 15%, בביטחון נמוך).',
    radarTime: 'מכ"ם', install: 'התקן אפליקציה',
    saved: 'שמורים', save: 'שמור', unsave: 'הוסר מהשמורים', isSaved: 'שמור', addPoint: '+ הוסף נקודה',
    savedNote: 'נשמר רק בדפדפן הזה. נחל נשמר מכרטיס הנחל, ונקודה נוספת בנגיעה במפה.',
    noSaved: 'עדיין אין שמורים.', tapMap: 'גע במפה במקום שרוצים לשמור', cancel: 'ביטול',
    pointName: 'שם הנקודה (למשל: בית, חניון לילה)', newPoint: 'נקודה חדשה', del: 'מחק',
    nearby: 'נחלים בטווח 10 ק"מ', noNearby: 'אין נחלים ממופים בטווח 10 ק"מ', noResults: 'לא נמצא נחל בשם הזה',
    myPoint: 'נקודה שמורה', nowLevel: 'עכשיו',
    streamsAtRisk: 'נחלים בסיכון', rainForecast: 'גשם צפוי (תחזית)', rainShort: 'גשם צפוי', forecastShort: 'תחזית', off: 'כבוי', refresh: 'רענון נתונים',
    updatedNow: 'עודכן עכשיו', updatedMin: 'עודכן לפני {n} דק\'', updatedHr: 'עודכן לפני {n} שע\'',
    floodSoon: 'שיטפון צפוי בקרוב', floodsSoon: 'שיטפונות צפויים בשעות הקרובות', soonTitle: 'צפוי ב-12 השעות הקרובות', inHours: 'בעוד {n} שע\'', satView: 'תצ"א', mapView: 'מפה',
    installTitle: 'התקנה כאפליקציה', installText: 'פתיחה מהירה ממסך הבית וקבלת התראות.',
    installIos: 'באייפון: לחצו על כפתור השיתוף (ריבוע עם חץ למעלה) ואז "הוסף למסך הבית".',
    newVersion: 'גרסה חדשה {v} זמינה', whatsNew: 'מה חדש בגרסה {v}', updateNow: 'עדכן עכשיו', later: 'אחר כך',
    feedback: 'שליחת משוב', fbPlaceholder: 'מה עובד, מה חסר, מה לא מדויק?', fbContact: 'איך לחזור אליך (לא חובה)',
    send: 'שלח', fbThanks: 'תודה! המשוב התקבל.', fbError: 'השליחה נכשלה. נסו שוב מאוחר יותר.', h1: 'שעה אחרונה', h2: 'שעתיים', h3: '3 שעות', h24: '24 שעות', observedRadar: 'גשם שנמדד במכ"ם', officialTitle: 'תחזית השיטפונות של השירות המטאורולוגי', officialNote: 'מקור: השירות המטאורולוגי הישראלי (ims.gov.il). הרמה במפה לא תהיה נמוכה מהתחזית הרשמית.',
  },
  en: {
    title: 'Flood Forecast',
    subtitle: 'Israel streams · 72 hours',
    now: 'Now',
    level0: 'No expected risk', level1: 'Watch', level2: 'Moderate risk', level3: 'High risk',
    basinArea: 'Drainage basin area (shaded on map)', km2: 'km²',
    version: 'Version', versionOk: 'up to date', versionOld: 'new version {v} available',
    reported: 'Reported', closuresTitle: 'Roads closed because of floods', road: 'Road', reportsTitle: 'Flood reported in the news', reportsNote: 'Collected automatically from news headlines, including police statements, every 15 minutes. May contain errors.',
    verification: 'This season so far: of {n} floods reported in the news, {hit} were forecast at moderate+ risk, {partial} at low risk and {miss} were missed.', verificationNone: 'This season so far: no reported floods to check against yet.',
    soonRed: 'Flood at the slider time or within 3 hours after it',
    conf1: 'Low confidence', conf2: 'Medium confidence', conf3: 'High confidence',
    conf1d: 'General outlook (beyond 24h or models disagree)',
    conf2d: 'Short-range forecast with model agreement',
    conf3d: 'Flood expected within 12 hours, or radar-measured rain in the last 2 hours',
    radar: 'Rain radar', legend: 'Legend', outlook: '7-day outlook',
    outlookNote: 'Days 4–7 for context only. The flood map covers 72 hours.',
    topRisks: 'Streams at risk in the next 72 hours', noRisks: 'No floods expected in the next 72 hours',
    flowWindow: 'Expected flow downstream', from: 'from', to: 'to', lag: 'Estimated travel time from upper basin',
    hours: 'hours', peakQ: 'Estimated peak discharge', estimate: 'rough estimate', prob: 'Probability',
    rainChart: 'Hourly basin rainfall (mm)', median: 'Median', p90: 'Wet scenario (90%)',
    antecedent: 'Rain in the past 72h', mm: 'mm', observed: 'Rain measured at nearby gauges',
    length: 'Length', km: 'km', maxIn72: '72h peak',
    zone_arid: 'Desert zone', zone_semiarid: 'Semi-arid zone', zone_mediterranean: 'Mediterranean zone',
    follow: 'Get alerts for this stream', unfollow: 'Stop alerts', share: 'Share',
    notifyAll: 'Alert me on any moderate+ risk nationwide', notifications: 'Alerts',
    pushUnsupported: 'This browser does not support notifications. On iPhone, add the site to the Home Screen first.',
    pushNotConfigured: 'Push alerts are coming soon.',
    pushDenied: 'Notifications are blocked in browser settings.',
    pushOn: 'Alerts are on', pushEnable: 'Enable alerts',
    updated: 'Updated', unavailable: 'Forecast temporarily unavailable (forecast server did not respond). Retrying every 15 minutes.', stale: 'Data is late: showing the previous forecast', demo: 'Demo data only',
    disclaimerTitle: 'Before you start',
    disclaimer: 'This is not an official warning system. Forecasts are computed automatically from weather models and can be wrong, especially beyond 24 hours. A flash flood can arrive from rain that fell far away, even under clear skies. Before hiking in streams, check the official Israel Meteorological Service forecasts and warnings, and never enter a flowing stream. Emergency: 100 / 101 / 102.',
    official: 'Official IMS warnings', understood: 'Got it',
    about: 'About & sources', play: 'Play', pause: 'Pause', close: 'Close', search: 'Find a stream',
    sources: 'Sources (all free): Open-Meteo ensemble forecast (DWD ICON model), RainViewer rain radar, the Israel Meteorological Service official flood forecast, OpenStreetMap stream network. Discharge values are model estimates, not measurements.',
    method: 'Method: each stream\'s drainage basin is derived from an elevation model. Rain on every part of the basin becomes runoff according to the ground there (desert rock sheds almost all of it, mountain soil and karst soak up much of it), travels to the outlet with its flow delay and some loss into the channel bed, and the resulting discharge is compared with flow and flood thresholds for the basin size. So rain in Jerusalem can flood the Dead Sea streams even when the desert stays dry. This runs for each of dozens of ensemble scenarios. The level shown is the highest one reached by at least 30% of scenarios (15% for the lowest level, with low confidence).',
    radarTime: 'Radar', install: 'Install app',
    saved: 'Saved', save: 'Save', unsave: 'Removed from saved', isSaved: 'Saved', addPoint: '+ Add a point',
    savedNote: 'Stored in this browser only. Save a stream from its card; add a point by tapping the map.',
    noSaved: 'Nothing saved yet.', tapMap: 'Tap the map where you want to save a point', cancel: 'Cancel',
    pointName: 'Point name (e.g. Home, Campsite)', newPoint: 'New point', del: 'Delete',
    nearby: 'Streams within 10 km', noNearby: 'No mapped streams within 10 km', noResults: 'No stream by that name',
    myPoint: 'Saved point', nowLevel: 'now',
    streamsAtRisk: 'streams at risk', rainForecast: 'Forecast rain', rainShort: 'Rain', forecastShort: 'forecast', off: 'off', refresh: 'Refresh data',
    updatedNow: 'Updated now', updatedMin: 'Updated {n} min ago', updatedHr: 'Updated {n} h ago',
    floodSoon: 'Flood expected soon', floodsSoon: 'floods expected in the next hours', soonTitle: 'Expected in the next 12 hours', inHours: 'in {n} h', satView: 'Satellite', mapView: 'Map',
    installTitle: 'Install as an app', installText: 'Open it from your home screen and get alerts.',
    installIos: 'On iPhone: tap Share (square with an up arrow), then "Add to Home Screen".',
    newVersion: 'New version {v} available', whatsNew: "What's new in {v}", updateNow: 'Update now', later: 'Later',
    feedback: 'Send feedback', fbPlaceholder: 'What works, what is missing, what is wrong?', fbContact: 'How to reach you (optional)',
    send: 'Send', fbThanks: 'Thanks! Feedback received.', fbError: 'Sending failed. Please try again later.', h1: 'last 1h', h2: '2h', h3: '3h', h24: '24h', observedRadar: 'Radar-measured rain', officialTitle: 'Israel Meteorological Service flood forecast', officialNote: 'Source: Israel Meteorological Service (ims.gov.il). The map level is never below the official forecast.',
  },
} as const;

export type Key = keyof typeof dict.he;
let lang: Lang = (new URLSearchParams(location.search).get('lang') as Lang) ||
  (localStorage.getItem('lang') as Lang) || (navigator.language.startsWith('en') ? 'en' : 'he');
if (lang !== 'he' && lang !== 'en') lang = 'he';

export const getLang = () => lang;
export function setLang(l: Lang) { lang = l; localStorage.setItem('lang', l); applyDir(); }
export const t = (k: Key) => dict[lang][k];
export function applyDir() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n as Key); });
  document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle as Key); el.setAttribute('aria-label', el.title); });
  document.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh as Key); });
}
const TZ = 'Asia/Jerusalem';
export function fmtTime(d: Date, withDay = true) {
  return new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', ...(withDay ? { weekday: 'short' } : {}),
  }).format(d);
}
export function fmtDay(iso: string) {
  return new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric' }).format(new Date(iso + 'T12:00:00Z'));
}
export const streamName = (p: { he: string; en: string }) => (lang === 'en' && p.en ? p.en : p.he);
