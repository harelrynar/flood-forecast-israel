export interface OutlookDay { date: string; mm: number; pop: number; code: number; tmax: number; tmin: number }
export interface OutlookRegion { id: string; he: string; en: string; days: OutlookDay[] }
export interface StreamForecast {
  lv: string; cf: string; pr: number[]; md: number[]; p9: number[];
  ant: number; win: { start: number; end: number; lag: number } | null; lag: number; q: number; area?: number; bz?: string; of?: string; oft?: string; ofn?: string;
  obs: { source?: 'radar'; time?: string; h1?: number; h2?: number; h3?: number; h6?: number; h24?: number; stations?: string[]; ratio: number } | null;
}
export interface Forecast {
  generated: string; streamsVer?: string; start: string; hours: number; models: string; sources: string[];
  outlook: OutlookRegion[]; streams: Record<string, StreamForecast>;
  stale?: boolean; demo?: boolean; unavailable?: boolean;
  rain?: { pts: [number, number][]; v: number[][] }; ensembleTime?: string; radarTime?: string | null;
  official?: { issued: string | null; impacts: number; streams: number } | null;
}
export interface StreamProps { sid: string; he: string; en: string; km: number; zone: 'arid' | 'semiarid' | 'mediterranean' }
