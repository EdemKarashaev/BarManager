export const start = Date.parse('2026-12-18T00:00:00+03:00');
export const end = Date.parse('2027-01-18T00:00:00+03:00');
export type Classic = 'light' | 'dark';
export type Appearance = Classic | 'winter';

export function resolveTheme(now: number, classic: Classic, optedOut: boolean): Appearance {
  return now >= start && now < end && !optedOut ? 'winter' : classic;
}
