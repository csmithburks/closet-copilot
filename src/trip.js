/**
 * Trip planner: picks an outfit for everything on the agenda, day by day,
 * from the forecast — while packing as little as possible.
 *
 * Each outfit comes from the same style engine as the Style tab. The planner
 * then trades a little outfit score for a lighter bag: a look that reuses
 * shoes, a jacket or trousers already going in the bag beats a slightly
 * better look that needs something new. Pieces can only be re-worn a sensible
 * number of times (a T-shirt once, jeans several times).
 */
import { OCCASION_BY_KEY, TYPES } from './catalog';
import { dateRange } from './dates';
import { accessorize, clashes, fitsUnder, generateOutfits, needsUnder, itemAllowed, outfitSignature, scoreOutfit, typeOf, warmthOf } from './stylist';

// What can go on a day's agenda. `time` picks which part of the day's
// temperature range the outfit is dressed for.
export const ACTIVITIES = [
  { key: 'casual', label: 'Casual', time: 'day' },
  { key: 'smart_casual', label: 'Smart casual', time: 'day' },
  { key: 'office', label: 'Business casual', time: 'day' },
  { key: 'business', label: 'Business formal', time: 'day' },
  { key: 'date', label: 'Dinner out', time: 'evening' },
  { key: 'workout', label: 'Workout', time: 'indoor' },
  { key: 'lounge', label: 'Lounge', time: 'evening' },
  { key: 'golf', label: 'Golf', time: 'day' },
  { key: 'hike', label: 'Hiking', time: 'day' },
  { key: 'beach', label: 'Beach / pool', time: 'day' },
  { key: 'wedding', label: 'Wedding', time: 'evening' },
];
export const ACTIVITY_BY_KEY = Object.fromEntries(ACTIVITIES.map((a) => [a.key, a]));
export const BASE_ACTIVITIES = ['casual', 'smart_casual', 'office', 'business'];

// Bag sizes in liters. The planner keeps clothes and essentials under the
// bag's size, minus what's worn on travel days.
export const BAGS = [
  { key: 'backpack', liters: 30, label: 'Backpack · 30 L', sub: 'Personal item only — the tightest capsule' },
  { key: 'carryon', liters: 40, label: 'Carry-on · 40 L', sub: 'Overhead-bin roller or travel pack' },
  { key: 'duffel55', liters: 55, label: 'Duffel · 55 L', sub: 'Your duffel — room for an extra pair of shoes' },
  { key: 'checked', liters: 80, label: 'Checked bag · 80 L', sub: 'Most variety' },
];
export const BAG_BY_KEY = Object.fromEntries(BAGS.map((b) => [b.key, b]));
export const DEFAULT_BAG = 'duffel55';
export const bagLiters = (bag) => BAG_BY_KEY[bag]?.liters ?? 55;

// Kinds of clothes left out of trips by default (each trip can add its own).
export const DEFAULT_SKIP = [];
export const DEFAULT_LAUNDRY = 10; // days between washes; 0 = no laundry

// ---------- the trip's days ----------

export const tripDates = (trip) => {
  const all = trip.stops.flatMap((s) => dateRange(s.start, s.end));
  return [...new Set(all)].sort();
};

// The agenda for a day: what the user set, otherwise the trip's defaults.
export function agendaFor(trip, date, index, total) {
  const set = trip.plan?.[date] || trip.briefPlan?.[date];
  if (set) return set;
  const out = [trip.base || 'casual'];
  if (trip.dinners && index < total - 1) out.push('date');
  if (trip.workouts && index % 2 === 1) out.push('workout');
  return out;
}

/**
 * One entry per day: { date, stop, place, weather, agenda }.
 * Where two stops share a date (a travel day), the later stop wins — that is
 * where the day ends.
 */
export function tripDays(trip) {
  const dates = tripDates(trip);
  return dates.map((date, i) => {
    const stop = [...trip.stops].reverse().find((s) => s.start <= date && date <= s.end);
    const weather = (trip.weather?.[stop.id]?.days || []).find((d) => d.date === date) || null;
    return { date, stop, place: stop.place, weather, agenda: agendaFor(trip, date, i, dates.length) };
  });
}

// Temperature an outfit should be dressed for, by time of day.
export function tempFor(weather, time) {
  if (time === 'indoor') return 68; // gym
  if (!weather) return null;
  const { high, low } = weather;
  const span = high - low;
  if (time === 'evening') return Math.round(low + span * 0.35);
  if (time === 'morning') return Math.round(low + span * 0.2);
  return Math.round(high - span * 0.25);
}

// ---------- packing rules ----------

// How much room a piece takes; adding it to the bag costs this many score points.
function bulk(item) {
  const t = typeOf(item);
  if (t.cat === 'accessory') return 1;
  if (t.cat === 'shoes') return 16;
  if (t.cat === 'outerwear') return warmthOf(item) >= 3 ? 16 : 12;
  if (t.cat === 'bottom') return 7;
  if (t.cat === 'onepiece') return 6;
  return warmthOf(item) >= 2 ? 6 : 4;
}

// Roughly how many liters a piece takes, folded or rolled.
const LITERS = {
  tshirt: 0.8, tank: 0.5, athletic_top: 0.6, jersey: 0.8, polo: 1, dress_shirt: 1.2, blouse: 1, henley: 1, oxford: 1.2, linen_shirt: 1.2, knit_polo: 1, flannel: 1.6,
  sweater: 2.5, turtleneck: 2.2, cardigan: 2.2, quarter_zip: 2, sweater_vest: 1.2, sweatshirt: 2.5, hoodie: 3,
  jeans: 2.2, chinos: 1.6, trousers: 1.5, linen_trousers: 1.3, cargo: 2, joggers: 1.8, shorts: 0.8, athletic_shorts: 0.4, leggings: 0.5, skirt: 0.8, dress: 1.2, jumpsuit: 1.5,
  blazer: 4, suit_jacket: 4, overcoat: 7, pea_coat: 7, parka: 9, puffer: 6, rain_jacket: 1.5, vest: 2.5, fleece: 3, denim_jacket: 3, leather_jacket: 4, bomber: 3.5, overshirt: 2, chore_coat: 3, barn_jacket: 4, trench: 4,
  sneakers: 4.5, leather_sneakers: 4.5, running: 4, golf_shoes: 4.5, boots: 6, work_boots: 6, chelsea_boots: 5, loafers: 3.5, dress_shoes: 4, boat_shoes: 3.5, sandals: 1.5, heels: 2.5, flats: 1.5,
  belt: 0.3, hat: 0.8, beanie: 0.4, brim_hat: 2, scarf: 1, gloves: 0.4, sunglasses: 0.3, watch: 0.1, bag: 3,
};
export function litersOf(item) {
  if (LITERS[item.type] != null) return LITERS[item.type];
  const c = typeOf(item).cat;
  return { shoes: 4.5, outerwear: 4, bottom: 1.8, onepiece: 1.2, accessory: 0.5 }[c] ?? 1.2;
}

// Essentials that go in every bag: underwear and socks to the next wash, sleepwear, toiletries, chargers.
export function essentialsLiters(days, laundry = DEFAULT_LAUNDRY) {
  const sets = Math.min(days, laundry || days) + 1;
  return sets * 0.3 + 1 + 2.5 + 0.8;
}

// How many pairs of shoes a bag size allows, counting the pair worn.
// Shoes made for an activity (golf shoes, hiking boots) come on top.
export const shoeLimit = (liters) => (liters <= 30 ? 2 : liters <= 60 ? 3 : 4);
// Shoes that count as activity gear, from the occasions that call for them.
const GEAR_TYPES = new Set(Object.values(OCCASION_BY_KEY).flatMap((o) => Object.keys(o.prefer || {}).filter((t) => TYPES[t]?.cat === 'shoes')));

const WEARS = {
  tshirt: 1, tank: 1, athletic_top: 1, jersey: 1, polo: 1, dress_shirt: 1, blouse: 1,
  henley: 2, oxford: 2, linen_shirt: 2, knit_polo: 2, flannel: 2,
  sweater: 3, turtleneck: 3, cardigan: 4, quarter_zip: 3, sweater_vest: 3, sweatshirt: 3, hoodie: 3,
  jeans: 4, chinos: 3, trousers: 3, linen_trousers: 2, cargo: 3, joggers: 3, shorts: 3, skirt: 2,
  athletic_shorts: 1, leggings: 1, dress: 1, jumpsuit: 1,
};

// House rules for tops, bottoms and dresses: worn on at most two days between
// washes, and never two days in a row. Shoes and outer layers are exempt.
export const MAX_DAYS = 2;
export const isCore = (item) => ['top', 'bottom', 'onepiece'].includes(typeOf(item).cat);

// On how many days between washes a piece can be worn.
export function maxWears(item, bag) {
  const t = typeOf(item);
  if (t.cat === 'shoes' || t.cat === 'outerwear' || t.cat === 'accessory') return Infinity;
  const base = WEARS[item.type] ?? 2;
  // Packing light: gym kit gets a second outing.
  return Math.min(MAX_DAYS, bagLiters(bag) <= 40 && t.athletic ? base + 1 : base);
}

// ---------- planner ----------

const ctxKey = (occasion, tempF, rain) => `v2|${occasion}|${tempF == null ? 'x' : Math.round(tempF / 4)}|${rain ? 1 : 0}`;

// The settled outfits of a plan, in the shape planTrip takes back as `keep`.
export function picksOf(plan) {
  const out = {};
  for (const d of plan.days) for (const l of d.looks) if (l.outfit) out[l.slot] = { ids: l.outfit.items.map((i) => i.id).sort(), ctx: l.ctx };
  return out;
}

/**
 * days: from tripDays(). Returns:
 *   days:  [{ ...day, looks: [{ slot, activity, tempF, outfit | null, options }] }]
 *   pack:  [{ item, wears }] — every closet piece that goes in the bag
 *   gaps:  things the closet can't cover
 *
 * keep: { [slot]: { ids, ctx } } — outfits already settled for this trip.
 * They stay put (so a packing list in progress doesn't reshuffle) unless the
 * weather for that day has changed or a piece has left the closet.
 */
// cache: pass the same Map to plan the same closet several times (e.g. for each
// bag size) without rebuilding outfit candidates; it's tied to items, prefs,
// feedback and skip, so make a new one when those change.
// bring: ids of pieces that must come; leave: ids that stay home.
export function planTrip({ items, days, prefs, feedback, bag = DEFAULT_BAG, avoid = {}, keep = {}, skip = DEFAULT_SKIP, laundry = DEFAULT_LAUNDRY, cache = new Map(), bring = [], leave = [] }) {
  const liters = bagLiters(bag);
  const bringSet = new Set(bring.filter((id) => !leave.includes(id)));
  const lambda0 = liters <= 30 ? 1.4 : liters <= 40 ? 1 : liters <= 60 ? 0.75 : 0.45;
  const skipSet = new Set(skip || []);
  const leaveSet = new Set(leave);
  // Identical pieces (quantity > 1) plan as separate copies, so each one has its
  // own re-wear count; the packing list merges them back ("White tee × 3").
  const pool = items
    .filter((i) => !leaveSet.has(i.id) && (!skipSet.has(i.type) || bringSet.has(i.id)) && !TYPES[i.type]?.socks)
    .flatMap((i) => {
      const q = Math.min(10, Math.max(1, Math.round(i.quantity || 1)));
      return q === 1 || !isCore(i) ? [i] : Array.from({ length: q }, (_, k) => (k ? { ...i, id: `${i.id}~${k + 1}`, baseId: i.id } : i));
    });
  for (const i of pool) if (i.baseId && bringSet.has(i.baseId)) bringSet.add(i.id);
  const args = { days, prefs, feedback, bag, avoid, keep, laundry, cache, bring: bringSet };

  // 1. A first plan from the whole closet shows which shoes and jackets earn their place.
  const first = planOnce({ ...args, items: pool, lambda: lambda0, tag: `all|${[...leaveSet].sort()}|${[...bringSet].sort()}` });
  // 2. Build a capsule: keep the most-worn shoes and outer layers up to the bag's
  //    limit, then plan again from just those, so every outfit mixes and matches
  //    the same few pairs instead of bringing a pair per look.
  const used = (cat, pred = () => true) =>
    first.pack.filter((p) => typeOf(p.item).cat === cat && pred(p.item)).sort((a, b) => b.wears - a.wears).map((p) => p.item.id);
  const keepIds = new Set([
    ...used('shoes', (i) => !GEAR_TYPES.has(i.type)).slice(0, shoeLimit(liters)),
    ...used('shoes', (i) => GEAR_TYPES.has(i.type)),
    ...used('outerwear').slice(0, liters <= 40 ? 2 : 3),
    ...pool.filter((i) => bringSet.has(i.id)).map((i) => i.id),
  ]);
  const capsule = pool.filter((i) => !['shoes', 'outerwear'].includes(typeOf(i).cat) || keepIds.has(i.id));
  const tag = `${[...keepIds].sort().join(',')}|${[...leaveSet].sort()}`;

  // 3. Start with the space a bag this size suggests; tighten until it fits.
  let plan = null;
  for (const lambda of [lambda0, lambda0 * 1.6, lambda0 * 2.6]) {
    plan = planOnce({ ...args, items: capsule, lambda, tag });
    if (plan.liters <= liters) break;
  }
  // Must-bring pieces no outfit used still go in the bag.
  for (const i of pool) {
    if (bringSet.has(i.id) && !plan.pack.some((p) => p.item.id === i.id)) {
      plan.pack.push({ item: i, wears: 0 });
      plan.liters += litersOf(i);
    }
  }
  // Merge copies of identical pieces back into one row each.
  const merged = new Map();
  for (const p of plan.pack) {
    const id = p.item.baseId || p.item.id;
    const base = items.find((i) => i.id === id) || p.item;
    const row = merged.get(id) || { item: base, wears: 0, count: 0 };
    row.wears += p.wears;
    row.count += 1;
    merged.set(id, row);
  }
  plan.pack = [...merged.values()];
  if (plan.liters > liters) {
    plan.gaps.push(`About ${Math.round(plan.liters)} L to pack — more than the ${liters} L bag. Re-wear more, wear bulky pieces on the plane, or pick a bigger bag.`);
  }
  return plan;
}

function planOnce({ items, days, prefs, feedback, bag, avoid, keep, laundry, lambda, cache, tag, bring = new Set() }) {
  const liters = bagLiters(bag);
  // Trips are in the future: what was worn this week shouldn't count against a piece.
  const closet = items.map((i) => ({ ...i, lastWorn: null }));
  const cycle = (day) => (laundry ? Math.floor(day / laundry) : 0);
  const maxShoes = shoeLimit(liters);
  const maxJackets = liters <= 40 ? 2 : 3;
  const candidatesFor = (occasion, tempF, rain) => {
    const key = `${tag}|${ctxKey(occasion, tempF, rain)}`;
    if (!cache.has(key)) cache.set(key, generateOutfits(closet, ctxOf(occasion, tempF, rain), 60));
    return cache.get(key);
  };
  const ctxOf = (occasion, tempF, rain) => ({ occasion, aesthetic: prefs?.aesthetic, tempF, rain, prefs, feedback: feedback || {}, now: 0, seed: 0 });
  const closetById = Object.fromEntries(closet.map((i) => [i.id, i]));

  const slots = [];
  days.forEach((day, dayIndex) => {
    for (const key of day.agenda) {
      const activity = ACTIVITY_BY_KEY[key];
      if (!activity) continue;
      const tempF = tempFor(day.weather, activity.time);
      const rain = activity.time !== 'indoor' && !!day.weather?.rain;
      const slot = `${day.date}|${key}`;
      const banned = new Set(avoid[slot] || []);
      let options = candidatesFor(key, tempF, rain).filter((o) => !banned.has(o.signature));
      const ctx = ctxKey(key, tempF, rain);
      let pick = -1;
      let fixed = false;
      const kept = keep[slot];
      if (kept && kept.ctx === ctx && kept.ids.every((id) => closetById[id])) {
        const outfit = kept.ids.map((id) => closetById[id]);
        const signature = outfitSignature(outfit);
        if (!banned.has(signature)) {
          const { raw, ...scored } = scoreOutfit(outfit, { ...ctxOf(key, tempF, rain) });
          options = [{ items: outfit, signature, ...scored }, ...options.filter((o) => o.signature !== signature)];
          pick = 0;
          fixed = true;
        }
      }
      slots.push({ slot, dayIndex, date: day.date, activity, tempF, rain, ctx, options, pick, fixed });
    }
  });

  // The days each piece is worn on across the trip, leaving out one slot.
  const daysWithout = (skip) => {
    const days = {};
    for (const s of slots) {
      if (s === skip || s.pick < 0) continue;
      for (const it of s.options[s.pick].items) (days[it.id] ||= new Set()).add(s.dayIndex);
    }
    return days;
  };
  const HARD = 1000; // breaking a house rule is only ever a last resort
  const value = (outfit, worn, day, occasion) => {
    let v = outfit.score;
    // Gear made for the activity (golf shoes for golf) is worth its space.
    const gear = OCCASION_BY_KEY[occasion]?.prefer || {};
    const packedOf = (pred) => Object.keys(worn).filter((id) => pred(closetById[id])).length;
    for (const it of outfit.items) {
      const on = worn[it.id];
      const cat = typeOf(it).cat;
      // Activity shoes stay on the course or trail.
      if (GEAR_TYPES.has(it.type) && !gear[it.type]) v -= 25;
      if (!on && bring.has(it.id)) v += 6; // you asked to bring it: use it
      if (!on && !bring.has(it.id)) {
        // A wedding is worth the space for dressing properly.
        v -= lambda * bulk(it) * (gear[it.type] ? 0 : occasion === 'wedding' ? 0.3 : 1);
        // A few pairs of shoes and jackets that go with everything, not one per look.
        if (cat === 'shoes' && !GEAR_TYPES.has(it.type) && packedOf((x) => typeOf(x).cat === 'shoes' && !GEAR_TYPES.has(x.type)) >= maxShoes) v -= 300;
        if (cat === 'outerwear' && packedOf((x) => typeOf(x).cat === 'outerwear') >= maxJackets) v -= 150;
      }
      const sameDay = !!on?.has(day);
      // Wears count per laundry cycle: a wash resets them.
      const inCycle = on ? [...on].filter((d) => cycle(d) === cycle(day)).length : 0;
      const count = inCycle + (sameDay ? 0 : 1);
      if (isCore(it)) {
        if (count > MAX_DAYS) v -= HARD * (count - MAX_DAYS);
        if (on?.has(day - 1) || on?.has(day + 1)) v -= HARD;
        // Same top twice in one day: allowed, but a fresh one looks better.
        if (sameDay && cat !== 'bottom') v -= 8;
        // Keeping the same pants from day to dinner saves a pair's re-wear.
        if (cat === 'bottom' && !sameDay && Object.keys(worn).some((id) => worn[id].has(day) && typeOf(closetById[id]).cat === 'bottom')) v -= 14;
      }
      if (count > maxWears(it, bag)) v -= 40;
    }
    return v;
  };
  const pickBest = (s, worn) => {
    let best = 0;
    let bestV = -Infinity;
    s.options.forEach((o, i) => {
      const v = value(o, worn, s.dayIndex, s.activity.key);
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    });
    return [best, bestV];
  };
  // When every ready-made option breaks a re-wear rule, build new ones by
  // swapping the offending top or bottom for another piece that's free that day.
  const repair = (s, worn, o) => {
    const ctx = ctxOf(s.activity.key, s.tempF, s.rain);
    const seen = new Set(s.options.map((x) => x.signature));
    const added = [];
    for (const piece of o.items.filter(isCore)) {
      const on = worn[piece.id];
      if (!on) continue;
      const t = typeOf(piece);
      for (const alt of closet) {
        const at = typeOf(alt);
        if (alt.id === piece.id || at.cat !== t.cat || needsUnder(alt) !== needsUnder(piece)) continue;
        // An undershirt is swapped for another plain tee; anything else must suit the occasion.
        const over = o.items.find((i) => i !== piece && needsUnder(i));
        if (over && !needsUnder(piece) ? !fitsUnder(over, alt) : !itemAllowed(alt, ctx)) continue;
        const ad = worn[alt.id];
        if (ad && (ad.has(s.dayIndex - 1) || ad.has(s.dayIndex + 1))) continue;
        const outfit = o.items.map((i) => (i === piece ? alt : i));
        const signature = outfitSignature(outfit);
        if (seen.has(signature) || clashes(outfit)) continue;
        seen.add(signature);
        const { raw, ...scored } = scoreOutfit(outfit, ctx);
        added.push(accessorize({ items: outfit.filter((i) => typeOf(i).cat !== 'accessory'), signature, ...scored }, closet, ctx));
      }
    }
    s.options.push(...added);
    return added.length > 0;
  };
  const choose = (s) => {
    if (s.fixed || !s.options.length) return;
    const worn = daysWithout(s);
    let [best, bestV] = pickBest(s, worn);
    if (bestV < -HARD / 2 && repair(s, worn, s.options[best])) [best] = pickBest(s, worn);
    s.pick = best;
  };

  // Start with the slots that have the fewest options, then keep revisiting
  // each slot with all the others fixed until the bag stops improving.
  // A few different starting orders; keep the result that breaks the fewest
  // rules, then scores best.
  const search = (order) => {
    for (const s of slots) if (!s.fixed) s.pick = -1;
    order.forEach(choose);
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (const s of order) {
        const before = s.pick;
        choose(s);
        if (s.pick !== before) changed = true;
      }
      if (!changed) break;
    }
    let total = 0;
    for (const s of slots) if (s.pick >= 0) total += value(s.options[s.pick], daysWithout(s), s.dayIndex, s.activity.key);
    return { total, picks: slots.map((s) => s.pick) };
  };
  const orders = [
    [...slots].sort((a, b) => a.options.length - b.options.length),
    [...slots],
    [...slots].reverse(),
    [...slots].sort((a, b) => (a.activity.time === 'day' ? 0 : 1) - (b.activity.time === 'day' ? 0 : 1) || a.dayIndex - b.dayIndex),
  ];
  let best = null;
  for (const o of orders) {
    const r = search(o);
    if (!best || r.total > best.total) best = r;
    if (best.total > -HARD / 2) break; // nothing broken: good enough
  }
  slots.forEach((s, i) => (s.pick = best.picks[i]));

  const wornOn = daysWithout(null);
  const wears = Object.fromEntries(Object.entries(wornOn).map(([id, d]) => [id, d.size]));
  const byId = Object.fromEntries(closet.map((i) => [i.id, i]));
  const original = Object.fromEntries(items.map((i) => [i.id, i]));
  const CAT_ORDER = { outerwear: 0, top: 1, onepiece: 2, bottom: 3, shoes: 4, accessory: 5 };
  const pack = Object.keys(wears)
    .map((id) => ({ item: original[id], wears: wears[id] }))
    .sort((a, b) => (CAT_ORDER[typeOf(a.item).cat] ?? 9) - (CAT_ORDER[typeOf(b.item).cat] ?? 9) || b.wears - a.wears);

  const gaps = [];
  const missing = {};
  for (const s of slots) if (s.pick < 0) (missing[s.activity.key] ||= []).push(s);
  for (const [key, list] of Object.entries(missing)) {
    const t = list[0].tempF;
    gaps.push(
      `Nothing in your closet works for ${OCCASION_BY_KEY[key].label.toLowerCase()}${t != null ? ` at around ${t}°` : ''}${
        list[0].rain ? ' in the rain' : ''
      } (${list.length} time${list.length === 1 ? '' : 's'} on this trip).`
    );
  }
  const names = (list) => list.map((p) => p.item.name).join(', ');
  const overCycle = (id) => {
    const per = {};
    for (const d of wornOn[id]) per[cycle(d)] = (per[cycle(d)] || 0) + 1;
    return Object.values(per).some((n) => n > MAX_DAYS);
  };
  const tooOften = pack.filter((p) => isCore(p.item) && overCycle(p.item.id));
  const backToBack = pack.filter((p) => {
    const d = wornOn[p.item.id];
    return isCore(p.item) && !tooOften.includes(p) && [...d].some((x) => d.has(x + 1));
  });
  if (tooOften.length) gaps.push(`Not enough to go around: ${names(tooOften)} would be worn on more than ${MAX_DAYS} days between washes. Add similar pieces to your closet, or wash more often.`);
  if (backToBack.length) gaps.push(`Not enough to go around: ${names(backToBack)} would be worn two days in a row.`);

  // Alternatives for browsing back and forth: every option that keeps the
  // re-wear rules with the rest of the plan as it is, best first. The current
  // outfit is always in the list.
  const alternativesOf = (s) => {
    if (s.pick < 0) return { list: [], index: -1 };
    const worn = daysWithout(s);
    const cur = s.options[s.pick];
    const curV = value(cur, worn, s.dayIndex, s.activity.key);
    // Nothing that breaks more rules than the current pick (when the closet
    // can't keep every rule, options as good as the current one still show).
    const floor = Math.min(-HARD / 2, curV - HARD / 2);
    const ranked = s.options
      .map((o) => ({ o, v: value(o, worn, s.dayIndex, s.activity.key) }))
      .filter(({ o, v }) => o === cur || v > floor)
      .sort((a, b) => b.v - a.v)
      .slice(0, 30)
      .map(({ o }) => o);
    if (!ranked.includes(cur)) ranked.unshift(cur);
    return { list: ranked, index: ranked.indexOf(cur) };
  };
  const out = days.map((day) => ({
    ...day,
    looks: slots
      .filter((s) => s.date === day.date)
      .map((s) => {
        const alt = alternativesOf(s);
        return {
          slot: s.slot,
          activity: s.activity,
          tempF: s.tempF,
          ctx: s.ctx,
          outfit: s.pick >= 0 ? s.options[s.pick] : null,
          options: s.options.length,
          alternatives: alt.list,
          altIndex: alt.index,
        };
      }),
  }));
  // Space: everything packed plus essentials, minus the bulkiest coat and shoes worn on travel days.
  const transit = wearInTransit({ pack });
  const clothesLiters = pack.reduce((a, p) => a + (transit.includes(p.item) ? 0 : litersOf(p.item)), 0);
  const total = clothesLiters + essentialsLiters(days.length, laundry);
  const outfitCount = slots.filter((s) => s.pick >= 0).length;
  return { days: out, pack, gaps, outfits: outfitCount, liters: total, lambda };
}

// ---------- socks ----------

/**
 * Socks for the trip from the socks in the closet: dress socks for days in
 * business, business casual, dinners or weddings, athletic socks for workouts,
 * everyday socks for the rest. Each closet sock item has a quantity (pairs).
 * Returns packing-list rows; any shortfall becomes a plain "Socks" row.
 */
export function socksFor({ items, days, dressDays, workouts, trip = {} }) {
  const leave = new Set(trip.leave || []);
  const owned = (kind) => items.filter((i) => TYPES[i.type]?.socks === kind && !leave.has(i.id));
  const need = { dress: Math.min(dressDays, days), athletic: workouts, everyday: Math.max(0, days - dressDays) };
  const rows = [];
  const take = (kind, n, fallbacks) => {
    for (const k of [kind, ...fallbacks]) {
      for (const s of owned(k)) {
        if (n <= 0) return 0;
        const have = Math.max(1, s.quantity || 1) - (rows.find((r) => r.key === `sock:${s.id}`)?.qty || 0);
        const q = Math.min(have, n);
        if (q <= 0) continue;
        const row = rows.find((r) => r.key === `sock:${s.id}`);
        if (row) row.qty += q;
        else rows.push({ key: `sock:${s.id}`, label: s.name, qty: q, why: '', itemId: s.id });
        n -= q;
      }
    }
    return n;
  };
  let short = 0;
  short += take('dress', need.dress, ['everyday']);
  short += take('athletic', need.athletic, ['everyday']);
  short += take('everyday', need.everyday, ['athletic', 'dress']);
  const total = days + workouts;
  const why = `1 pair a day${workouts ? ` + 1 per workout` : ''} = ${total}`;
  if (rows.length) rows[0].why = why;
  if (short > 0) rows.push({ key: 'socks', label: rows.length ? 'More socks' : 'Socks', qty: short, why: rows.length ? 'more than your closet has' : why });
  return rows;
}

// ---------- everything else that goes in the bag ----------

/**
 * Non-closet items, with quantities worked out from the trip.
 * Returns [{ key, label, qty, why }].
 */
export function essentials({ days, plan, trip, items }) {
  const n = days.length;
  const nights = Math.max(0, n - 1);
  const count = (key) => days.reduce((a, d) => a + (d.agenda.includes(key) ? 1 : 0), 0);
  const workouts = count('workout');
  const wx = days.map((d) => d.weather).filter(Boolean);
  const anyRain = wx.some((w) => w.rain && !w.snow);
  const anySnow = wx.some((w) => w.snow);
  const coldest = wx.length ? Math.min(...wx.map((w) => w.low)) : null;
  const hottest = wx.length ? Math.max(...wx.map((w) => w.high)) : null;
  const packed = plan.pack.map((p) => p.item);
  const dressy = packed.some((i) => ['chinos', 'trousers', 'linen_trousers', 'jeans'].includes(i.type));
  const formal = count('business') > 0;
  const countries = new Set(trip.stops.map((s) => s.place.countryCode).filter(Boolean));
  const out = [];
  const add = (key, label, qty, why) => out.push({ key, label, qty: qty || 1, why: why || '' });

  const laundry = trip.laundry ?? DEFAULT_LAUNDRY;
  const sets = laundry && n > laundry ? laundry : n;
  const washNote = sets < n ? ` (wash every ${laundry} days)` : '';
  // Until the first wash: one pair a day, plus one more for each workout.
  const window = days.slice(0, sets);
  const has = (d, keys) => keys.some((k) => d.agenda.includes(k));
  const dressDays = window.filter((d) => has(d, ['business', 'office', 'wedding'])).length;
  const gymSocks = window.filter((d) => d.agenda.includes('workout')).length;
  add('underwear', 'Underwear', sets + gymSocks, `1 a day${gymSocks ? ' + 1 per workout' : ''}${washNote}`);
  for (const s of socksFor({ items, days: sets, dressDays, workouts: gymSocks, trip })) out.push(s);
  if (nights) add('sleepwear', 'Sleepwear', nights >= 6 ? 2 : 1);
  const packedTypes = new Set(packed.map((i) => i.type));
  if (dressy && !packedTypes.has('belt')) add('belt', 'Belt', 1, 'for trousers or jeans — none in your closet');
  if ((formal || count('wedding')) && !packedTypes.has('tie') && !items.some((i) => i.type === 'tie' && !(trip.leave || []).includes(i.id))) add('tie', 'Tie', 1, 'business formal — none in your closet');
  if (workouts) add('gym', 'Earbuds & water bottle', 1, `${workouts} workout${workouts === 1 ? '' : 's'}`);
  const beachDays = count('beach');
  if (trip.beach || beachDays) {
    add('swim', 'Swimsuit', n >= 5 ? 2 : 1, 'beach / pool');
    if (!packedTypes.has('sandals')) add('sandals', 'Flip-flops', 1, 'beach / pool');
  }
  const golf = count('golf');
  if (golf) {
    const g = `${golf} round${golf === 1 ? '' : 's'} of golf`;
    add('golf_clubs', 'Golf clubs — or book rentals', 1, g);
    add('golf_kit', 'Golf glove, balls, tees & ball marker', 1, g);
    if (!packedTypes.has('golf_shoes')) add('golf_shoes', 'Golf shoes', 1, 'none in your closet — sneakers work at most courses');
  }
  const hikes = count('hike');
  if (hikes) {
    add('daypack', 'Daypack & refillable water bottle', 1, `${hikes} hike${hikes === 1 ? '' : 's'}`);
    if (!packedTypes.has('work_boots')) add('hike_shoes', 'Hiking boots or trail shoes', 1, 'none in your closet');
  }
  if (count('wedding')) {
    add('gift', 'Wedding gift or card', 1, 'wedding');
    if (!formal) add('tie', 'Tie, pocket square & dress socks', 1, 'wedding');
  }
  for (const x of trip.briefExtras || []) add(`brief:${x.label}`, x.label, 1, x.why || 'from your trip description');
  if (anyRain) add('umbrella', 'Compact umbrella', 1, 'rain in the forecast');
  if (anySnow || (coldest != null && coldest <= 36)) {
    const kit = [
      !['beanie', 'brim_hat', 'hat'].some((x) => packedTypes.has(x)) && 'hat',
      !packedTypes.has('gloves') && 'gloves',
      !packedTypes.has('scarf') && 'scarf',
    ].filter(Boolean);
    if (kit.length) add('cold', kit.join(', ').replace(/^./, (c) => c.toUpperCase()), 1, anySnow ? 'snow expected' : `lows near ${coldest}°`);
  }
  if (trip.beach || beachDays || golf || hikes || (hottest != null && hottest >= 75)) add('sun', packedTypes.has('sunglasses') ? 'Sunscreen' : 'Sunglasses & sunscreen', 1, trip.beach || beachDays ? 'beach / pool' : golf || hikes ? 'hours outside' : `highs near ${hottest}°`);
  add('toiletries', 'Toiletry kit', 1, bagNote(trip.bag));
  add('meds', 'Medications', 1);
  add('chargers', 'Phone charger & cables', 1);
  add('id', countries.size > 1 || trip.international ? 'Passport, ID & wallet' : 'ID & wallet', 1);
  if (trip.international) add('adapter', 'Plug adapter', 1, 'check the outlet type');
  if (nights >= 5) add('laundry', laundry && n > laundry ? 'Laundry bag & detergent sheets' : 'Laundry bag', 1);
  return out;
}

const bagNote = (bag) => (bagLiters(bag) <= 55 ? 'carry-on: liquids under 3.4 oz / 100 ml' : '');

// Bulkiest shoes and coat are better worn on the way than packed.
export function wearInTransit(plan) {
  const pick = (cat) =>
    plan.pack
      .map((p) => p.item)
      .filter((i) => typeOf(i).cat === cat)
      .sort((a, b) => warmthOf(b) - warmthOf(a) || (TYPES[b.type]?.formality || 0) - (TYPES[a.type]?.formality || 0))[0];
  const shoes = plan.pack.filter((p) => typeOf(p.item).cat === 'shoes').length > 1 ? pick('shoes') : null;
  const coat = pick('outerwear');
  return [coat, shoes].filter(Boolean);
}

// Plain-text packing list for sharing or notes.
export function packingText({ title, plan, extras, essentialsList }) {
  const lines = [title, ''];
  lines.push('CLOTHES');
  for (const p of plan.pack) lines.push(`☐ ${p.item.name}${p.count > 1 ? ` × ${p.count}` : ''}${p.wears > 1 ? ` (${p.wears} days)` : ''}`);
  lines.push('', 'ESSENTIALS');
  for (const e of essentialsList) lines.push(`☐ ${e.label}${e.qty > 1 ? ` ×${e.qty}` : ''}`);
  if (extras?.length) {
    lines.push('', 'ALSO');
    for (const e of extras) lines.push(`☐ ${e.label}`);
  }
  return lines.join('\n');
}
