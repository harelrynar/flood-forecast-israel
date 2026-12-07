# תחזית שטפונות · Flood Forecast Israel

מפה אינטראקטיבית שמראה אילו נחלים בישראל צפויים לזרום בשיטפון ב-72 השעות הקרובות, ובאיזו רמת ביטחון.
אפליקציית ווב (PWA) חינמית, בעברית ובאנגלית, עם התראות פוש.

> **זו אינה מערכת התרעה רשמית.** לפני יציאה לנחלים בדקו את התחזיות וההתרעות של [השירות המטאורולוגי](https://ims.gov.il/he/warnings).

## מה רואים באפליקציה
- **מפת נחלים** צבועה לפי רמת סיכון: ללא, מעקב, בינוני, גבוה. כל שעה ב-72 השעות הקרובות מוצגת דרך סליידר זמן.
- **רמת ביטחון**: גבוהה כשגשם נמדד במכ"ם בשעתיים האחרונות, בינונית לתחזית של עד 24 שעות שהמודלים מסכימים עליה, ונמוכה (קו מקווקו) לתחזית עקרונית.
- **כרטיס נחל** שנפתח בנגיעה: חלון הזמן הצפוי לזרימה, גרף גשם שעתי באגן, הסתברות, ספיקת שיא משוערת, זמן הגעה ורטיבות הקרקע.
- **מכ"ם גשם** בזמן אמת, ותחזית כללית לשבוע לפי אזורים (לרקע בלבד).
- **התראות פוש** על נחלים נבחרים, או על כל סיכון בינוני ומעלה בארץ.

## מקורות נתונים (כולם חינמיים)
| נתון | מקור | הערות |
|---|---|---|
| תחזית גשם שעתית, אנסמבל | [Open-Meteo](https://open-meteo.com/) – DWD ICON (40 תרחישים) | שימוש לא מסחרי, ייחוס CC-BY 4.0 |
| תחזית כללית ל-7 ימים | Open-Meteo Forecast API | |
| גשם בזמן אמת | [RainViewer](https://www.rainviewer.com/) – אריחי מכ"ם, מפוענחים ל-dBZ ולעוצמת גשם (Marshall-Palmer) | שימוש קהילתי בהיקף קטן, נדרש ייחוס |
| רשת נחלים | [OpenStreetMap](https://www.openstreetmap.org/copyright) דרך Overpass | ODbL |
| מפת בסיס | [OpenFreeMap](https://openfreemap.org/) liberty, תוויות בעברית, תבליט מ-[AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | חינמי, ייחוס ל-OpenStreetMap |

## איך זה עובד
GitHub Action רץ כל 15 דקות ומבצע את השלבים הבאים:
1. שולף את תחזית האנסמבל לכל תא ברשת של 0.1° שנחל עובר בו. התחזית נשמרת במטמון ונשלפת מחדש כל 3 שעות.
2. מפענח את מסגרות המכ"ם של השעתיים האחרונות לכמות גשם לכל תא.
3. מחשב לכל נחל ולכל תרחיש את הגשם באגן. התוצאה היא שקלול של ממוצע ומקסימום על פני התאים, ומושווית לספים של 1, 3, 6, 12 ו-24 שעות לפי אזור אקלים (מדברי, צחיח-למחצה או ים-תיכוני) ולפי רטיבות הקרקע. ספי השעות הארוכות חלים רק על האזורים הלחים יותר.
4. רמת הסיכון היא הגבוהה ביותר שלפחות 30% מהתרחישים מגיעים אליה. גשם שנמדד במכ"ם מעלה את רמת הסיכון ל-3 השעות הקרובות ומסמן אותה בביטחון גבוה.
5. בונה את האתר, מפרסם אותו ל-GitHub Pages ושולח התראות פוש.

הספים, הספיקה (שיטה רציונלית עם חוק Hack) וזמן ההגעה (בערך 15 קמ"ש) הם הערכות ראשוניות שכדאי לכייל מול אירועי עבר. הם מוגדרים ב-`pipeline/lib/risk.mjs`.

## פיתוח
```bash
npm install
npm run demo     # נתוני הדגמה מקומיים
npm run dev
npm test
```

## הפעלת התראות פוש (חד-פעמי)
1. יוצרים זוג מפתחות VAPID: `npx web-push generate-vapid-keys`.
2. פורסים את `worker/` ל-Cloudflare Workers (תוכנית חינמית):
   - `npx wrangler kv namespace create SUBS` ומעתיקים את ה-id שמתקבל לקובץ `wrangler.toml`.
   - `npx wrangler secret put ADMIN_TOKEN` עם סיסמה אקראית ארוכה.
   - `npx wrangler deploy`.
3. מוסיפים ב-GitHub, תחת Settings ← Secrets and variables ← Actions:
   - משתנים (Variables): `PUSH_API` (כתובת ה-Worker) ו-`VAPID_PUBLIC_KEY`.
   - סודות (Secrets): `VAPID_PRIVATE_KEY` ו-`PUSH_ADMIN_TOKEN` (אותו ערך כמו `ADMIN_TOKEN`).

## שעון העדכון (חד-פעמי, חשוב)
הטריגר המתוזמן של GitHub Actions אינו אמין: בפועל הוא הריץ את העדכון רק כל 4-12 שעות במקום כל 15 דקות, ולכן הופיעה לעיתים קרובות ההודעה "הנתונים לא עודכנו בזמן". השעון האמיתי הוא Cron ב-Worker של Cloudflare (`worker/wrangler.toml`), ששולח כל 15 דקות `repository_dispatch` ל-GitHub.
1. יוצרים ב-GitHub טוקן Fine-grained (Settings ← Developer settings ← Fine-grained tokens) רק למאגר הזה, עם הרשאת Contents: Read and write.
2. `npx wrangler secret put GH_TOKEN` ומדביקים את הטוקן.
3. `npx wrangler deploy` (מתוך `worker/`; צריך את ה-KV מסעיף התראות הפוש).

אפשרות חלופית בלי Cloudflare: שירות כמו cron-job.org ששולח כל 15 דקות `POST https://api.github.com/repos/harelrynar/flood-forecast-israel/dispatches` עם הכותרת `Authorization: Bearer <GH_TOKEN>` והגוף `{"event_type":"tick"}`.

## פרסום גרסה חדשה
מוסיפים רשומה בראש `public/changelog.json` עם מספר גרסה חדש ושורות "מה חדש" בעברית ובאנגלית. מי שהאפליקציה פתוחה אצלו יקבל הודעה "גרסה חדשה זמינה" עם כפתור עדכון, ואחרי העדכון יוצג לו "מה חדש".

## משובים
המשתמשים שולחים משוב מתפריט ⓘ ← "שליחת משוב". אחרי שה-Worker פרוס (ראו התראות פוש), המשובים נשמרים בו ונקראים בכתובת `https://<worker>/inbox?token=<ADMIN_TOKEN>`. עד אז הטופס פותח טיוטת Issue ב-GitHub.

## מפות רקע
מפה: OpenFreeMap (סגנון liberty, נתוני OpenStreetMap) עם תוויות בעברית, ותבליט מ-AWS Terrain Tiles (Mapzen). תצלום אוויר: [EOxCloudless 2024](https://cloudless.eox.at) by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024), חינמי לשימוש לא מסחרי (CC BY-NC-SA 4.0).

## בדיקה יומית מול דיווחי שיטפונות (נובמבר עד מאי)

הזרימה `.github/workflows/reports.yml` רצה כל ערב ב-21:00 בחודשים נובמבר עד מאי (אפשר גם להפעיל ידנית):

1. שומרת עותק של התחזית של אותו ערב ב-`history/snapshots/`.
2. מחפשת ב-Google News בעברית כותרות על שיטפונות מהיומיים האחרונים, ומזהה בהן שמות נחלים. כתבות טיולים ("מסלולים", "טיול") מסוננות.
3. משווה כל שיטפון שדווח לתחזית שפורסמה לפניו: נצפה (בינוני ומעלה), נצפה חלקית (נמוך), או לא נצפה. סופרת גם אזעקות שווא (תחזית בינונית ומעלה בלי דיווח; הכיסוי בחדשות חלקי, אז זה מספר גבוה מהאמת).
4. כותבת את הסיכום ל-`history/verification.json`, כולל הצעות לשינוי ספי הגשם לפי אזור אקלים. הספים לא משתנים אוטומטית: מעדכנים אותם ב-`pipeline/lib/risk.mjs` אחרי בדיקה.

האפליקציה מציגה דיווחים מ-48 השעות האחרונות ואת סיכום העונה במסך המידע.

## סטטיסטיקת שימוש (Umami)

האפליקציה שולחת ל-Umami Cloud, לאתר ששותף עם אפליקציות אחרות ב-harelrynar.github.io (מסננים לפי הנתיב `/flood-forecast-israel/` או לפי התגית `flood`). אפשר להחליף את האתר בשני משתני מאגר ב-GitHub (Settings → Secrets and variables → Actions → Variables):
- `UMAMI_SRC`: כתובת הסקריפט, ב-Umami Cloud: `https://cloud.umami.is/script.js`
- `UMAMI_ID`: מזהה האתר (Website ID) מהגדרות האתר ב-Umami

אירועים שנשלחים: `stream-open` (שם הנחל), `risk-list`, `save-stream`, `basemap`, `refresh`, `install-prompt`, `update-click`.
