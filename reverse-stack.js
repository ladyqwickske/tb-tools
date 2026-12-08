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
  const LEVEL_ORDER = [["E", "siege"], ["S", "flying"], ["S", "melee"], ["S", "mounted"], ["S", "ranged"],
                       ["G", "melee"], ["G", "mounted"], ["G", "flying"], ["G", "ranged"]];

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
        out.push({ level, group, column, key: `${kind}#${keyTier}`,
                   strength: st * (100 + bSt + (epic || 0)), health: hp * (100 + bHp), leadership: lead, count: 0 });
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

  function fill(list, top) {
    let red = 0, green = 0, used = 0;
    list.forEach((s, i) => {
      const n = i === 0 ? top : Math.min(maxBelow(s.strength, red), maxBelow(s.health, green));
      s.count = n;
      if (n > 0) { red = n * s.strength; green = n * s.health; used += n * s.leadership; } // 0 doesn't hold back the rest
    });
    return used;
  }

  // Largest chain within leadership: sets the counts, returns the Leadership used.
  function solve(list, leadership) {
    if (!list.length || !(leadership > 0)) { list.forEach((s) => { s.count = 0; }); return 0; }
    let lo = 0, hi = Math.floor(leadership / list[0].leadership);
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2);
      if (fill(list, mid) <= leadership) lo = mid; else hi = mid - 1;
    }
    if (lo === 0) { list.forEach((s) => { s.count = 0; }); return 0; }
    return fill(list, lo);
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
