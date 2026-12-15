/**
 * Closet Copilot style engine.
 *
 * Builds outfits from the user's own clothes and scores each one with
 * rules stylists use: formality matching, color theory (neutrals, accents,
 * classic and awkward pairings, contrast, tonal looks), pattern mixing,
 * dressing for the weather, variety, and what this user has liked or
 * passed on before.
 */
import { COLOR_BY_KEY, MATERIALS, OCCASION_BY_KEY, PATTERN_LEVEL, TYPES, BASE_SHIRTS, BELTED } from './catalog';
import { AESTHETIC_BY_KEY } from './aesthetics';
import { accentHarmony, awkwardPairing, classicPairing, hslOf, hueDistance, isAccent, isNeutral } from './color';

const DAY = 24 * 60 * 60 * 1000;
const BOLDNESS_LIMIT = { minimal: 1, some: 2, lots: 3 };

export const typeOf = (item) => TYPES[item.type] || { cat: item.cat, formality: 2, warmth: 1 };
export const formalityOf = (item) => item.formality ?? typeOf(item).formality;
export const warmthOf = (item) => item.warmth ?? typeOf(item).warmth;

// The occasion, nudged by the chosen vibe (e.g. old money dresses up a notch).
function occasionFor(ctx) {
  const occ = OCCASION_BY_KEY[ctx.occasion] || OCCASION_BY_KEY.casual;
  const vibe = AESTHETIC_BY_KEY[ctx.aesthetic];
  if (!vibe || occ.athletic) return occ;
  return { ...occ, target: Math.max(1, Math.min(5, occ.target + vibe.formalityShift)) };
}

// How well one piece fits the chosen vibe, with the most telling reason.
const has = (list, v) => !!v && (list || []).includes(v);
const MATERIAL_LABEL = Object.fromEntries(MATERIALS.map((m) => [m.key, m.label]));

/**
 * How well one piece fits the chosen vibe, with the most telling reason.
 * Rules listed by the vibe's source (like) count more than conventions
 * added on top (also).
 */
export function vibeFit(item, vibe) {
  if (!vibe) return { score: 0 };
  let score = 0;
  let good = null;
  let bad = null;
  const name = vibe.label.toLowerCase();
  const label = TYPES[item.type]?.label || 'This piece';
  if (has(vibe.like, item.type)) score += 2.5;
  else if (has(vibe.also, item.type)) score += 1.5;
  if (has(vibe.dislike, item.type)) {
    score -= 6;
    bad = `${label} reads off-vibe for ${name}`;
  }
  if (has(vibe.palette, item.color)) score += 1.2;
  if (has(vibe.avoidColors, item.color)) {
    score -= 2.5;
    bad = bad || `${COLOR_BY_KEY[item.color]?.label || 'That color'} isn't typical of ${name}`;
  }
  const pat = item.pattern || 'solid';
  if (has(vibe.patterns, pat)) score += pat === 'solid' ? 0.5 : 1.2;
  if (has(vibe.avoidPatterns, pat)) {
    score -= 2.5;
    bad = bad || `That pattern works against ${name}`;
  }
  if (item.material) {
    if (has(vibe.materials, item.material)) {
      score += 1.5;
      good = good || `${MATERIAL_LABEL[item.material]} is a ${name} fabric`;
    }
    if (has(vibe.avoidMaterials, item.material)) {
      score -= 2.5;
      bad = bad || `${MATERIAL_LABEL[item.material]} isn't a ${name} fabric`;
    }
  }
  if (item.fit) {
    if (has(vibe.fits, item.fit)) score += 0.8;
    if (has(vibe.avoidFits, item.fit)) {
      score -= 2;
      bad = bad || `An ${item.fit} fit reads off for ${name}`;
    }
  }
  for (const d of item.details || []) {
    if (has(vibe.details, d)) score += 0.8;
    if (has(vibe.avoidDetails, d)) {
      score -= 2.5;
      bad = bad || `That finish (${d.replace('_', ' ')}) works against ${name}`;
    }
  }
  if (item.graphic) {
    if (vibe.graphics === 'avoid') {
      score -= 6;
      bad = vibe.key === 'old_money' ? 'Visible logos or graphics break the quiet-luxury look' : `Graphics work against ${name}`;
    } else if (vibe.graphics === 'boost') {
      score += 2;
      good = 'A graphic piece gives it street credibility';
    }
  }
  if ((item.styles || []).includes(vibe.key)) score += 3;
  return { score, good, bad };
}

export function weatherBand(tempF) {
  if (tempF == null) return 'unknown';
  if (tempF < 45) return 'cold';
  if (tempF < 58) return 'cool';
  if (tempF < 72) return 'mild';
  if (tempF < 82) return 'warm';
  return 'hot';
}

const WARMTH_NEED = { cold: 4.5, cool: 2.5, mild: 1, warm: 0.5, hot: 0 };

function outerwearNeed(ctx, occ) {
  const band = weatherBand(ctx.tempF);
  if (occ.athletic) return band === 'cold' ? 'required' : band === 'cool' ? 'optional' : 'none';
  if (ctx.rain) return 'required';
  if (band === 'cold' || band === 'cool') return 'required';
  if (occ.requires) return 'required';
  if (band === 'hot') return 'none';
  if (band === 'warm') return occ.target >= 3.5 ? 'optional' : 'none';
  return 'optional';
}

// ---------- hard filters ----------

export function itemAllowed(item, ctx) {
  const occ = occasionFor(ctx);
  const vibe = AESTHETIC_BY_KEY[ctx.aesthetic];
  const t = typeOf(item);
  const f = formalityOf(item);
  if (t.cat === 'accessory') return false;
  if ((ctx.prefs?.avoidColors || []).includes(item.color)) return false;

  if (occ.athletic) {
    if (t.cat === 'outerwear') return f <= 2;
    return !!t.athletic;
  }
  if (occ.only?.[t.cat] && !occ.only[t.cat].includes(item.type)) return false;
  if (occ.longSleeves && isShortSleeve(item)) return false;
  if (t.socks) return false; // socks are packed, not styled
  if (t.athletic && !['casual', 'lounge'].includes(occ.key) && !occ.sporty && !(vibe?.allowAthletic && occ.target < 3)) return false;
  if (f < occ.min - 0.5 || f > occ.max + 0.5) return false;

  const band = weatherBand(ctx.tempF);
  const w = warmthOf(item);
  if (band === 'cold' || band === 'cool') {
    if (['shorts', 'athletic_shorts', 'sandals', 'tank'].includes(item.type)) return false;
  }
  if (band === 'hot') {
    if (t.cat === 'outerwear' && w >= 2) return false;
    if (t.cat === 'top' && w >= 2) return false;
  }
  return true;
}

// Rough single-item fit, used to trim large closets before combining.
function itemFit(item, ctx, occ) {
  let s = 0;
  s -= Math.abs(formalityOf(item) - occ.target) * 2;
  if (item.favorite) s += 1.5;
  if (item.lastWorn && ctx.now - item.lastWorn < 2 * DAY) s -= 3;
  if (ctx.rain && typeOf(item).rain) s += 2;
  s += vibeFit(item, AESTHETIC_BY_KEY[ctx.aesthetic]).score;
  return s;
}

// ---------- scoring ----------

export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// Does this top need a T-shirt underneath? The piece's own setting wins;
// otherwise sweaters, quarter-zips, cardigans, sweater vests, hoodies and
// sweatshirts do, and turtlenecks don't.
export const needsUnder = (item) =>
  typeOf(item).cat === 'top' && (item.undershirt ?? !!(typeOf(item).needsBase || item.type === 'sweater'));
// The only thing that goes underneath: a plain white, black or grey T-shirt.
export const UNDERSHIRT_COLORS = ['white', 'black', 'grey', 'light_grey', 'charcoal'];
export const isUndershirt = (item) =>
  item.type === 'tshirt' && !item.graphic && (item.pattern || 'solid') === 'solid' && UNDERSHIRT_COLORS.includes(item.color);
// What can go under a given top. A sweater vest shows what's under it, so it
// takes a collared shirt rather than a T-shirt.
const COLLARED = ['oxford', 'dress_shirt', 'polo', 'knit_polo', 'linen_shirt'];
export const fitsUnder = (top, shirt) =>
  top.type === 'sweater_vest' ? COLLARED.includes(shirt.type) : isUndershirt(shirt);

// Short-sleeved unless the piece says otherwise.
const SHORT_SLEEVED = ['tshirt', 'tank', 'polo', 'knit_polo', 'athletic_top', 'jersey'];
export const isShortSleeve = (item) => typeOf(item).cat === 'top' && (item.shortSleeve ?? SHORT_SLEEVED.includes(item.type));

// Pairings that never go together, e.g. a vest (gilet or sweater vest) with a T-shirt.
const NEVER = [
  [['vest', 'sweater_vest'], ['tshirt']],
  [['vest'], ['sweater_vest']], // two vests at once
];
export const clashes = (items) => {
  // A T-shirt hidden under a sweater or quarter-zip doesn't count.
  const covered = items.some((i) => needsUnder(i) && i.type !== 'sweater_vest');
  const shown = covered ? items.filter((i) => !isUndershirt(i)) : items;
  return NEVER.some(([a, b]) => shown.some((i) => a.includes(i.type)) && shown.some((i) => b.includes(i.type)));
};

// Accessories don't make an outfit different: the same clothes with another belt are the same look.
export const outfitSignature = (items) =>
  items
    .filter((i) => typeOf(i).cat !== 'accessory')
    .map((i) => i.id)
    .sort()
    .join('+');

export function scoreOutfit(items, ctx) {
  const occ = occasionFor(ctx);
  const vibe = AESTHETIC_BY_KEY[ctx.aesthetic];
  // Accessories are added after scoring and don't change it.
  items = items.filter((i) => typeOf(i).cat !== 'accessory');
  const by = (cat) => items.find((i) => typeOf(i).cat === cat);
  // With a layered top (quarter-zip over a tee) the outer one is "the top".
  const tops = items.filter((i) => typeOf(i).cat === 'top');
  const top = tops.find(needsUnder) || tops[0];
  const under = tops.find((i) => i !== top);
  // The plain tee under a sweater barely shows: it doesn't count toward formality, color or pattern.
  const hidden = under && needsUnder(top) && isUndershirt(under) ? under : null;
  const bottom = by('bottom');
  const one = by('onepiece');
  // Up to two outer layers: a jacket and a coat over it. The coat is what shows.
  const outers = items.filter((i) => typeOf(i).cat === 'outerwear');
  const coat = outers.find((i) => typeOf(i).coat);
  const outer = coat || outers[0];
  const jacket = outers.find((i) => i !== outer);
  const shoes = by('shoes');
  const upper = one || top;
  const lower = one || bottom;

  let score = 60;
  const reasons = [];
  const cautions = [];
  const plus = (w, text) => {
    score += w;
    if (text && !reasons.some((r) => r.text === text)) reasons.push({ w, text });
  };
  const minus = (w, text) => {
    score -= w;
    if (text && !cautions.some((r) => r.text === text)) cautions.push({ w, text });
  };

  // --- formality ---
  const clothes = items.filter((i) => i && i !== hidden);
  const fs = clothes.map(formalityOf);
  const avg = fs.reduce((a, b) => a + b, 0) / fs.length;
  const diff = Math.abs(avg - occ.target);
  score -= diff * 8;
  if (diff <= 0.5) plus(4, `Right level of dressiness for ${occ.label.toLowerCase()}`);
  const blazerJeans = outers.some((o) => o.type === 'blazer') && bottom?.type === 'jeans';
  if (blazerJeans && ['smart_casual', 'date', 'office'].includes(occ.key)) {
    plus(6, 'A blazer with jeans is a smart-casual classic');
  } else {
    const spread = Math.max(...fs) - Math.min(...fs);
    if (spread >= 3) minus(12, 'Mixes very dressy and very casual pieces');
    else if (spread === 2) score -= 4;
    else plus(3, null);
  }
  if (shoes && Math.abs(formalityOf(shoes) - occ.target) > 1.5 && !(has(vibe?.like, shoes.type) || has(vibe?.also, shoes.type))) {
    minus(5, 'These shoes are off-level for the occasion');
  }

  // --- color ---
  const garmentColors = [upper, hidden ? null : under, lower, outer, jacket].filter(Boolean).map((i) => i.color);
  const accentSet = new Set(garmentColors.filter((c) => isAccent(c) || c === 'multi'));
  if (shoes && isAccent(shoes.color)) accentSet.add(shoes.color);
  const accents = [...accentSet];
  const limit = BOLDNESS_LIMIT[ctx.prefs?.boldness || 'some'];

  if (accents.length === 0) plus(3, 'Neutral palette — easy, versatile and hard to get wrong');
  else if (accents.length === 1) plus(6, `One pop of ${COLOR_BY_KEY[accents[0]]?.label.toLowerCase() || 'color'} against neutrals`);
  else if (accents.length === 2 && !accents.includes('multi')) {
    const h = accentHarmony(accents[0], accents[1]);
    if (h.score >= 0) plus(h.score * 6, h.why);
    else minus(-h.score * 6, h.why);
  }
  if (accents.length > limit) minus(8 * (accents.length - limit), 'Too many colors competing');

  // classic / awkward pairings between the main pieces
  const pairs = [];
  if (top && bottom) pairs.push([top, bottom]);
  if (outer && upper) pairs.push([outer, upper]);
  if (outer && jacket) pairs.push([outer, jacket]);
  if (outer && lower && !one) pairs.push([outer, lower]);
  let classics = 0;
  for (const [a, b] of pairs) {
    const why = classicPairing(a.color, b.color);
    if (why && classics < 2) {
      plus(5, why);
      classics++;
    }
    const bad = awkwardPairing(a.color, b.color);
    if (bad) minus(5, bad);
  }
  if (shoes && bottom) {
    const bad = awkwardPairing(shoes.color, bottom.color);
    if (bad && occ.target >= 3) minus(4, bad);
  }

  // top vs bottom: matching, tonal, contrast
  if (top && bottom) {
    const ht = hslOf(top.color);
    const hb = hslOf(bottom.color);
    if (top.color === bottom.color) {
      if (top.color === 'black') plus(3, 'All-black is a sleek classic');
      else if (isNeutral(top.color) && occ.target >= 4) plus(2, 'Matching neutrals read like a suit');
      else minus(4, 'Same color top and bottom can look like a uniform');
    } else {
      const ld = Math.abs(ht.l - hb.l);
      const tonal = isAccent(top.color) && isAccent(bottom.color) && hueDistance(top.color, bottom.color) < 20 && ld > 15;
      if (tonal) plus(4, 'Tonal look — same color family, different shades');
      else if (ld >= 25) plus(3, 'Good light–dark contrast between top and bottom');
      else if (ld < 8) minus(3, 'Top and bottom blend together — add contrast');
    }
  }

  // shoes
  if (shoes && lower) {
    const sl = hslOf(shoes.color).l;
    const bl = hslOf(lower.color).l;
    const whiteSneaker = ['sneakers', 'leather_sneakers'].includes(shoes.type) && ['white', 'cream'].includes(shoes.color);
    if (whiteSneaker && occ.target < 3.5) plus(3, 'Clean white sneakers keep it fresh');
    else if (occ.target >= 3 && sl > bl + 25) minus(3, 'Shoes lighter than your trousers look off in dressier outfits');
    if (['brown', 'camel'].includes(shoes.color) && ['navy', 'grey', 'khaki', 'light_grey', 'olive', 'dark_denim'].includes(lower.color)) {
      plus(3, 'Brown shoes ground this palette nicely');
    }
    if (shoes.color === 'black' && ['black', 'charcoal', 'grey'].includes(lower.color) && occ.target >= 3.5) {
      plus(3, 'Black shoes with dark trousers is the formal standard');
    }
  }

  // --- patterns ---
  const pats = clothes.map((i) => (i.graphic && (i.pattern || 'solid') === 'solid' ? 'print' : i.pattern || 'solid'));
  const lvl = (p) => PATTERN_LEVEL[p] || 'solid';
  const loud = pats.filter((p) => lvl(p) === 'loud').length;
  const midPats = pats.filter((p) => lvl(p) === 'mid');
  const mid = midPats.length;
  if (loud >= 2 || (loud >= 1 && mid >= 1)) minus(8, 'Bold patterns clash — pair a pattern with solids');
  else if (mid >= 2) {
    const kinds = new Set(midPats);
    if (kinds.size >= 2) minus(2, 'Two patterns together: keep their scales different');
    else minus(5, 'Two of the same pattern compete');
  } else if (loud + mid === 1) plus(2, 'One pattern, balanced by solids');
  if (pats.some((p) => lvl(p) === 'texture')) plus(1, null);

  // --- weather ---
  const band = weatherBand(ctx.tempF);
  if (band !== 'unknown') {
    const warmth = (upper ? warmthOf(upper) : 0) + (under ? warmthOf(under) * 0.5 : 0) + outers.reduce((a, o) => a + warmthOf(o), 0) + (bottom ? warmthOf(bottom) * 0.5 : 0);
    const need = WARMTH_NEED[band];
    if (warmth < need - 0.75) minus(6 * (need - warmth), `Might be too cold for ${ctx.tempF}°`);
    else if (warmth > need + 2.5) minus(4 * (warmth - need - 2.5), `Might be too warm for ${ctx.tempF}°`);
    else plus(4, `Dressed right for ${Math.round(ctx.tempF)}°`);
    if ((band === 'warm' || band === 'hot') && bottom && ['shorts'].includes(bottom.type) && occ.target < 2.5) plus(2, null);
    if (jacket && band === 'cold') plus(3, 'Jacket under the coat for real warmth');
    // Shirt + layer + jacket + coat is the most anyone wants to wear.
    const layers = tops.length + outers.length;
    if (layers >= 4) minus(6 * (layers - 3), 'A lot of layers');
    if (band === 'hot' && shoes && warmthOf(shoes) >= 2) minus(4, `Boots are heavy for ${Math.round(ctx.tempF)}°`);
  }
  if (!ctx.rain && outers.some((o) => o.type === 'rain_jacket')) minus(6, null);
  if (!occ.athletic && !occ.sporty && occ.key !== 'lounge' && !vibe?.allowAthletic) {
    const gym = clothes.filter((i) => typeOf(i).athletic && typeOf(i).cat !== 'shoes' && !(has(vibe?.like, i.type) || has(vibe?.also, i.type))).length;
    if (gym) minus(7 * gym, 'Gym pieces read sporty — fine for errands, not for going out');
  }
  if (lower && typeOf(lower).athletic && shoes && formalityOf(shoes) >= 3) {
    minus(5, 'Sweats or leggings look off with dressier shoes');
  }
  if (ctx.rain) {
    if (outers.some((o) => typeOf(o).rain)) plus(5, 'Rain-ready outer layer');
    else minus(outer ? 6 : 3, 'No rain layer — a coat or rain jacket would help');
    if (shoes && typeOf(shoes).rain) plus(3, 'Boots handle the wet');
    if (shoes && ['sneakers', 'leather_sneakers'].includes(shoes.type) && ['white', 'cream'].includes(shoes.color)) {
      minus(3, 'White sneakers and rain don’t mix');
    }
  }

  // --- dress-code must-haves ---
  if (occ.requires) {
    const req = items.find((i) => i.type === occ.requires);
    if (!req) minus(40, `${occ.label} needs a ${TYPES[occ.requires].label.toLowerCase()}`);
    else if (bottom && req.color === bottom.color) plus(8, 'Matching suit jacket and trousers');
  }

  // --- the right gear for the activity ---
  for (const [type, why] of Object.entries(occ.prefer || {})) {
    if (items.some((i) => i.type === type)) plus(6, why);
  }

  // --- variety & favorites ---
  let fav = 0;
  let stale = false;
  let fresh = false;
  for (const i of clothes) {
    if (i.favorite && fav < 2) {
      fav++;
      plus(2, fav === 1 ? 'Includes a favorite' : null);
    }
    if (i.lastWorn) {
      const ago = ctx.now - i.lastWorn;
      if (ago < 1.5 * DAY) {
        score -= 8;
        stale = true;
      } else if (ago < 4 * DAY) score -= 3;
    }
    if (!fresh && !i.wearCount && clothes.length > 2) {
      fresh = true;
      plus(1.5, 'Gives a rarely worn piece some love');
    }
  }
  if (stale) cautions.push({ w: 3, text: 'You wore part of this very recently' });

  // --- style vibe ---
  if (vibe) {
    let total = 0;
    let minFit = Infinity;
    let worst = null;
    let bestGood = null;
    for (const i of clothes) {
      const f = vibeFit(i, vibe);
      total += f.score;
      minFit = Math.min(minFit, f.score);
      if (f.bad && (!worst || f.score < worst.score)) worst = { score: f.score, text: f.bad };
      if (f.good && !bestGood) bestGood = f.good;
    }
    const avgFit = total / clothes.length;
    score += Math.max(-24, Math.min(14, total * 0.6));
    let sig = null;
    const cols = clothes.filter((i) => typeOf(i).cat !== 'shoes').map((i) => i.color);
    for (const [a, b, why] of vibe.signatures) {
      if (cols.includes(a) && cols.includes(b) && a !== b) {
        sig = why;
        break;
      }
    }
    // Vibe reasons are shown first, so give them display priority (w) but a modest score effect.
    if (sig) {
      score += 5;
      reasons.push({ w: 20, text: sig });
    }
    if (avgFit >= 3.5 && minFit >= 2) {
      score += 3;
      reasons.push({ w: 19, text: `Every piece fits the ${vibe.label.toLowerCase()} look` });
    }
    if (bestGood) plus(2, bestGood);
    if (worst && worst.score < -2) cautions.push({ w: -worst.score, text: worst.text });
  }

  // --- learned taste ---
  const fb = ctx.feedback || {};
  let aff = 0;
  let colorAff = 0;
  for (let a = 0; a < clothes.length; a++) {
    for (let b = a + 1; b < clothes.length; b++) {
      aff += fb.pairs?.[pairKey(clothes[a].id, clothes[b].id)] || 0;
      colorAff += fb.colorPairs?.[pairKey(clothes[a].color, clothes[b].color)] || 0;
    }
  }
  const learned = Math.max(-15, Math.min(15, aff * 3)) + Math.max(-6, Math.min(6, colorAff * 1));
  if (learned > 1) plus(learned, 'Similar to outfits you’ve liked');
  else if (learned < -1) minus(-learned, 'Similar to outfits you’ve passed on');

  return {
    raw: score,
    // Spread raw points into an intuitive 0–100 match score.
    score: Math.max(1, Math.min(99, Math.round(100 / (1 + Math.exp(-(score - 70) / 15))))),
    reasons: reasons.sort((a, b) => b.w - a.w).map((r) => r.text),
    cautions: cautions.sort((a, b) => b.w - a.w).map((r) => r.text),
  };
}

// ---------- generation ----------

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

/**
 * items: closet items. ctx: { occasion, tempF, rain, lockId, prefs, feedback, now, seed }.
 * Returns up to `count` varied outfits, best first.
 */
export function generateOutfits(items, ctx, count = 8) {
  const occ = occasionFor(ctx);
  ctx = { now: Date.now(), ...ctx };
  const locked = ctx.lockId ? items.find((i) => i.id === ctx.lockId) : null;
  const disliked = new Set(ctx.feedback?.dislikedOutfits || []);

  const pool = (cat, cap = 14) => {
    if (locked && typeOf(locked).cat === cat) return [locked];
    return items
      .filter((i) => typeOf(i).cat === cat && itemAllowed(i, ctx))
      .sort((a, b) => itemFit(b, ctx, occ) - itemFit(a, ctx, occ))
      .slice(0, cap);
  };

  const lockedCat = locked ? typeOf(locked).cat : null;
  let tops = pool('top');
  let bottoms = pool('bottom');
  let ones = pool('onepiece', 8);
  if (lockedCat === 'top' || lockedCat === 'bottom') ones = [];
  if (lockedCat === 'onepiece') {
    tops = [];
    bottoms = [];
  }
  let shoes = pool('shoes', 10);
  if (!shoes.length) shoes = [null];

  const need = lockedCat === 'outerwear' ? 'required' : outerwearNeed(ctx, occ);
  const outerPool = pool('outerwear', 8);
  let outers;
  if (need === 'none') outers = [null];
  else if (need === 'required') outers = outerPool.length ? outerPool : [null];
  else outers = [null, ...outerPool];

  // A dress code's must-have (a suit jacket for business formal) is never left out when you own one.
  const required = occ.requires && items.some((i) => i.type === occ.requires && itemAllowed(i, ctx)) ? occ.requires : null;
  const missingRequired = (outfit) => !!required && !outfit.some((i) => i.type === required);

  // A sweater, quarter-zip, cardigan, hoodie or sweatshirt is never worn on its
  // own: it always gets a plain white, black or grey tee underneath (a sweater
  // vest gets a collared shirt).
  const avoid = ctx.prefs?.avoidColors || [];
  const shirtsUnder = items.filter((i) => (isUndershirt(i) || COLLARED.includes(i.type)) && !avoid.includes(i.color));
  const bases = [];
  for (const t of tops) {
    const unders = needsUnder(t) ? shirtsUnder.filter((u) => u !== t && fitsUnder(t, u)).slice(0, 4) : [null];
    for (const u of unders) for (const b of bottoms) bases.push([t, u, b].filter(Boolean));
  }
  for (const o of ones) bases.push([o]);

  const rand = rng(ctx.seed || 1);
  const jitter = ctx.seed ? 6 : 0;
  const scored = [];
  for (const base of bases) {
    for (const s of shoes) {
      for (const o of outers) {
        const outfit = [...base, o, s].filter(Boolean);
        const sig = outfitSignature(outfit);
        if (disliked.has(sig) || clashes(outfit) || missingRequired(outfit)) continue;
        const r = scoreOutfit(outfit, ctx);
        if (need === 'required' && !o && outerPool.length === 0 && weatherBand(ctx.tempF) !== 'unknown') {
          r.cautions.unshift('Add outerwear to your closet for cold or rainy days');
        }
        scored.push({ items: outfit, signature: sig, ...r, rank: r.raw + rand() * jitter });
      }
    }
  }
  scored.sort((a, b) => b.rank - a.rank);

  // Second pass on the best candidates: when it's cold or wet, try a coat over
  // the jacket (or a jacket under the coat), and a sweater or quarter-zip over
  // the shirt. Keep whichever version scores better.
  const band = weatherBand(ctx.tempF);
  if (!occ.athletic && (band === 'cold' || band === 'cool' || ctx.rain)) {
    const fit = (a, b) => itemFit(b, ctx, occ) - itemFit(a, ctx, occ);
    const coats = outerPool.filter((o) => typeOf(o).coat).slice(0, 4);
    const jackets = outerPool.filter((o) => !typeOf(o).coat).slice(0, 4);
    const mids = items
      .filter((i) => needsUnder(i) && itemAllowed(i, ctx))
      .sort(fit)
      .slice(0, 4);
    const seen = new Set(scored.map((o) => o.signature));
    const extra = [];
    for (const o of scored.slice(0, 80)) {
      const has = (pred) => o.items.some(pred);
      const isOuter = (i) => typeOf(i).cat === 'outerwear';
      const tries = [];
      if (has((i) => isOuter(i) && typeOf(i).coat) && !has((i) => isOuter(i) && !typeOf(i).coat)) jackets.forEach((j) => tries.push(j));
      if (has((i) => isOuter(i) && !typeOf(i).coat) && !has((i) => isOuter(i) && typeOf(i).coat)) coats.forEach((c) => tries.push(c));
      const topsIn = o.items.filter((i) => typeOf(i).cat === 'top');
      // A plain tee can take a sweater or quarter-zip over it.
      if (topsIn.length === 1) mids.filter((m) => fitsUnder(m, topsIn[0])).forEach((m) => tries.push(m));
      for (const add of tries) {
        if (locked && typeOf(locked).cat === typeOf(add).cat && add !== locked && typeOf(add).cat === 'top') continue;
        const outfit = [...o.items, add];
        const sig = outfitSignature(outfit);
        if (seen.has(sig) || disliked.has(sig) || clashes(outfit) || missingRequired(outfit)) continue;
        seen.add(sig);
        const r = scoreOutfit(outfit, ctx);
        if (r.raw > o.raw) extra.push({ items: outfit, signature: sig, ...r, rank: r.raw + (o.rank - o.raw) });
      }
    }
    scored.push(...extra);
    scored.sort((a, b) => b.rank - a.rank);
  }

  // Pick a varied set: avoid near-duplicates and overusing one piece.
  const chosen = [];
  const uses = {};
  const core = (o) => o.items.filter((i) => typeOf(i).cat !== 'shoes' && typeOf(i).cat !== 'outerwear').map((i) => i.id);
  for (const pass of [1, 2]) {
    for (const o of scored) {
      if (chosen.length >= count) break;
      if (chosen.includes(o)) continue;
      const ids = o.items.map((i) => i.id);
      // Bigger sets (the trip planner asks for 48) let each piece appear more often.
      const maxUse = pass === 1 ? Math.max(2, Math.ceil(count / 6)) : Math.max(4, Math.ceil(count / 3));
      if (ids.some((id) => id !== ctx.lockId && (uses[id] || 0) >= maxUse)) continue;
      const c = core(o);
      const tooSimilar = chosen.some((p) => {
        const pc = core(p);
        return c.every((id) => pc.includes(id)) && pass === 1;
      });
      if (tooSimilar) continue;
      chosen.push(o);
      ids.forEach((id) => (uses[id] = (uses[id] || 0) + 1));
    }
  }
  return chosen.sort((a, b) => b.rank - a.rank).map(({ rank, raw, ...o }) => accessorize(o, items, ctx));
}

// ---------- accessories & finishing touches ----------

const leatherOf = (color) => (color === 'black' || color === 'charcoal' ? 'black' : ['brown', 'camel', 'khaki', 'rust', 'burgundy'].includes(color) ? 'brown' : null);

/**
 * Adds a belt, hat, scarf, gloves, sunglasses, watch or bag from the closet
 * when the clothes, weather and occasion call for them, plus `tips`: what the
 * closet is missing for this look, and how to wear it.
 */
export function accessorize(outfit, items, ctx) {
  const occ = occasionFor(ctx);
  const t = ctx.tempF;
  const avoid = ctx.prefs?.avoidColors || [];
  const pieces = outfit.items.filter((i) => typeOf(i).cat !== 'accessory');
  const of = (cat) => pieces.filter((i) => typeOf(i).cat === cat);
  const shoes = of('shoes')[0];
  const bottom = of('bottom')[0];
  const tops = of('top');
  const outers = of('outerwear');
  const coat = outers.find((o) => typeOf(o).coat);
  const colorsIn = pieces.map((i) => i.color);
  const owned = (types) => items.filter((i) => types.includes(i.type) && !avoid.includes(i.color));
  // Prefers colors already in the look, then neutrals.
  const pick = (list, bonus = () => 0) =>
    [...list].sort((a, b) => score(b) + bonus(b) - (score(a) + bonus(a)))[0] || null;
  const score = (i) => (colorsIn.includes(i.color) ? 2 : 0) + (isNeutral(i.color) ? 1 : 0) + (i.favorite ? 0.5 : 0);
  const add = [];
  const reasons = [...(outfit.reasons || [])];
  const tips = [];
  const put = (i) => i && !add.includes(i) && add.push(i);

  if (!occ.athletic) {
    // Belt: with any pants that have belt loops, matched to the shoes' leather.
    if (bottom && BELTED.includes(bottom.type) && occ.key !== 'lounge') {
      const fam = shoes ? leatherOf(shoes.color) : null;
      const belt = pick(owned(['belt']), (b) => (fam && leatherOf(b.color) === fam ? 5 : fam && leatherOf(b.color) ? -4 : 0));
      if (belt) {
        put(belt);
        if (fam && leatherOf(belt.color) === fam) reasons.push(`${fam === 'black' ? 'Black' : 'Brown'} belt matches the shoes`);
      } else if (occ.target >= 2.5 || tops.some((x) => ['dress_shirt', 'oxford'].includes(x.type))) {
        tips.push(`Add a ${fam || 'leather'} belt to your closet to finish this look`);
      }
    }

    if (t != null) {
      // Hat: warm hat when it's cold, a cap for hot casual days.
      if (t < 42) {
        const dressy = occ.target >= 2.5;
        const hat = pick(owned(occ.target >= 3.5 ? ['brim_hat'] : dressy ? ['brim_hat', 'beanie'] : ['beanie', 'brim_hat', 'hat']), (h) => (h.type === (dressy ? 'brim_hat' : 'beanie') ? 3 : 0));
        if (hat) put(hat);
        else if (t < 35) tips.push(`A ${dressy ? 'wool hat' : 'beanie'} would help at ${Math.round(t)}°`);
      } else if ((t >= 78 && !ctx.rain && occ.target < 2.5) || (occ.sporty && !ctx.rain)) {
        const cap = pick(owned(['hat']));
        if (cap) put(cap);
        else if (occ.key === 'golf') tips.push('A cap helps with sun and glare on the course');
      }
      // Scarf: cold days, or cool days in a coat when dressing up.
      if (t < 45 || (t < 55 && coat && occ.target >= 2.5)) {
        const scarf = pick(owned(['scarf']));
        if (scarf) put(scarf);
        else if (t < 38) tips.push('A scarf would make this warmer');
      }
      if (t < 38) {
        const gloves = pick(owned(['gloves']));
        if (gloves) put(gloves);
        else if (t < 30) tips.push(`Gloves are worth it at ${Math.round(t)}°`);
      }
      if ((t >= 72 || occ.sporty) && !ctx.rain && !['office', 'business', 'wedding'].includes(occ.key)) put(pick(owned(['sunglasses'])));
    }
    // A tie for business formal and weddings.
    if (occ.key === 'business' || occ.key === 'wedding') {
      const tie = pick(owned(['tie']));
      if (tie) put(tie);
      else tips.push('Add a conservative silk tie to finish this');
    }
    if (occ.target >= 2.5) {
      const fam = shoes ? leatherOf(shoes.color) : null;
      put(pick(owned(['watch']), (w) => (fam && leatherOf(w.color) === fam ? 3 : 0)));
    }
    if (['office', 'business'].includes(occ.key)) put(pick(owned(['bag'])));

    // How to wear it.
    if (occ.key === 'golf') {
      if (!shoes || shoes.type !== 'golf_shoes') tips.push('Golf shoes grip better — sneakers work at most courses');
      if (tops.some((x) => BASE_SHIRTS.includes(x.type))) tips.push('Most courses want a collared shirt, tucked in');
    }
    if (occ.key === 'hike' && (!shoes || shoes.type !== 'work_boots')) tips.push('Hiking boots or trail shoes are best on rough trails');
    if (occ.key === 'wedding') tips.push('Check the invite for a dress code');
    if (['office', 'business', 'date'].includes(occ.key) && tops.some((x) => ['dress_shirt', 'oxford'].includes(x.type)) && bottom && ['trousers', 'chinos'].includes(bottom.type)) {
      tips.push('Tuck the shirt in');
    }
    if (occ.key === 'business' && bottom) tips.push(`Dark dress socks that match the ${COLOR_BY_KEY[bottom.color]?.label.toLowerCase() || ''} trousers`.replace('  ', ' '));
    if (tops.length > 1 && occ.target < 2.5 && tops.some((x) => x.type === 'quarter_zip' || x.type === 'cardigan')) {
      tips.push('Let the shirt collar or hem show under the layer');
    }
  }

  // An accessory the user locked always comes along.
  const locked = ctx.lockId ? items.find((i) => i.id === ctx.lockId) : null;
  if (locked && typeOf(locked).cat === 'accessory') put(locked);

  return { ...outfit, items: [...pieces, ...add], reasons, tips };
}

// What a piece is doing in an outfit, for labels: Coat, Jacket, Layer, Shirt, Pants…
export function roleOf(item, outfitItems) {
  const t = typeOf(item);
  if (t.cat === 'outerwear') {
    const others = outfitItems.filter((i) => i !== item && typeOf(i).cat === 'outerwear');
    return t.coat || !others.length ? (t.coat ? 'Coat' : 'Jacket') : 'Jacket';
  }
  if (t.cat === 'top') {
    const tops = outfitItems.filter((i) => typeOf(i).cat === 'top');
    if (tops.length > 1) return needsUnder(item) ? 'Top' : 'Undershirt';
    return BASE_SHIRTS.includes(item.type) || t.athletic ? 'Shirt' : 'Top';
  }
  if (t.cat === 'bottom') return ['shorts', 'athletic_shorts'].includes(item.type) ? 'Shorts' : item.type === 'skirt' ? 'Skirt' : 'Pants';
  if (t.cat === 'onepiece') return 'Outfit';
  if (t.cat === 'shoes') return 'Shoes';
  return { tie: 'Tie', belt: 'Belt', hat: 'Hat', beanie: 'Hat', brim_hat: 'Hat', scarf: 'Scarf', gloves: 'Gloves', sunglasses: 'Shades', watch: 'Watch', bag: 'Bag' }[item.type] || 'Extra';
}

// Display order, outside in: coat, jacket, layer, shirt, belt, pants, shoes, extras.
export function wearOrder(outfitItems) {
  const rank = (i) => {
    const r = roleOf(i, outfitItems);
    return { Coat: 0, Jacket: 1, Top: 2, Layer: 2, Outfit: 3, Shirt: 3, Undershirt: 3, Belt: 4, Pants: 5, Shorts: 5, Skirt: 5, Shoes: 6 }[r] ?? 7;
  };
  return [...outfitItems].sort((a, b) => rank(a) - rank(b));
}

// ---------- learning ----------

// delta: +1 liked/wore, -1 passed. Returns a new feedback object.
export function applyFeedback(feedback, outfitItems, delta) {
  const next = {
    pairs: { ...(feedback?.pairs || {}) },
    colorPairs: { ...(feedback?.colorPairs || {}) },
    dislikedOutfits: [...(feedback?.dislikedOutfits || [])],
  };
  for (let a = 0; a < outfitItems.length; a++) {
    for (let b = a + 1; b < outfitItems.length; b++) {
      const k = pairKey(outfitItems[a].id, outfitItems[b].id);
      next.pairs[k] = Math.max(-5, Math.min(5, (next.pairs[k] || 0) + delta));
      const ck = pairKey(outfitItems[a].color, outfitItems[b].color);
      next.colorPairs[ck] = Math.max(-6, Math.min(6, (next.colorPairs[ck] || 0) + delta * 0.5));
    }
  }
  if (delta < 0) {
    const sig = outfitSignature(outfitItems);
    if (!next.dislikedOutfits.includes(sig)) next.dislikedOutfits.push(sig);
    next.dislikedOutfits = next.dislikedOutfits.slice(-300);
  }
  return next;
}

// ---------- closet insights ----------

const GAP_TIPS = {
  casual: 'a couple of T-shirts, jeans and sneakers',
  smart_casual: 'an oxford shirt, chinos and leather sneakers or boots',
  office: 'chinos or trousers, a button-up or sweater, and loafers or boots',
  business: 'dress trousers, a dress shirt, a blazer and dress shoes',
  date: 'dark jeans or chinos, a well-fitting shirt or knit and boots',
  workout: 'an athletic top, shorts or joggers and training shoes',
  lounge: 'joggers and a hoodie or sweatshirt',
};

const SUGGEST_COLORS = ['navy', 'white', 'light_blue', 'grey', 'olive', 'burgundy', 'camel', 'forest', 'rust', 'khaki', 'charcoal', 'cream'];

export function closetInsights(items, prefs) {
  const out = [];
  const wearable = items.filter((i) => typeOf(i).cat !== 'accessory');
  if (wearable.length < 3) return [{ kind: 'start', text: 'Add at least a top, a bottom and a pair of shoes to start getting outfits.' }];

  for (const occ of ['casual', 'smart_casual', 'office', 'business', 'date', 'workout']) {
    const n = generateOutfits(items, { occasion: occ, tempF: 65, rain: false, prefs, feedback: {} }, 3).length;
    if (n === 0) out.push({ kind: 'gap', text: `No ${OCCASION_BY_KEY[occ].label.toLowerCase()} outfits yet — consider ${GAP_TIPS[occ]}.` });
  }

  const owned = new Set(items.map((i) => i.color));
  let best = null;
  for (const c of SUGGEST_COLORS) {
    if (owned.has(c)) continue;
    const n = wearable.filter((i) => classicPairing(c, i.color)).length;
    if (!best || n > best.n) best = { c, n };
  }
  if (best && best.n >= 2) {
    out.push({
      kind: 'color',
      text: `${/^[aeiou]/i.test(COLOR_BY_KEY[best.c].label) ? 'An' : 'A'} ${COLOR_BY_KEY[best.c].label.toLowerCase()} piece would pair classically with ${best.n} things you own.`,
    });
  }

  const counts = {};
  for (const i of wearable) counts[typeOf(i).cat] = (counts[typeOf(i).cat] || 0) + 1;
  if ((counts.shoes || 0) < 2) out.push({ kind: 'gap', text: 'More shoe options multiply your outfits fastest.' });
  const neverWorn = wearable.filter((i) => !i.wearCount).length;
  if (neverWorn >= 3) out.push({ kind: 'tip', text: `${neverWorn} pieces haven’t been worn yet — Style mixes them in.` });
  return out;
}
