/**
 * "Describe the trip": turns a sentence like
 *   "Scottsdale with the guys, golf 1–2 days, nice dinners, a wedding Saturday"
 * into planner settings (most days, dinners, workouts, beach, international),
 * activities scheduled onto days (golf on 2 days, the wedding on Saturday) and
 * extra things to pack.
 *
 * Works offline with keyword rules. With the user's free Gemini key it asks the
 * AI instead, which also catches things the rules don't know (ski trip, concert,
 * camping…), and falls back to the rules if the AI isn't available.
 */
import { askJson } from './ai';
import { ACTIVITY_BY_KEY, BASE_ACTIVITIES } from './trip';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUM = { one: 1, a: 1, an: 1, once: 1, single: 1, two: 2, twice: 2, couple: 2, three: 3, thrice: 3, few: 3, four: 4, five: 5, six: 6 };

// Scheduled activities the rules recognize.
const RULES = [
  { key: 'golf', re: /\bgolf\w*|tee times?|\bround(s)? of\b|\bthe links\b/ },
  { key: 'hike', re: /\bhik\w*|\btrail(s)?\b|\btrek\w*/ },
  { key: 'beach', re: /\bbeach\w*|\bpool\b|\bswim\w*|\blake day\b|\bsnorkel\w*/ },
  { key: 'wedding', re: /\bwedding\w*|\breception\b|\brehearsal dinner\b/ },
];

// Things to pack that aren't clothes the closet can supply.
const EXTRAS = [
  { re: /\bski\w*|\bsnowboard\w*/, items: [['Ski jacket, ski pants & base layers', 'ski days'], ['Goggles, ski gloves & neck gaiter', 'ski days']] },
  { re: /\bcamp\w*/, items: [['Headlamp & bug spray', 'camping']] },
  { re: /\bconcert\b|\bfestival\b|\bshow\b/, items: [['Earplugs & portable charger', 'concert / festival']] },
  { re: /\bbaby\b|\bkids?\b|\btoddler\b/, items: [['Kids’ snacks & entertainment', 'traveling with kids']] },
  { re: /\btennis\b|\bpickleball\b/, items: [['Racquet & court shoes', 'tennis / pickleball']] },
  { re: /\bfish\w*/, items: [['Fishing license & hat', 'fishing']] },
  { re: /\bboat\w*|\bsail\w*/, items: [['Motion-sickness tablets & a light windbreaker', 'on the water']] },
  { re: /\bpresentation\b|\bpitch\b|\bconference\b/, items: [['Laptop, clicker & business cards', 'work']] },
  { re: /\binterview\w*/, items: [['Printed résumés & a portfolio', 'interview']] },
];

// How many days near the word: "golf 1-2 days" → 2, "golf twice" → 2, "golf every day" → all.
// The clause around a match: "golf 1-2 days, pool time" → "golf 1-2 days".
function clauseAt(text, index, word) {
  const stop = /[,;.!?\n]|\band\b|\bplus\b|—|–(?!\s*\d)/g;
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(stop)) {
    if (m.index + m[0].length <= index) start = m.index + m[0].length;
    else if (m.index >= index + word.length) {
      end = m.index;
      break;
    }
  }
  return text.slice(start, end);
}

function countNear(text, index, word, total) {
  const near = clauseAt(text, index, word);
  if (/\bevery ?day\b|\bdaily\b|\beach day\b/.test(near)) return total;
  const range = near.match(/(\d+)\s*(?:-|–|to|or)\s*(\d+)/);
  if (range) return Math.max(+range[1], +range[2]);
  const n = near.match(/\b(\d+)\s*(?:x\b|times?\b|days?\b|rounds?\b|hikes?\b)/) || near.match(/\b(?:x|times?)\s*(\d+)\b/);
  if (n) return +n[1];
  for (const [w, v] of Object.entries(NUM)) {
    if (new RegExp(`\\b${w}\\b(?:\\s+of)?\\s+(?:days?|rounds?|times?|hikes?)`).test(near) || (['once', 'twice', 'thrice'].includes(w) && new RegExp(`\\b${w}\\b`).test(near))) return v;
  }
  return null;
}

const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

function datesNear(text, index, word, dates) {
  const near = clauseAt(text, index, word);
  const out = [];
  WEEKDAYS.forEach((d, i) => {
    if (new RegExp(`\\b${d}s?\\b|\\b${d.slice(0, 3)}\\b`).test(near)) out.push(...dates.filter((x) => weekdayOf(x) === i));
  });
  if (/\b(?:first|arrival) day\b/.test(near)) out.push(dates[0]);
  if (/\blast day\b/.test(near)) out.push(dates[dates.length - 1]);
  return [...new Set(out)];
}

/** Offline keyword reading. dates: the trip's dates, in order. */
export function readBriefRules(raw, dates) {
  const text = ` ${String(raw || '').toLowerCase()} `;
  const out = { activities: [], settings: {}, extras: [] };
  for (const r of RULES) {
    const m = text.match(r.re);
    if (!m) continue;
    const on = datesNear(text, m.index, m[0], dates);
    const count = on.length ? null : countNear(text, m.index, m[0], dates.length) ?? 1;
    out.activities.push({ key: r.key, count, dates: on });
  }
  const s = out.settings;
  if (/\bdinners?\b|\brestaurant\w*|\bnice meals?\b|\bnights? out\b|\bbars?\b/.test(text)) s.dinners = true;
  if (/\bno (?:nice )?dinners?\b/.test(text)) s.dinners = false;
  if (/\bgym\b|\bworkouts?\b|\bwork out\b|\brun(s|ning)?\b|\blift\w*/.test(text)) s.workouts = true;
  if (out.activities.some((a) => a.key === 'beach')) s.beach = true;
  if (/\babroad\b|\binternational\b|\bpassport\b|\boverseas\b|\beurope\b|\basia\b|\bmexico\b|\bcanada\b|\bcaribbean\b/.test(text)) s.international = true;
  if (/\b(?:suit|black tie|formal meetings?|board meeting)\b/.test(text)) s.base = 'business';
  else if (/\bwork trip\b|\bbusiness trip\b|\bclient\w*|\bmeetings?\b|\boffice\b|\bconference\b/.test(text)) s.base = 'office';
  else if (/\bsmart\b|\bdressy\b|\bupscale\b/.test(text)) s.base = 'smart_casual';
  else if (/\bvacation\b|\bguys trip\b|\bgirls trip\b|\bcasual\b|\brelax\w*/.test(text)) s.base = 'casual';
  for (const e of EXTRAS) if (e.re.test(text)) for (const [label, why] of e.items) out.extras.push({ label, why });
  return out;
}

/** Same result shape as readBriefRules, from Gemini. Throws if the AI can't be used. */
export async function readBriefAI({ apiKey, text, dates }) {
  const days = dates.map((d) => `${d} (${WEEKDAYS[weekdayOf(d)]})`).join(', ');
  const prompt = `A traveler describes a trip for a packing and outfit app. Trip dates: ${days}.
Description: """${String(text).slice(0, 1200)}"""

Return JSON only:
{
  "base": one of ${JSON.stringify(BASE_ACTIVITIES)} or null — what most days call for,
  "dinners": true/false/null — dinners out most nights,
  "workouts": true/false/null — gym or runs,
  "beach": true/false/null,
  "international": true/false/null,
  "activities": [ { "key": one of ["golf","hike","beach","wedding"], "dates": [trip dates it happens on, if said or implied], "count": number of days if not tied to dates } ],
  "extras": [ { "item": something to pack that is not everyday clothing, "why": 2-5 words } ]
}
For a range like "1-2 days" use the higher number. Leave things out rather than guess. At most 8 extras; skip basics (toiletries, chargers, underwear, socks, ID).`;
  const raw = await askJson({ apiKey, prompt });
  const out = { activities: [], settings: {}, extras: [] };
  if (BASE_ACTIVITIES.includes(raw.base)) out.settings.base = raw.base;
  for (const k of ['dinners', 'workouts', 'beach', 'international']) if (typeof raw[k] === 'boolean') out.settings[k] = raw[k];
  for (const a of Array.isArray(raw.activities) ? raw.activities : []) {
    if (!a || !['golf', 'hike', 'beach', 'wedding'].includes(a.key) || out.activities.some((x) => x.key === a.key)) continue;
    const on = (Array.isArray(a.dates) ? a.dates : []).filter((d) => dates.includes(d));
    const count = on.length ? null : Math.max(1, Math.min(dates.length, Math.round(Number(a.count)) || 1));
    out.activities.push({ key: a.key, count, dates: on });
  }
  for (const e of Array.isArray(raw.extras) ? raw.extras.slice(0, 8) : []) {
    if (e && typeof e.item === 'string' && e.item.trim()) out.extras.push({ label: e.item.trim().slice(0, 60), why: typeof e.why === 'string' ? e.why.slice(0, 40) : '' });
  }
  return out;
}

/** AI when a key is set, the rules otherwise (or if the AI fails). */
export async function readBrief({ apiKey, text, dates }) {
  if (apiKey) {
    try {
      return { ...(await readBriefAI({ apiKey, text, dates })), source: 'ai' };
    } catch {}
  }
  return { ...readBriefRules(text, dates), source: 'rules' };
}

/**
 * Puts each activity onto days. Activities tied to dates go there; counted ones
 * spread over the middle of the trip, skipping travel days when possible.
 * `base` is the agenda a day gets without the activity. Returns { date: [keys] }.
 */
export function scheduleBrief(activities, dates, baseFor) {
  const plan = Object.fromEntries(dates.map((d, i) => [d, [...baseFor(d, i)]]));
  const busy = new Set();
  const place = (date, key) => {
    let a = plan[date].filter((k) => k !== key);
    // A golf, hiking or beach day replaces the day look; a wedding replaces dinner.
    if (ACTIVITY_BY_KEY[key].time === 'day') a = a.filter((k) => !BASE_ACTIVITIES.includes(k));
    else a = a.filter((k) => k !== 'date' && k !== 'lounge');
    plan[date] = [...a, key];
    busy.add(`${date}|${ACTIVITY_BY_KEY[key].time}`);
  };
  const ordered = [...activities].sort((a, b) => (b.dates?.length ? 1 : 0) - (a.dates?.length ? 1 : 0));
  for (const act of ordered) {
    if (!ACTIVITY_BY_KEY[act.key]) continue;
    if (act.dates?.length) {
      act.dates.filter((d) => plan[d]).forEach((d) => place(d, act.key));
      continue;
    }
    const n = Math.min(act.count || 1, dates.length);
    const time = ACTIVITY_BY_KEY[act.key].time;
    const free = (list) => list.filter((d) => !busy.has(`${d}|${time}`));
    const inner = dates.length > 2 ? dates.slice(1, -1) : dates;
    // Free middle days first, then any free day, then double up as a last resort.
    const from = [free(inner), free(dates), inner, dates].find((l) => l.length >= n);
    // Evenly spaced picks, e.g. 2 of 5 days → 2nd and 4th.
    for (let i = 0; i < n; i++) place(from[Math.min(from.length - 1, Math.floor(((i + 0.5) * from.length) / n))], act.key);
  }
  return plan;
}

/** One line per thing understood, for showing back to the user. */
export function describeBrief(brief) {
  const lines = [];
  const s = brief.settings || {};
  if (s.base) lines.push(`Most days: ${ACTIVITY_BY_KEY[s.base].label.toLowerCase()}`);
  for (const a of brief.activities || []) {
    const label = ACTIVITY_BY_KEY[a.key].label;
    if (a.dates?.length) {
      const days = a.dates.map((d) => WEEKDAYS[weekdayOf(d)].replace(/^./, (c) => c.toUpperCase()).slice(0, 3));
      lines.push(`${label} on ${days.join(', ')}`);
    } else lines.push(`${label} on ${a.count} day${a.count === 1 ? '' : 's'}`);
  }
  if (s.dinners) lines.push('Dinners out');
  if (s.workouts) lines.push('Workouts');
  if (s.international) lines.push('International');
  for (const e of brief.extras || []) lines.push(`Pack: ${e.label}`);
  return lines;
}
