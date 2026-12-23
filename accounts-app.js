/*
 * accounts-app.js — the Battle Calculator with accounts (accounts.html).
 *
 * Game accounts hold the troop levels and the tiers to stack; under an
 * account, registrations hold the stats (one per captain or captain
 * combination) and its default formula; each list belongs to one
 * registration (2026-12-19: lists shared by registrations were confusing;
 * "Copy to registration" makes a copy for another one) and counts with the
 * registration's formula unless it sets its own (ACCOUNTS_MODEL_SPEC.md). Counts come from
 * the Worker (/calc/v3/...). Troop training settings live in the apps only:
 * this page never sees or changes them.
 *
 * Uses the globals of accounts.html's first script ($, api, data, catalog...).
 */

// ── helpers ──────────────────────────────────────────────────────
const groupKinds = (group) => catalog.troop_order.filter((k) => catalog.troops[k].group === group);
const stackGroups = () => STACK_GROUPS.filter((g) => groupKinds(g).length);
const tierName = (t) => CHOOSER_TIER_LABELS[t] || catalog.tier_labels[t] || String(t);
const accounts = () => Object.values(data.accounts).sort(byName);
const regsOf = (accId) => Object.values(data.registrations).filter((r) => r.account === accId).sort(byName);
const listsOf = (accId) => Object.values(data.lists).filter((l) => l.account === accId).sort(byName);
const listsUsedBy = (regId) => Object.values(data.lists).filter((l) => l.used_by.some((u) => u.registration === regId)).sort(byName);
const formulaOf = (id) => catalog.formulas.find((f) => f.id === id) || catalog.formulas[0];
const shortFormula = (f) => String((f && f.label) || "").split(" (")[0];
const MERC_KEY = () => catalog.merc_stats_key || "mercenary";
// A manual list (2026-12-23): counts typed in the PC or Android app, no formula.
const isManual = (l) => !!(l && l.counts);
const output = (listId, regId) => outputs.find((o) => o.list_id === listId && o.registration_id === regId);

function troopLabel(kind, tier) {
  const t = catalog.troops[kind];
  if (t.labels && t.labels[tier]) return t.labels[tier];
  return tier === 7 && t.label_tier7 ? t.label_tier7 : t.label;
}
function tierBadge(kind, tier) { return catalog.troops[kind].tiers.length > 1 ? catalog.tier_labels[tier] : ""; }
function iconImg(file, size) {
  return file ? `<img src="${ICON_BASE}${esc(file)}" alt="" loading="lazy" width="${size}" height="${size}" />` : `<span class="noimg">?</span>`;
}
function rowIcon(entry) { return entry.icon ? iconImg(entry.icon, 44) : `<span class="noimg">${esc((entry.label || "?").charAt(0))}</span>`; }
function nameCell(entry) {
  return `<div class="name"><div><span class="troop">${esc(entry.label)}</span><span class="tier">${esc(entry.tier)}</span></div>` +
    `<div class="group">${esc(entry.group || "")}</div></div>`;
}
function sentByText(s) { return `Sent to you by ${s.name || s.email}${s.at ? ` on ${new Date(s.at).toLocaleDateString()}` : ""}.`; }
function formulaOptions(selected, inheritLabel) {
  const original = catalog.formulas.filter((f) => !f.base_id);
  const lower = catalog.formulas.filter((f) => f.base_id);
  const opt = (f) => `<option value="${esc(f.id)}"${f.id === selected ? " selected" : ""}>${esc(f.label)}</option>`;
  return (inheritLabel != null ? `<option value=""${!selected ? " selected" : ""}>${esc(inheritLabel)}</option>` : "") +
    (lower.length ? `<optgroup label="Original formulas (I/II)">${original.map(opt).join("")}</optgroup>` +
      `<optgroup label="Lower-tier formulas (III-VII)">${lower.map(opt).join("")}</optgroup>` : original.map(opt).join(""));
}

// ── opening and saving ──────────────────────────────────────────
function openApp() {
  $("status-msg").classList.add("hidden");
  $("intro").classList.add("hidden");
  $("wizard").classList.add("hidden");
  $("app").classList.remove("hidden");
  const present = new Set(catalog.troop_order.flatMap((kind) => catalog.troops[kind].tiers));
  TIER_ROWS = [...TIER_ORDER.filter((t) => present.has(t)), ...[...present].filter((t) => !TIER_ORDER.includes(t))];
  buildStaticForms();
  pickAccount(data.accounts[recall(KEY_ACCOUNT)] ? recall(KEY_ACCOUNT) : (data.last.account || (accounts()[0] || {}).id || ""));
  const tab = recall(KEY_TAB);
  selectTab(!accounts().length ? "account" : (["results", "lists", "regs", "account", "reverse"].includes(tab) ? tab : "results"));
}

async function save(mutate, okText) {
  if (saving) return false;
  saving = true;
  document.querySelectorAll("#app button.btn").forEach((b) => (b.disabled = true));
  try {
    const next = JSON.parse(JSON.stringify(data));
    mutate(next);
    next.last = { account: curAccount, registration: next.last.registration || "", list: next.last.list || "" };
    const { res, body } = ADMIN_USER
      ? await api("/admin/calc/save", { email: ADMIN_USER, model: "accounts", data: next, base_updated_at: updatedAt })
      : await api("/calc/v3/save", { data: next, base_updated_at: updatedAt });
    if (handleAccessError(res, body)) return false;
    if (res.status === 409 && body.data) {
      adopt(body);
      renderAll();
      appMessage("<strong>Your calculator was changed in another tab or on another device.</strong><br>" +
        "That newer copy is loaded now — make your change again.", "error");
      return false;
    }
    if (!res.ok) throw new Error(errorText(res, body));
    adopt(body);
    renderAll();
    if (okText) appMessage(okText, "ok", true);
    return true;
  } catch (err) {
    appMessage(esc(err.message || "Could not save."), "error");
    return false;
  } finally {
    saving = false;
    document.querySelectorAll("#app button.btn").forEach((b) => (b.disabled = false));
  }
}

// ONE registration and ONE list for every tab (2026-12-06, the user: after
// editing a registration, Results showed another list of the account) --
// as the Android app. Ids; "" = the default.
let curReg = "";
let curList = "";
function usedBy(listId, regId) {
  const l = data.lists[listId];
  return !!(l && l.used_by.some((u) => u.registration === regId));
}

function pickAccount(id) {
  curReg = "";
  curList = "";
  curAccount = data.accounts[id] ? id : ((accounts()[0] || {}).id || "");
  store(KEY_ACCOUNT, curAccount);
  renderAll();
}

function renderAll() {
  if (!data.accounts[curAccount]) curAccount = (accounts()[0] || {}).id || "";
  $("account-select").innerHTML = accounts().map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("") ||
    `<option value="">(no account yet)</option>`;
  $("account-select").value = curAccount;
  renderAccount();
  renderRegSelect();
  renderListSelect();
  renderResults();
  renderReverseRegs();
  $("footer-note").textContent = updatedAt ? `Saved to your account · last change ${new Date(updatedAt * 1000).toLocaleString()}` : "";
}

function selectTab(which) {
  document.querySelectorAll(".tabs:not(.small) .tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === which)));
  for (const p of ["results", "lists", "regs", "account", "reverse"]) $(`panel-${p}`).classList.toggle("hidden", p !== which);
  store(KEY_TAB, which);
  if (which === "lists") {
    // Another registration chosen elsewhere: its lists (a list is one registration's).
    const shown = data.lists[$("list-select").value];
    if ($("list-reg").value !== listRegId() || (shown && listOwner(shown) !== listRegId())) renderListSelect();
    else fillListOptions();
    schedulePreview();
  }
}

function buildStaticForms() {
  // Registration: capacity and stat blocks.
  $("capacity-fields").innerHTML = CAPACITY_FIELDS.map(([key, label, decimals]) =>
    `<label class="field"><span>${esc(label)}</span><input type="text" class="num" data-decimals="${decimals}" ` +
    `inputmode="${decimals ? "decimal" : "numeric"}" autocomplete="off" id="cap-${key}" /></label>`).join("");
  $("stat-fields").innerHTML = `<div class="stat-grid">` + (catalog.merc_kinds ? `<div class="stat-block">
      ${iconImg(catalog.troops.superior_hunter ? catalog.troops.superior_hunter.icons[2] : "", 48)}
      <div class="title">Mercenaries<small>one bonus for all</small></div>
      <label><span>Strength</span><input type="text" class="num" data-decimals="1" inputmode="decimal" autocomplete="off" id="st-merc-strength" /></label>
      <label><span>Health</span><input type="text" class="num" data-decimals="1" inputmode="decimal" autocomplete="off" id="st-merc-health" /></label>
    </div>` : "") + catalog.registration_kinds.map((kind) => {
    const t = catalog.troops[kind];
    const note = kind === "kraken" ? "<small>all Monsters</small>" : `<small>${esc(t.group)}</small>`;
    return `<div class="stat-block" data-reg-kind="${esc(kind)}">${iconImg(t.icons[2], 48)}
      <div class="title"><span class="reg-name">${esc(t.label)}</span>${note}</div>
      ${t.has_strength ? `<label><span>Strength</span><input type="text" class="num" data-decimals="1" inputmode="decimal" autocomplete="off" id="st-${kind}-strength" /></label>` : ""}
      <label><span>Health</span><input type="text" class="num" data-decimals="1" inputmode="decimal" autocomplete="off" id="st-${kind}-health" /></label>
    </div>`;
  }).join("") + `</div>`;
  $("reg-formula").innerHTML = formulaOptions(catalog.formulas[0].id, null);

  // Account: highest tier + tiers to stack per troop type.
  $("acc-levels").innerHTML = `<span></span><span class="head">Highest tier</span><span class="head">Tiers to stack</span>` +
    stackGroups().map((g) => `<span class="name">${esc(GROUP_TITLES[g] || g)}</span>` +
      `<select id="acc-top-${g}">${TIER_ROWS.map((t) => `<option value="${t}">${esc(tierName(t))}</option>`).join("")}</select>` +
      `<select id="acc-stack-${g}"><option value="">All tiers</option><option value="0">None</option>` +
      TIER_ROWS.map((_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("") + `</select>`).join("");

  // List: troop tiles per group and tier (the rows shown follow the stack).
  let html = "";
  for (const group of GROUPS) {
    const kinds = groupKinds(group);
    if (!kinds.length) continue;
    html += `<div class="picker-group" data-picker-group="${esc(group)}"><div class="section-title" style="margin-top:12px">` +
      `<span>${esc(GROUP_TITLES[group] || group)}</span><button type="button" data-group="${esc(group)}">All</button></div>`;
    for (const tier of TIER_ROWS) {
      const tierKinds = kinds.filter((k) => catalog.troops[k].tiers.includes(tier));
      tierKinds.forEach((kind, i) => {
        if (i % 4 === 0) html += `${i ? "</div>" : ""}<div class="tier-row" data-row-group="${esc(group)}" data-row-tier="${tier}">`;
        const badge = tierBadge(kind, tier);
        html += `<button type="button" class="tile" data-key="${esc(kind)}#${tier}" aria-pressed="false" title="${esc(troopLabel(kind, tier))}${badge ? " " + esc(badge) : ""}">` +
          `${badge ? `<span class="badge">${esc(badge)}</span>` : ""}${iconImg(catalog.troops[kind].icons[tier], 52)}<span>${esc(troopLabel(kind, tier))}</span></button>`;
      });
      if (tierKinds.length) html += `</div>`;
    }
    html += `</div>`;
  }
  $("picker").innerHTML = html;
}

// ── Account tab ──────────────────────────────────────────────────
function renderAccount() {
  const acc = data.accounts[curAccount];
  $("acc-name").value = acc ? acc.name : "";
  for (const g of stackGroups()) {
    const top = acc && acc.levels[g];
    $(`acc-top-${g}`).value = String(TIER_ROWS.includes(top) ? top : DEFAULT_TOP);
    $(`acc-stack-${g}`).value = acc && Number.isInteger(acc.stack[g]) ? String(acc.stack[g]) : "";
  }
  const regs = acc ? regsOf(acc.id) : [];
  $("acc-default-reg").innerHTML = regs.length ? regs.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")
    : `<option value="">(no registration yet)</option>`;
  if (acc && acc.default_registration) $("acc-default-reg").value = acc.default_registration;
  $("acc-delete").classList.toggle("hidden", !acc);
  $("acc-save").textContent = acc ? "Save account" : "Create account";
  const showUndo = !ADMIN_USER && undoUntil && undoUntil * 1000 > Date.now();
  $("undo-box").classList.toggle("hidden", !showUndo);
  if (showUndo) {
    $("undo-text").textContent = `Until ${new Date(undoUntil * 1000).toLocaleDateString()} you can go back. Your records and ` +
      `lists come back as they are now (a shared list as one list per registration); the accounts are gone.`;
  }
}

async function saveAccount() {
  const name = $("acc-name").value.trim();
  if (!name) return appMessage("Enter an account name.", "error");
  const acc = data.accounts[curAccount];
  const clash = accounts().find((a) => a.name.toLowerCase() === name.toLowerCase() && (!acc || a.id !== acc.id));
  if (clash) return appMessage(`You already have an account called <strong>${esc(name)}</strong>.`, "error");
  const levels = {};
  const stack = {};
  for (const g of stackGroups()) {
    levels[g] = Number($(`acc-top-${g}`).value);
    if ($(`acc-stack-${g}`).value !== "") stack[g] = Number($(`acc-stack-${g}`).value);
  }
  const id = acc ? acc.id : newId("acc");
  const ok = await save((d) => {
    const prev = d.accounts[id] || {};
    d.accounts[id] = { ...prev, id, name, levels, stack, default_registration: $("acc-default-reg").value || prev.default_registration || "" };
  }, `Account <strong>${esc(name)}</strong> saved.`);
  if (ok && !acc) {
    pickAccount(id);
    selectTab("regs");
  }
}

function newAccount() {
  const name = (prompt("Name of the new game account (e.g. Q S7):", "") || "").trim();
  if (!name) return;
  if (accounts().some((a) => a.name.toLowerCase() === name.toLowerCase())) {
    return appMessage(`You already have an account called <strong>${esc(name)}</strong>.`, "error");
  }
  const id = newId("acc");
  save((d) => { d.accounts[id] = { id, name, levels: {}, stack: {} }; }, `Account <strong>${esc(name)}</strong> made — set its troop levels, then add a registration.`)
    .then((ok) => { if (ok) { pickAccount(id); selectTab("account"); } });
}

async function deleteAccount() {
  const acc = data.accounts[curAccount];
  if (!acc) return;
  const regs = regsOf(acc.id).length;
  const lists = listsOf(acc.id).length;
  if (!confirm(`Delete the account "${acc.name}" with its ${regs} registration(s) and ${lists} list(s)? This can't be undone.`)) return;
  const ok = await save((d) => {
    delete d.accounts[acc.id];
    for (const r of Object.values(d.registrations)) if (r.account === acc.id) delete d.registrations[r.id];
    for (const l of Object.values(d.lists)) if (l.account === acc.id) delete d.lists[l.id];
  }, `Account <strong>${esc(acc.name)}</strong> deleted.`);
  if (ok) pickAccount("");
}

// ── Registrations tab ────────────────────────────────────────────
function renderRegSelect() {
  const prev = (curReg && data.registrations[curReg]) ? curReg : $("reg-select").value;
  const regs = regsOf(curAccount);
  $("reg-select").innerHTML = (curAccount ? `<option value="${NEW}">+ New registration</option>` : "") +
    regs.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  const acc = data.accounts[curAccount];
  $("reg-select").value = regs.some((r) => r.id === prev) ? prev
    : (prev === NEW ? NEW : ((acc && data.registrations[acc.default_registration] && data.registrations[acc.default_registration].account === curAccount)
      ? acc.default_registration : ((regs[0] || {}).id || NEW)));
  loadReg($("reg-select").value);
}

function loadReg(id) {
  const reg = data.registrations[id];
  if (reg) curReg = reg.id;
  $("reg-name").value = reg ? reg.name : "";
  $("reg-formula").innerHTML = formulaOptions(reg ? reg.formula : catalog.formulas[0].id, null);
  $("reg-formula-desc").textContent = formulaOf($("reg-formula").value).description || "";
  for (const [key] of CAPACITY_FIELDS) $(`cap-${key}`).value = reg && reg[key] ? reg[key] : "";
  for (const kind of catalog.registration_kinds) {
    const stats = (reg && reg.troops[kind]) || {};
    if (catalog.troops[kind].has_strength) $(`st-${kind}-strength`).value = stats.strength || "";
    $(`st-${kind}-health`).value = stats.health || "";
  }
  if (catalog.merc_kinds) {
    const merc = (reg && reg.troops[MERC_KEY()]) || {};
    $("st-merc-strength").value = merc.strength || "";
    $("st-merc-health").value = merc.health || "";
  }
  updateRegImages();
  $("reg-delete").classList.toggle("hidden", !reg);
  $("reg-sent-by").textContent = reg && reg.sent_by ? sentByText(reg.sent_by) : "";
  $("reg-sent-by").classList.toggle("hidden", !(reg && reg.sent_by));
  $("reg-lists-box").classList.toggle("hidden", !reg);
  if (reg) {
    const lists = listsUsedBy(reg.id);
    $("reg-lists").innerHTML = lists.length ? lists.map((l) => {
      const u = l.used_by.find((x) => x.registration === reg.id);
      return `<li><span class="grow">${esc(l.name)}<span class="sub">${isManual(l) ? "Manual" : esc(shortFormula(formulaOf(u.formula || reg.formula)))}` +
        `${u.formula && !isManual(l) ? " (this list's own)" : ""}</span></span>` +
        `<button class="btn ghost small" data-show-list="${esc(l.id)}">Results</button>` +
        `<button class="btn ghost small" data-edit-list="${esc(l.id)}">Edit</button></li>`;
    }).join("") : `<li><span class="grow hint" style="margin:0">No lists yet.</span></li>`;
  }
}

// The pictures follow the account's highest tiers.
function updateRegImages() {
  const acc = data.accounts[curAccount];
  const rank = (t) => { const i = TIER_ROWS.indexOf(t); return i < 0 ? 99 : i; };
  document.querySelectorAll("#stat-fields .stat-block[data-reg-kind]").forEach((block) => {
    const kind = block.dataset.regKind;
    const t = catalog.troops[kind];
    const top = acc && acc.levels[t.group];
    if (!top) return;
    const tier = [...t.tiers].sort((a, b) => rank(a) - rank(b)).find((x) => rank(x) >= rank(top));
    if (tier == null) return;
    const img = block.querySelector("img");
    if (img && t.icons[tier]) img.src = ICON_BASE + t.icons[tier];
    block.querySelector(".reg-name").textContent = troopLabel(kind, tier);
  });
}

function num(id) { const v = parseFloat(($(id).value || "").replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : 0; }

const STANDARD_KINDS = ["corax", "smiter", "purifier", "punisher", "royal_lion", "whitemane", "legitimist", "duelist"];
function fillStandard() {
  const mStr = num("st-kraken-strength");
  const mHp = num("st-kraken-health");
  if (!mStr && !mHp) return appMessage("Fill in the Monster (Kraken) Strength and Health first, then press Standard.", "error");
  const f = (v) => String(Math.max(Math.round(v * 10) / 10, 0));
  for (const kind of STANDARD_KINDS) {
    if (!catalog.troops[kind]) continue;
    const offset = kind === "royal_lion" ? 0 : 100;
    if (catalog.troops[kind].has_strength && $(`st-${kind}-strength`)) $(`st-${kind}-strength`).value = f(mStr - offset);
    if ($(`st-${kind}-health`)) $(`st-${kind}-health`).value = f(mHp - offset);
  }
  if ($("st-josephine-health")) $("st-josephine-health").value = f(mHp - 100);
  appMessage("Standard values filled in — press <em>Save registration</em> to keep them.", "ok", true);
}

async function saveReg() {
  if (!curAccount) return appMessage("Make an account first.", "error");
  const name = $("reg-name").value.trim();
  if (!name) return appMessage("Enter a registration name.", "error");
  const editing = data.registrations[$("reg-select").value];
  const clash = regsOf(curAccount).find((r) => r.name.toLowerCase() === name.toLowerCase() && (!editing || r.id !== editing.id));
  if (clash) return appMessage(`This account already has a registration called <strong>${esc(name)}</strong>.`, "error");
  const id = editing ? editing.id : newId("reg");
  const reg = { ...(editing || {}), id, account: curAccount, name, formula: $("reg-formula").value, troops: { ...((editing && editing.troops) || {}) } };
  for (const [key, , decimals] of CAPACITY_FIELDS) reg[key] = decimals ? Math.round(num(`cap-${key}`) * 10) / 10 : Math.trunc(num(`cap-${key}`));
  for (const kind of catalog.registration_kinds) {
    reg.troops[kind] = { strength: catalog.troops[kind].has_strength ? num(`st-${kind}-strength`) : 0, health: num(`st-${kind}-health`) };
  }
  if (catalog.merc_kinds) reg.troops[MERC_KEY()] = { strength: num("st-merc-strength"), health: num("st-merc-health") };
  if (!reg.leadership && !reg.dominance && !confirm("Leadership and Dominance are both empty, so every count will be 0. Save anyway?")) return;
  const ok = await save((d) => {
    d.registrations[id] = reg;
    const acc = d.accounts[curAccount];
    if (acc && !acc.default_registration) acc.default_registration = id;
    d.last.registration = id;
  }, `Registration <strong>${esc(name)}</strong> saved.`);
  if (ok) { curReg = id; $("reg-select").value = id; loadReg(id); renderResults(); }
}

async function deleteReg() {
  const reg = data.registrations[$("reg-select").value];
  if (!reg) return;
  const lists = listsUsedBy(reg.id);
  const extra = lists.length ? `\n\nIts lists are deleted too: ${lists.map((l) => l.name).join(", ")}.` : "";
  if (!confirm(`Delete the registration "${reg.name}"? This can't be undone.${extra}`)) return;
  await save((d) => {
    delete d.registrations[reg.id];
    for (const l of Object.values(d.lists)) {
      if (!l.used_by.some((u) => u.registration === reg.id)) continue;
      l.used_by = l.used_by.filter((u) => u.registration !== reg.id);
      if (!l.used_by.length) delete d.lists[l.id];
    }
    const acc = d.accounts[reg.account];
    if (acc && acc.default_registration === reg.id) acc.default_registration = "";
  }, `Registration <strong>${esc(reg.name)}</strong> deleted.`);
}

// ── Lists tab ────────────────────────────────────────────────────
let selectedKeys = new Set();

// A list belongs to one registration (2026-12-19): the Lists tab shows the
// lists of the registration picked above them -- the one every tab is on.
function listRegId() {
  const regs = regsOf(curAccount);
  if (curReg && regs.some((r) => r.id === curReg)) return curReg;
  const acc = data.accounts[curAccount];
  const last = data.last && data.last.registration;
  return (regs.find((r) => r.id === last) || regs.find((r) => acc && r.id === acc.default_registration) || regs[0] || {}).id || "";
}
const listOwner = (l) => (l && l.used_by[0] ? l.used_by[0].registration : "");

function renderListSelect() {
  const prev = (curList && data.lists[curList]) ? curList : $("list-select").value;
  const { mine } = fillListOptions();
  $("list-select").value = mine.some((l) => l.id === prev) ? prev
    : (prev === NEW || !mine.length ? NEW : (mine.find((l) => l.id === data.last.list) || mine[0]).id);
  loadList($("list-select").value);
}

// The pickers: the account's registrations, and the lists of the one picked.
// Keeps what's picked; the form isn't reloaded.
function fillListOptions() {
  const keep = $("list-select").value;
  const regId = listRegId();
  const reg = data.registrations[regId];
  $("list-reg").innerHTML = regsOf(curAccount).map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  $("list-reg").value = regId;
  const mine = regId ? listsUsedBy(regId) : [];
  $("list-select").innerHTML = (curAccount && reg ? `<option value="${NEW}">+ New list</option>` : "") +
    mine.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  if (keep && mine.some((l) => l.id === keep)) $("list-select").value = keep;
  return { mine, reg };
}

function loadList(id) {
  const list = data.lists[id];
  if (list) {
    curList = list.id;
    if (listOwner(list) && listOwner(list) !== curReg) { curReg = listOwner(list); fillListOptions(); $("list-select").value = list.id; }
  }
  const acc = data.accounts[curAccount];
  $("list-name").value = list ? list.name : "";
  selectedKeys = new Set(list ? list.selected_kinds : []);
  $("list-mercs").checked = list ? list.mercenaries !== false : false;
  $("list-siege").checked = list ? !!list.siege : false;
  const reg = data.registrations[list ? listOwner(list) : listRegId()];
  const u = (list && list.used_by[0]) || {};
  $("list-uses").innerHTML = reg ? `<thead><tr><th>Formula</th><th>Mercenaries</th></tr></thead><tbody>` +
    `<tr data-reg="${esc(reg.id)}"><td><select data-formula>${formulaOptions(u.formula, `Registration's (${shortFormula(formulaOf(reg.formula))})`)}</select></td>` +
    `<td><select data-mercs><option value="">The list's</option><option value="on">On</option><option value="off">Off</option></select></td></tr></tbody>`
    : `<tbody><tr><td>Add a registration first.</td></tr></tbody>`;
  const mercSel = document.querySelector("#list-uses [data-mercs]");
  if (mercSel) mercSel.value = typeof u.mercenaries === "boolean" ? (u.mercenaries ? "on" : "off") : "";
  const others = regsOf(curAccount).filter((r) => !reg || r.id !== reg.id);
  $("list-copy-box").classList.toggle("hidden", !list || !others.length);
  $("list-copy-to").innerHTML = others.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  $("list-stack").innerHTML = `<span></span><span class="head">Tiers to stack</span><span class="head">From</span>` +
    stackGroups().map((g) => {
      const accStack = acc && Number.isInteger(acc.stack[g]) ? `${acc.stack[g]}` : "all tiers";
      const own = list && Number.isInteger(list.stack[g]) ? String(list.stack[g]) : "";
      return `<span class="name">${esc(GROUP_TITLES[g] || g)}</span>` +
        `<select id="list-stack-${g}"><option value="">Account's (${esc(accStack)})</option><option value="0">None</option>` +
        TIER_ROWS.map((_, i) => `<option value="${i + 1}"${own === String(i + 1) ? " selected" : ""}>${i + 1}</option>`).join("") + `</select>` +
        `<span class="source">${esc(tierName(acc && acc.levels[g] ? acc.levels[g] : DEFAULT_TOP))}</span>`;
    }).join("");
  for (const g of stackGroups()) if (list && list.stack[g] === 0) $(`list-stack-${g}`).value = "0";
  $("list-delete").classList.toggle("hidden", !list);
  $("list-sent-by").textContent = list && list.sent_by ? sentByText(list.sent_by) : "";
  $("list-sent-by").classList.toggle("hidden", !(list && list.sent_by));
  // A manual list: its counts are changed in the apps; here its name, copying and deleting it.
  $("list-manual").classList.toggle("hidden", !isManual(list));
  for (const id of ["list-uses", "list-formula-part"]) $(id).classList.toggle("hidden", isManual(list));
  applyRows();
  schedulePreview();
}

// The rows the picker shows: per stacking family the tiers the list counts
// (its own stack or the account's, from the account's highest tier); Siege
// when it's switched on. Picked troops of hidden rows stay picked.
function stackedTiers(group) {
  const acc = data.accounts[curAccount];
  const own = $(`list-stack-${group}`) ? $(`list-stack-${group}`).value : "";
  const count = own !== "" ? Number(own) : (acc && Number.isInteger(acc.stack[group]) ? acc.stack[group] : null);
  if (count === null) return TIER_ROWS;
  const top = acc && TIER_ROWS.includes(acc.levels[group]) ? acc.levels[group] : DEFAULT_TOP;
  const start = TIER_ROWS.indexOf(top);
  return TIER_ROWS.slice(start, start + count);
}
function applyRows() {
  document.querySelectorAll("#picker .tier-row").forEach((row) => {
    const group = row.dataset.rowGroup;
    let show = true;
    if (STACK_GROUPS.includes(group)) show = stackedTiers(group).includes(Number(row.dataset.rowTier));
    else if (group === "Siege") show = $("list-siege").checked;
    row.classList.toggle("hidden", !show);
  });
  document.querySelectorAll("#picker .picker-group").forEach((el) => {
    el.classList.toggle("hidden", !el.querySelector(".tier-row:not(.hidden)"));
  });
  document.querySelectorAll("#picker .tile").forEach((tile) => tile.setAttribute("aria-pressed", String(selectedKeys.has(tile.dataset.key))));
}

function orderedSelection() {
  const order = [];
  for (const kind of catalog.troop_order) for (const tier of catalog.troops[kind].tiers) {
    if (selectedKeys.has(`${kind}#${tier}`)) order.push(`${kind}#${tier}`);
  }
  return order;
}

// The list as it is in the form.
function draftList() {
  const id = data.lists[$("list-select").value] ? $("list-select").value : newId("list");
  const prev = data.lists[id] || {};
  const stack = {};
  for (const g of stackGroups()) if ($(`list-stack-${g}`).value !== "") stack[g] = Number($(`list-stack-${g}`).value);
  const used_by = [...document.querySelectorAll("#list-uses tr[data-reg]")].slice(0, 1).map((tr) => {
    const u = { registration: tr.dataset.reg };
    const f = tr.querySelector("[data-formula]").value;
    if (f) u.formula = f;
    const m = tr.querySelector("[data-mercs]").value;
    if (m) u.mercenaries = m === "on";
    return u;
  });
  const selected = orderedSelection();
  return {
    ...prev, id, account: curAccount, name: $("list-name").value.trim(), selected_kinds: selected,
    batting_order: (prev.batting_order || []).filter((k) => selected.includes(k)),
    stack, mercenaries: $("list-mercs").checked, siege: $("list-siege").checked, used_by,
  };
}

let previewTimer = null;
let previewSeq = 0;
function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(runPreview, 350); }
async function runPreview() {
  const el = $("list-preview");
  if ($("panel-lists").classList.contains("hidden")) return;
  const list = data.accounts[curAccount] ? draftList() : null;
  const usage = list && list.used_by[0];
  const reg = usage && data.registrations[usage.registration];
  if (!reg || (!list.selected_kinds.length && !isManual(list))) {
    el.innerHTML = `<p class="hint">${reg ? "Select troops to see their counts." : "Add a registration to see counts."}</p>`;
    return;
  }
  const seq = ++previewSeq;
  el.classList.add("busy");
  try {
    const { stack, ...rest } = list;
    const { res, body } = await api("/calc/v3/compute", {
      account: data.accounts[curAccount], registration: reg,
      list: { ...rest, name: list.name || "Preview", stack, used_by: [] }, usage,
    });
    if (seq !== previewSeq) return;
    if (handleAccessError(res, body)) return;
    if (!res.ok) throw new Error(errorText(res, body));
    el.innerHTML = `<div class="section-title" style="margin-top:10px"><span>Preview — ${esc(reg.name)}</span></div>` + troopsHtml(body.list || {});
  } catch (err) {
    if (seq === previewSeq) el.innerHTML = `<p class="hint">Preview unavailable: ${esc(err.message)}</p>`;
  } finally {
    if (seq === previewSeq) el.classList.remove("busy");
  }
}

async function saveList() {
  const list = draftList();
  if (!list.name) return appMessage("Enter a list name.", "error");
  if (!list.used_by.length) return appMessage("Add a registration first.", "error");
  // Names: unique per registration (2026-12-19).
  const regId = list.used_by[0].registration;
  const clash = listsUsedBy(regId).find((l) => l.name.toLowerCase() === list.name.toLowerCase() && l.id !== list.id);
  if (clash) return appMessage(`<strong>${esc(data.registrations[regId].name)}</strong> already has a list called <strong>${esc(list.name)}</strong>.`, "error");
  if (!list.selected_kinds.length && !isManual(list)) return appMessage("Select at least one troop to use.", "error");
  const ok = await save((d) => { d.lists[list.id] = list; d.last.list = list.id; },
    `List <strong>${esc(list.name)}</strong> saved.`);
  if (ok) {
    $("list-select").value = list.id;
    if (list.used_by[0]) showResults(list.id, list.used_by[0].registration);
  }
}

async function deleteList() {
  const list = data.lists[$("list-select").value];
  const reg = data.registrations[listOwner(list)];
  if (!list || !confirm(`Delete the list "${list.name}"${reg ? ` of ${reg.name}` : ""}? This can't be undone.`)) return;
  await save((d) => { delete d.lists[list.id]; }, `List <strong>${esc(list.name)}</strong> deleted.`);
}

// Copy to registration: the list as saved, as a new list of another
// registration -- the same name, numbered when that one has a list of it.
async function copyList() {
  const list = data.lists[$("list-select").value];
  const target = data.registrations[$("list-copy-to").value];
  if (!list || !target) return;
  const taken = new Set(listsUsedBy(target.id).map((l) => l.name.toLowerCase()));
  let name = list.name;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${list.name.slice(0, 74)} (${n})`;
  const usage = { ...(list.used_by[0] || {}), registration: target.id };
  if (usage.formula && usage.formula === target.formula) delete usage.formula;
  const { updated_at, sent_by, ...rest } = list;
  const copy = { ...rest, id: newId("list"), name, used_by: [usage] };
  const ok = await save((d) => { d.lists[copy.id] = copy; d.last.list = copy.id; d.last.registration = target.id; },
    `Copied as <strong>${esc(name)}</strong> for <strong>${esc(target.name)}</strong>.`);
  if (ok) { curReg = target.id; curList = copy.id; renderListSelect(); }
}

function editList(id, forReg) {
  if (!data.lists[id] && id !== NEW) return;
  if (data.lists[id]) curReg = listOwner(data.lists[id]) || curReg;
  else if (forReg) curReg = forReg;
  curList = id === NEW ? "" : id;
  fillListOptions();
  $("list-select").value = id;
  loadList(id);
  selectTab("lists");
}

// ── Results tab ──────────────────────────────────────────────────
function troopsHtml(list) {
  let html = "";
  for (const section of list.sections || []) {
    html += `<h2 class="section-title"><span>${esc(section.title)}</span></h2><ul class="rows pairs">`;
    for (const r of section.rows) html += `<li class="row">${rowIcon(r)}${nameCell(r)}<span class="count">${fmt(r.count)}</span></li>`;
    html += `</ul>`;
  }
  if ((list.capacity || []).length) {
    html += `<div class="capacity">`;
    for (const c of list.capacity) {
      const pct = c.capacity > 0 ? (100 * c.used) / c.capacity : 0;
      html += `<div class="cap${c.pool === "Leadership" && pct < 99 ? " low" : ""}"><div class="cap-top"><span>${esc(c.pool)}</span>` +
        `<span class="num">${fmt(c.used)} / ${fmt(c.capacity)} (${pct.toFixed(1)}%)</span></div>` +
        `<div class="bar"><span style="width:${Math.min(100, pct).toFixed(1)}%"></span></div></div>`;
    }
    html += `</div>`;
  }
  return html;
}
function orderHtml(list) {
  const order = list.battle_order || [];
  if (!order.length) return `<div class="msg">No battle order for this list.</div>`;
  return `<p class="meta" style="margin-top:0">The order your troops attack in, first to last.</p><ul class="rows">` +
    order.map((r, i) => `<li class="row"><span class="pos">${i + 1}.</span>${rowIcon(r)}${nameCell(r)}</li>`).join("") + `</ul>`;
}

function renderResults(listId, regId) {
  const regs = regsOf(curAccount).filter((r) => listsUsedBy(r.id).length);
  if (!regs.length) {
    $("results-body").classList.add("hidden");
    showMessage($("results-empty"), !data.accounts[curAccount]
      ? `<strong>Start with a game account.</strong><br>Make one with <em>+ New</em> above.`
      : !regsOf(curAccount).length
        ? `<strong>Add a registration.</strong><br>Enter your Leadership and troop stats under <a href="#" data-go="regs">Registrations</a>.`
        : `<strong>No lists yet.</strong><br>Pick the troops you want to use under <a href="#" data-go="lists">Lists</a>.`);
    return;
  }
  $("results-empty").classList.add("hidden");
  $("results-body").classList.remove("hidden");
  const prevReg = regId || curReg || $("results-reg").value;
  $("results-reg").innerHTML = regs.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  const acc = data.accounts[curAccount];
  $("results-reg").value = regs.some((r) => r.id === prevReg) ? prevReg
    : (regs.some((r) => r.id === acc.default_registration) ? acc.default_registration : regs[0].id);
  const reg = data.registrations[$("results-reg").value];
  const lists = listsUsedBy(reg.id);
  const prevList = listId || curList || $("results-list").value;
  $("results-list").innerHTML = lists.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  $("results-list").value = lists.some((l) => l.id === prevList) ? prevList
    : (lists.some((l) => l.id === data.last.list) ? data.last.list : lists[0].id);
  const list = data.lists[$("results-list").value];
  curReg = reg.id;
  curList = list.id;
  const out = output(list.id, reg.id) || {};
  const usage = list.used_by.find((u) => u.registration === reg.id) || {};
  $("results-troops").innerHTML = troopsHtml(out) +
    `<p class="meta">${esc(reg.name)} · ${isManual(list) ? "Manual" : esc(shortFormula(formulaOf(usage.formula || reg.formula)))}` +
    `${usage.formula && !isManual(list) ? " (this list's own)" : ""}` +
    `${list.sent_by ? `<br><span class="sent-by">${esc(sentByText(list.sent_by))}</span>` : ""}</p>`;
  $("results-order").innerHTML = orderHtml(out);
  $("results-send").classList.toggle("hidden", !(canSend && !ADMIN_USER));
}
function showResults(listId, regId) { renderResults(listId, regId); selectTab("results"); }
function selectResultsTab(which) {
  const troops = which === "troops";
  $("rtab-troops").setAttribute("aria-selected", String(troops));
  $("rtab-order").setAttribute("aria-selected", String(!troops));
  $("results-troops").classList.toggle("hidden", !troops);
  $("results-order").classList.toggle("hidden", troops);
}

// ── Send a list to a member ──────────────────────────────────────
let sendMembers = null;
function memberLabel(m) {
  const main = m.tb_username || m.name || m.email;
  const extra = m.tb_username && m.name && m.name !== m.tb_username ? ` (${m.name})` : "";
  return `${main}${extra}${m.ccc ? " · cCc" : ""}`;
}
function renderSendMembers() {
  const q = $("send-search").value.trim().toLowerCase();
  const shown = (sendMembers || []).filter((m) => !q || [m.tb_username, m.name, m.email].some((v) => String(v || "").toLowerCase().includes(q)));
  $("send-members").innerHTML = shown.map((m) => `<option value="${esc(m.email)}">${esc(memberLabel(m))}</option>`).join("");
  if (shown.length === 1) $("send-members").selectedIndex = 0;
}
async function openSendDialog() {
  const list = data.lists[$("results-list").value];
  const reg = data.registrations[$("results-reg").value];
  if (!list || !reg) return;
  $("send-what").innerHTML = `Sends <strong>${esc(list.name)}</strong> as counted for <strong>${esc(reg.name)}</strong>, with its stats. Your training settings are never sent.`;
  $("send-search").value = "";
  $("send-msg").classList.add("hidden");
  $("send-dialog").showModal();
  if (!sendMembers) {
    $("send-members").innerHTML = "<option disabled>Loading members…</option>";
    const { res, body } = await api("/calc/send/members", {});
    if (handleAccessError(res, body)) return $("send-dialog").close();
    if (!res.ok) { showMessage($("send-msg"), esc(errorText(res, body)), "error"); return; }
    sendMembers = body.members || [];
  }
  renderSendMembers();
  $("send-search").focus();
}
async function sendList() {
  const list = data.lists[$("results-list").value];
  const reg = data.registrations[$("results-reg").value];
  const typed = $("send-search").value.trim();
  const to = $("send-members").value || (typed.includes("@") ? typed : "");
  if (!to) return showMessage($("send-msg"), "Choose who to send it to.", "error");
  $("send-go").disabled = true;
  try {
    const { res, body } = await api("/calc/send", { to, v3: { list: list.id, registration: reg.id } });
    if (handleAccessError(res, body)) return $("send-dialog").close();
    if (!res.ok) throw new Error(errorText(res, body));
    $("send-dialog").close();
    appMessage(`Sent <strong>${esc(list.name)}</strong> to <strong>${esc(body.to.name)}</strong>.`, "ok", true);
  } catch (err) {
    showMessage($("send-msg"), esc(err.message || "Could not send."), "error");
  } finally {
    $("send-go").disabled = false;
  }
}

// ── Reverse (reverse stack) ──────────────────────────────────────
// Same formulas as calculator.html / ReverseStack.kt / reverse_stack.py: "Highest
// level killed first" (the default, reverse-stack.js) or the fixed x1.6 step.
const RS_HINTS = {
  highest_first: ["Highest level killed first: every level you choose, each stack a little weaker than the one above it, so your highest level fights (and falls) first. Uses the troop bonuses of the registration you pick.",
    "Tap the levels you have of each kind. Only the levels selected get troops; your Leadership is shared over them."],
  fixed_step: [$("rs-intro").textContent, $("rs-hint").textContent],
};
const RS_DIVISORS = { 1: 5, 2: 13, 3: 25.80, 4: 46.28, 5: 105.26, 6: 199.63, 7: 350.63, 8: 592.22, 9: 978.77 };
const RS_KINDS = [["G", "Guardsmen"], ["S", "Specialists"], ["E", "Engineer corps"]];
const rsSelKey = (kind) => `tbtools.calc.rs.include.${kind}`;
function rsSelection() {
  const sel = {};
  for (const [kind] of RS_KINDS) {
    const saved = recall(rsSelKey(kind));
    sel[kind] = new Set(saved == null ? Object.keys(RS_DIVISORS).map(Number) : saved.split(",").map(Number).filter((n) => RS_DIVISORS[n]));
  }
  return sel;
}
function rsNumber(text) { const n = Number(String(text || "").replace(/[\s,.'’_]/g, "")); return Number.isFinite(n) ? n : 0; }
function renderReverseRegs() {
  const regs = regsOf(curAccount);
  $("rs-reg-field").classList.toggle("hidden", !regs.length);
  const keep = $("rs-reg").value;
  $("rs-reg").innerHTML = `<option value="">— type it in —</option>` + regs.map((r) => `<option value="${esc(r.id)}">${esc(r.name)} · ${fmt(r.leadership || 0)}</option>`).join("");
  $("rs-reg").value = regs.some((r) => r.id === keep) ? keep : "";
  if ($("rs-reg").value) $("rs-leadership").value = fmt(data.registrations[$("rs-reg").value].leadership || 0);
  renderReverse();
}
function renderReverse() {
  const level = Number($("rs-level").value);
  const leadership = rsNumber($("rs-leadership").value);
  const sel = rsSelection();
  $("rs-include").innerHTML = RS_KINDS.map(([kind, name]) => `<div class="rs-kind"><span>${name}</span>` +
    Array.from({ length: level }, (_, i) => i + 1).map((l) =>
      `<button type="button" class="rs-lvl" data-kind="${kind}" data-level="${l}" aria-pressed="${sel[kind].has(l)}">${kind}${l}</button>`).join("") + `</div>`).join("");
  const mode = $("rs-mode").value;
  // Extra troops at the highest level, % (2026-12-13): on top, the other levels stay the same.
  const topExtra = Math.min(Math.max(parseInt($("rs-top-extra").value, 10) || 0, 0), 100);
  const extraNote = (topExtra ? `<p><strong>Highest level:</strong> ${topExtra}% extra troops; the other levels stay the same.</p>` : "");
  [$("rs-intro").textContent, $("rs-hint").textContent] = RS_HINTS[mode];
  if (!(leadership > 0)) { $("rs-results").innerHTML = `<div class="msg">Enter your Leadership (or pick a registration) to see the troop counts.</div>`; return; }
  if (mode === "highest_first") {
    const reg = data && data.registrations ? data.registrations[$("rs-reg").value] : null;
    const [bonuses, epic] = ReverseChain.recordBonuses(reg);
    const list = ReverseChain.stacks(level, sel, bonuses, epic);
    const used = ReverseChain.solve(list, leadership, topExtra);
    $("rs-results").innerHTML = ReverseChain.tableHtml(list, level, used, leadership) + `<div class="rs-notes">` + extraNote +
      (reg ? "" : `<p><strong>No registration picked:</strong> troop bonuses count as 0. Pick a registration for counts that match your own bonuses.</p>`) + `</div>`;
    return;
  }
  const whole = (n) => Math.round(n).toLocaleString();
  const topMelee = leadership / RS_DIVISORS[level];
  let html = `<div class="section-title"><span>Troop breakdown</span><span>G${level} · ${whole(leadership)} Leadership</span></div>` +
    `<div class="rs-scroll"><table class="rs"><thead><tr><th>Level</th><th>Engineering</th><th>Flying</th><th>Mounted</th><th>Melee</th><th>Ranged</th></tr></thead><tbody>`;
  for (let l = level; l >= 1; l--) {
    const melee = topMelee * Math.pow(1.6, level - l) * (l === level ? 1 + topExtra / 100 : 1);
    const offE = sel.E.has(l) ? "" : ' class="off"';
    const offT = sel.G.has(l) || sel.S.has(l) ? "" : ' class="off"';
    html += `<tr${l === level ? ' class="top"' : ""}><td>G${l}${l === level ? " ★" : ""}</td><td${offE}>${whole(melee * 0.1)}</td>` +
      `<td${l >= 5 ? offT : ' class="na"'}>${l >= 5 ? whole(melee * 0.05) : "—"}</td><td${offT}>${whole(melee * 0.5)}</td>` +
      `<td${offT}>${whole(melee)}</td><td${offT}>${whole(melee)}</td></tr>`;
  }
  $("rs-results").innerHTML = html + `</tbody></table></div>` + (extraNote ? `<div class="rs-notes">${extraNote}</div>` : "");
}

// ── events ───────────────────────────────────────────────────────
document.querySelectorAll(".tabs:not(.small) .tab").forEach((t) => t.addEventListener("click", () => selectTab(t.dataset.tab)));
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]");
  if (go) { e.preventDefault(); selectTab(go.dataset.go); return; }
  const show = e.target.closest("[data-show-list]");
  if (show) return showResults(show.dataset.showList, $("reg-select").value);
  const edit = e.target.closest("[data-edit-list]");
  if (edit) return editList(edit.dataset.editList);
});
$("account-select").addEventListener("change", (e) => pickAccount(e.target.value));
$("account-new").addEventListener("click", newAccount);
$("acc-save").addEventListener("click", saveAccount);
$("acc-delete").addEventListener("click", deleteAccount);
$("reg-select").addEventListener("change", (e) => loadReg(e.target.value));
$("reg-formula").addEventListener("change", () => { $("reg-formula-desc").textContent = formulaOf($("reg-formula").value).description || ""; });
$("reg-save").addEventListener("click", saveReg);
$("reg-delete").addEventListener("click", deleteReg);
$("reg-standard").addEventListener("click", fillStandard);
$("reg-new-list").addEventListener("click", () => editList(NEW, $("reg-select").value));
$("list-select").addEventListener("change", (e) => { curList = e.target.value === NEW ? "" : e.target.value; loadList(e.target.value); });
$("list-reg").addEventListener("change", (e) => { curReg = e.target.value; curList = ""; renderListSelect(); });
$("list-copy").addEventListener("click", copyList);
$("list-stack").addEventListener("change", () => { applyRows(); schedulePreview(); });
$("list-uses").addEventListener("change", schedulePreview);
$("list-mercs").addEventListener("change", schedulePreview);
$("list-siege").addEventListener("change", () => { applyRows(); schedulePreview(); });
$("picker").addEventListener("click", (e) => {
  const all = e.target.closest("[data-group]");
  if (all) {
    document.querySelectorAll(`#picker .tier-row[data-row-group="${all.dataset.group}"]:not(.hidden) .tile`).forEach((t) => selectedKeys.add(t.dataset.key));
  } else {
    const tile = e.target.closest(".tile");
    if (!tile) return;
    if (selectedKeys.has(tile.dataset.key)) selectedKeys.delete(tile.dataset.key); else selectedKeys.add(tile.dataset.key);
  }
  applyRows();
  schedulePreview();
});
$("list-clear").addEventListener("click", () => { selectedKeys.clear(); applyRows(); schedulePreview(); });
$("list-save").addEventListener("click", saveList);
$("list-delete").addEventListener("click", deleteList);
$("results-reg").addEventListener("change", () => renderResults());
$("results-list").addEventListener("change", () => renderResults());
$("results-edit").addEventListener("click", () => editList($("results-list").value));
$("results-send").addEventListener("click", openSendDialog);
$("rtab-troops").addEventListener("click", () => selectResultsTab("troops"));
$("rtab-order").addEventListener("click", () => selectResultsTab("order"));
$("send-go").addEventListener("click", sendList);
$("send-cancel").addEventListener("click", () => $("send-dialog").close());
$("send-search").addEventListener("input", renderSendMembers);
$("send-members").addEventListener("dblclick", sendList);
$("undo-go").addEventListener("click", async () => {
  if (!confirm("Go back to the classic setup? Your accounts are turned back into records (Account - Registration) and lists.")) return;
  const { res, body } = await api("/calc/v3/undo", {});
  if (handleAccessError(res, body)) return;
  if (!res.ok) return appMessage(esc(errorText(res, body)), "error");
  location.href = "calculator.html";
});
$("rs-level").innerHTML = Object.keys(RS_DIVISORS).map((g) => `<option value="${g}">G${g}</option>`).join("");
$("rs-level").value = RS_DIVISORS[recall("tbtools.calc.rs.level")] ? recall("tbtools.calc.rs.level") : "7";
$("rs-level").addEventListener("change", () => { store("tbtools.calc.rs.level", $("rs-level").value); renderReverse(); });
$("rs-mode").value = RS_HINTS[recall("tbtools.calc.rs.mode")] ? recall("tbtools.calc.rs.mode") : "highest_first";
$("rs-mode").addEventListener("change", () => { store("tbtools.calc.rs.mode", $("rs-mode").value); renderReverse(); });
$("rs-top-extra").value = recall("tbtools.calc.rs.topExtra") == null ? "10" : recall("tbtools.calc.rs.topExtra");
$("rs-top-extra").addEventListener("input", () => { store("tbtools.calc.rs.topExtra", $("rs-top-extra").value); renderReverse(); });
$("rs-leadership").addEventListener("input", () => { $("rs-reg").value = ""; renderReverse(); });
$("rs-reg").addEventListener("change", () => {
  const reg = data.registrations[$("rs-reg").value];
  if (reg) $("rs-leadership").value = fmt(reg.leadership || 0);
  renderReverse();
});
$("rs-include").addEventListener("click", (e) => {
  const btn = e.target.closest(".rs-lvl");
  if (!btn) return;
  const sel = rsSelection();
  const kind = btn.dataset.kind, level = Number(btn.dataset.level);
  if (sel[kind].has(level)) sel[kind].delete(level); else sel[kind].add(level);
  store(rsSelKey(kind), [...sel[kind]].sort((a, b) => a - b).join(","));
  renderReverse();
});

// Number boxes: digits only (one decimal where allowed), as calculator.html.
const NUM_PATTERN = { 0: /^\d*$/, 1: /^\d*([.,]\d?)?$/ };
document.addEventListener("focusin", (e) => { if (e.target.classList && e.target.classList.contains("num")) e.target.dataset.prev = e.target.value; });
document.addEventListener("input", (e) => {
  const el = e.target;
  if (!el.classList || !el.classList.contains("num") || el.id === "rs-leadership") return;
  if (NUM_PATTERN[Number(el.dataset.decimals || 0)].test(el.value)) { el.dataset.prev = el.value; return; }
  el.value = el.dataset.prev || "";
});

window.onload = function () {
  TBSession.start({
    clientId: GOOGLE_CLIENT_ID_WEB,
    container: $("g_id_signin_container"),
    buttonWidth: 280,
    onSignIn(token, email, info) {
      idToken = token;
      if (info && info.refresh) return;
      $("g_id_signin_container").classList.add("hidden");
      $("intro").classList.add("hidden");
      loadAll();
    },
  });
};
