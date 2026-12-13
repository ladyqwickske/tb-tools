// Reverse tab, "Highest level killed first" (2026-12-08): shared by
// calculator.html and accounts.html. Same table and rule as the apps
// (reverse_stack.py highest_first_stacks, ReverseStack.kt chainStacks) --
// keep the three in step.
//
// Every stack chosen, from the top level down to G1, gets a little less
// Strength (red) AND Health (green) than the stack before it (the
// calculator's "Strongest troops first" tight chain), so the top level
// fights and falls first. The first stack's count is the largest that keeps
// the chain within Leadership. Per-unit = troop card x (100 + the record's
// bonus %); bonuses 0 for a typed-in Leadership.
(function () {
  "use strict";
  const HUMAN = { 1: 50, 2: 90, 3: 160, 4: 290, 5: 520, 6: 940, 7: 1700, 8: 3060, 9: 5510 };
  const MOUNTED = { 1: 100, 2: 180, 3: 320, 4: 580, 5: 1050, 6: 1900, 7: 3400, 8: 6120, 9: 11020 };
  const FLYING = { 5: 10000, 6: 19000, 7: 34000, 8: 61200, 9: 110200 }; // Leadership 20
  const VULTURE = { 5: 520, 6: 940, 7: 1700 };                           // Leadership 1
  // Catapult I-V, Siege ballistae VI/VII, Josephine I/II: [Strength, Health], Leadership 10.
  const SIEGE = { 1: [250, 1500], 2: [450, 2700], 3: [810, 4860], 4: [1460, 8750], 5: [2630, 15800],
                  6: [4730, 28400], 7: [8500, 51000], 8: [15310, 91800], 9: [27550, 165300] };
  const TIER_FOR_LEVEL = { 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 1, 9: 2 };
  const BONUS_KIND = { spearman: "punisher", archer: "purifier", rider: "smiter", swordsman: "duelist",
                       catapult: "josephine", siege_ballistae: "josephine" };
  const GUARD = { melee: "punisher", ranged: "purifier", mounted: "smiter", flying: "corax" };
  const SPEC = { melee: "duelist", ranged: "legitimist", mounted: "whitemane", flying: "royal_lion" };
  const G12 = { melee: "spearman", ranged: "archer", mounted: "rider" };
  const LEVEL_ORDER = [["S", "melee"], ["S", "mounted"], ["S", "ranged"], ["G", "melee"], ["G", "mounted"],
                       ["G", "ranged"], ["S", "flying"], ["G", "flying"], ["E", "siege"]];

  // sel: { G: Set, S: Set, E: Set } of levels; bonuses: kind -> [Strength %, Health %].
  function stacks(top, sel, bonuses, epic) {
    const out = [];
    for (let level = top; level >= 1; level--) {
      for (const [group, column] of LEVEL_ORDER) {
        if (!sel[group].has(level)) continue;
        const tier = TIER_FOR_LEVEL[level];
        let kind, keyTier = tier || level;
        if (group === "E") {
          if (level >= 8) kind = "josephine";
          else { kind = level <= 5 ? "catapult" : "siege_ballistae"; keyTier = level; }
        } else if (column === "flying" && level < 5) continue;
        else if (group === "S" && level < 5 && column !== "melee") continue;
        else if (!tier) kind = group === "S" ? "swordsman" : G12[column];
        else kind = (group === "S" ? SPEC : GUARD)[column];
        let st, hp, lead;
        if (group === "E") { [st, hp] = SIEGE[level]; lead = 10; }
        else if (column === "flying" && group === "S" && VULTURE[level]) { st = VULTURE[level]; hp = 3 * st; lead = 1; }
        else if (column === "flying") { st = FLYING[level]; hp = 3 * st; lead = 20; }
        else if (column === "mounted") { st = MOUNTED[level]; hp = 3 * st; lead = 2; }
        else { st = HUMAN[level]; hp = 3 * st; lead = 1; }
        const [bSt, bHp] = (bonuses && bonuses[BONUS_KIND[kind] || kind]) || [0, 0];
        const stack = { level, group, column, key: `${kind}#${keyTier}`,
                        strength: st * (100 + bSt + (epic || 0)), health: hp * (100 + bHp), leadership: lead, count: 0 };
        if (group === "E") { // one Guardsman Melee unit of this level, for its Melee count
          const mKind = tier ? GUARD.melee : G12.melee;
          const [mSt, mHp] = (bonuses && bonuses[BONUS_KIND[mKind] || mKind]) || [0, 0];
          stack.meleeUnit = [HUMAN[level] * (100 + mSt + (epic || 0)), 3 * HUMAN[level] * (100 + mHp)];
        }
        out.push(stack);
      }
    }
    return out;
  }

  function maxBelow(unit, limit) {
    const cutoff = limit * (1 - 1e-9);
    let n = Math.floor(cutoff / unit);
    while (n > 0 && n * unit >= cutoff) n--;
    while ((n + 1) * unit < cutoff) n++;
    return Math.max(n, 0);
  }

  // Siege engines and flying troops are sized below the stack before them
  // but don't hold back the rest (2026-12-08, see reverse_stack.py
  // _holds_back): siege cards have Health = 6x Strength (3x for the rest),
  // which halved every level down to G1, and a flying stack is a handful of
  // units, so the chain jumped in ~10% steps and left Leadership unused.
  const holdsBack = (s) => s.group !== "E" && s.column !== "flying";

  // Engineering as the x1.6 formula (2026-12-08, the user): each level's siege
  // engines = that level's Melee count / 10 (Guardsman Melee, else Specialist
  // Melee, else what Guardsman Melee would get there), not sized from the chain.
  const below = (st, hp, red, green) => Math.min(maxBelow(st, red), green === Infinity ? Infinity : maxBelow(hp, green));

  // Extra troops at the highest level (2026-12-13, the user): its counts x
  // (1 + extra %) once the chain is filled, on top of the Leadership -- the
  // other levels stay the same. Its siege engines: its Melee as shown / 10.
  function fill(list, limit, extra) {
    let red = limit, green = Infinity, used = 0, level = null, start = [red, green];
    const top = list.length ? list[0].level : null, boost = 1 + Math.max(extra || 0, 0) / 100;
    const melee = {};
    for (const s of list) {
      if (s.level !== level) { level = s.level; start = [red, green]; }
      const mult = s.level === top ? boost : 1;
      let n;
      if (s.group === "E") {
        const ref = s.level in melee ? melee[s.level] : below(s.meleeUnit[0], s.meleeUnit[1], start[0], start[1]) * mult;
        n = s.count = Math.round(ref / 10);
      } else {
        n = below(s.strength, s.health, red, green);
        s.count = Math.round(n * mult);
        if (s.column === "melee" && (s.group === "G" || !(s.level in melee))) melee[s.level] = s.count;
      }
      if (n > 0) { // 0 doesn't hold back the rest
        if (holdsBack(s)) { red = n * s.strength; green = n * s.health; }
        used += n * s.leadership;
      }
    }
    return used;
  }

  // Largest chain within leadership: sets the counts, returns the Leadership used
  // (with the highest level's [extra] %, which comes on top).
  function solve(list, leadership, extra) {
    if (!list.length || !(leadership > 0)) { list.forEach((s) => { s.count = 0; }); return 0; }
    // The largest Strength limit for the top level that fits (the Leadership used only grows with it).
    let lo = 0, hi = leadership * Math.max(...list.map((s) => s.strength)) * 2;
    for (let i = 0; i < 100; i++) {
      const mid = (lo + hi) / 2;
      if (fill(list, mid, extra) <= leadership) lo = mid; else hi = mid;
    }
    fill(list, lo, extra);
    return list.reduce((sum, s) => sum + s.count * s.leadership, 0);
  }

  // [bonuses, epic] from a record / registration ({troops: {kind: {strength, health}}, strength_epic}).
  function recordBonuses(rec) {
    const bonuses = {};
    if (!rec || !rec.troops) return [bonuses, 0];
    for (const [k, t] of Object.entries(rec.troops)) bonuses[k] = [Number(t && t.strength) || 0, Number(t && t.health) || 0];
    return [bonuses, Number(rec.strength_epic) || 0];
  }

  // The results table: two rows per level, Guardsmen (with the Engineer corps) and Specialists.
  function tableHtml(list, top, used, leadership) {
    const whole = (n) => Math.round(n).toLocaleString();
    const cells = new Map();
    for (const s of list) {
      const g = s.group === "E" ? "G" : s.group;
      const k = `${s.level}${g}`;
      if (!cells.has(k)) cells.set(k, {});
      cells.get(k)[s.group === "E" ? "engineering" : s.column] = s.count;
    }
    let html = `<div class="section-title"><span>Troop breakdown</span><span>G${top} · ${whole(used)} of ${whole(leadership)} Leadership used</span></div>` +
      `<div class="rs-scroll"><table class="rs"><thead><tr><th>Level</th><th>Engineering</th><th>Flying</th><th>Mounted</th><th>Melee</th><th>Ranged</th></tr></thead><tbody>`;
    for (let l = top; l >= 1; l--) {
      for (const g of ["G", "S"]) {
        const v = cells.get(`${l}${g}`);
        if (!v) continue;
        html += `<tr${l === top ? ' class="top"' : ""}><td>${g}${l}${l === top ? " ★" : ""}</td>` +
          ["engineering", "flying", "mounted", "melee", "ranged"].map((c) =>
            c in v ? `<td>${whole(v[c])}</td>` : `<td class="na">—</td>`).join("") + `</tr>`;
      }
    }
    return html + `</tbody></table></div>`;
  }

  window.ReverseChain = { stacks, solve, recordBonuses, tableHtml };
})();
