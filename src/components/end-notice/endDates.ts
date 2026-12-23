// Dates for plan-end notices, always in India time, from server timestamps (never the phone clock).
// Shared: no app words here. Copy this folder as it is into XS Salon or XS Arena.

const TZ = 'Asia/Kolkata';

/** "2 Jan, 11:59 pm" */
export function dateTimeEn(iso: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
    .replace(/\s*(am|pm)$/i, (_, p: string) => ` ${p.toLowerCase()}`);
  return `${day}, ${time}`;
}

const ML_MONTHS = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];

/** "ജനുവരി 2, രാത്രി 11:59" */
export function dateTimeMl(iso: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  const h = Number(parts.hour);
  const part = h < 12 ? 'രാവിലെ' : h < 16 ? 'ഉച്ചയ്ക്ക്' : h < 19 ? 'വൈകുന്നേരം' : 'രാത്രി';
  return `${ML_MONTHS[Number(parts.month) - 1]} ${Number(parts.day)}, ${part} ${h % 12 === 0 ? 12 : h % 12}:${parts.minute}`;
}
