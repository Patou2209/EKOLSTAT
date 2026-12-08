/* ============================================================
   EKOLSTAT — Régime de gestion & conventions (module partagé)
   - Liste des conventions des écoles publiques
   - Agrégation : écoles / élèves / handicap par régime, IPP, pool
   - Rendu HTML (KPI, tableaux) pour tableaux de bord et rapports
   ============================================================ */
(function () {
  "use strict";

  // Chaque convention a un code (comme les options) : "01 - Non conventionnée", etc.
  // `code` = identifiant stocké en base ; `num` = code numérique officiel ; `display` = "02 - Conventionnée catholique".
  var RAW = [
    ["01", "non_conventionnee", "Non conventionnée"],
    ["02", "catholique",        "Conventionnée catholique"],
    ["03", "protestante",       "Conventionnée protestante"],
    ["04", "kimbanguiste",      "Conventionnée kimbanguiste"],
    ["05", "islamique",         "Conventionnée islamique"],
    ["06", "salutiste",         "Conventionnée salutiste"],
    ["07", "fraternite",        "Conventionnée de la Fraternité"],
    ["08", "lumiere",           "Conventionnée Lumière"],
    ["09", "mennonite",         "Conventionnée mennonite"],
    ["10", "reveil",            "Conventionnée Réveil"]
  ];
  var LIST = RAW.map(function (r) {
    return { num: r[0], code: r[1], label: r[2], short: r[0], display: r[0] + " - " + r[2] };
  });
  var BY_CODE = {};
  LIST.forEach(function (c) { BY_CODE[c.code] = c; });

  var KEY_PRIVEE = "privee";
  var KEY_PUB_NR = "publique_nr"; // publique sans convention renseignée (anciennes écoles)
  var KEY_NR = "nr";              // régime non renseigné

  function fmt(n) { return n ? Number(n).toLocaleString("fr-FR") : "0"; }
  function pct(num, den) { return den ? ((num / den) * 100).toFixed(1).replace(".", ",") + "%" : "0%"; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function isValidConvention(code) { return !!BY_CODE[code]; }
  function conventionLabel(code) { return BY_CODE[code] ? BY_CODE[code].display : ""; }
  function conventionNum(code) { return BY_CODE[code] ? BY_CODE[code].num : ""; }

  // Clé de régime d'une école
  function regimeKey(e) {
    if (!e) return KEY_NR;
    if (e.categorie === "privee") return KEY_PRIVEE;
    if (e.categorie === "publique") return BY_CODE[e.convention] ? e.convention : KEY_PUB_NR;
    return KEY_NR;
  }

  // Libellé lisible : "Publique · Conventionnée catholique", "Privée", "—"
  function regimeLabel(categorie, convention) {
    if (categorie === "privee") return "Privée";
    if (categorie === "publique") {
      return BY_CODE[convention] ? "Publique · " + BY_CODE[convention].display : "Publique";
    }
    return "—";
  }

  function keyLabel(key) {
    if (key === KEY_PRIVEE) return "Privée";
    if (key === KEY_PUB_NR) return "Publique — convention non renseignée";
    if (key === KEY_NR) return "Régime non renseigné";
    return conventionLabel(key);
  }

  // Remplit un <select> avec la liste des conventions
  function fillSelect(select, selected) {
    if (!select) return;
    var h = '<option value="">Sélectionner la convention</option>';
    LIST.forEach(function (c) {
      h += '<option value="' + c.code + '">' + esc(c.display) + '</option>';
    });
    select.innerHTML = h;
    select.value = selected || "";
  }

  // ==================== AGRÉGATION ====================
  function bucket() { return { ecoles: 0, classes: 0, eleves: 0, filles: 0, garcons: 0, handicap: 0 }; }
  function add(b, o) {
    b.ecoles += o.ecoles || 0; b.classes += o.classes || 0; b.eleves += o.eleves || 0;
    b.filles += o.filles || 0; b.garcons += o.garcons || 0; b.handicap += o.handicap || 0;
  }

  function cycleBucketKey(classe) {
    if (classe.cycle === "maternelle") return "maternelle";
    if (classe.cycle === "primaire") return "primaire";
    if (classe.cycle === "secondaire") {
      if (classe.sousCycle === "cteb") return "cteb";
      if (classe.sousCycle === "long") return "long";
      if (classe.sousCycle === "court") return "court";
      return "secondaire";
    }
    return "autre";
  }
  var CYCLE_LABELS = [
    ["maternelle", "Maternelle"], ["primaire", "Primaire"], ["cteb", "CTEB (7ème & 8ème)"],
    ["long", "Cycle long"], ["court", "Cycle court"], ["secondaire", "Secondaire (non précisé)"], ["autre", "Autre"]
  ];

  /**
   * ctx : { ecoles, classes, effectifs }
   * Retourne :
   *  byRegime : { key: bucket }
   *  total    : bucket
   *  byIpp    : { ippId: { regimes:{key:bucket}, total:bucket } }
   *  byPool   : { poolId: { regimes:{key:bucket}, total:bucket, ippId } }
   *  byCycle  : { cycleKey: bucket }
   */
  function aggregate(ctx) {
    var ecoles = ctx.ecoles || {}, classes = ctx.classes || {}, effectifs = ctx.effectifs || {};
    var res = { byRegime: {}, total: bucket(), byIpp: {}, byPool: {}, byCycle: {} };
    var ecoleKey = {};

    function grp(map, id, extra) {
      if (!map[id]) { map[id] = { regimes: {}, total: bucket() }; if (extra) for (var k in extra) map[id][k] = extra[k]; }
      return map[id];
    }
    function reg(holder, key) { return holder.regimes[key] || (holder.regimes[key] = bucket()); }
    function regTop(key) { return res.byRegime[key] || (res.byRegime[key] = bucket()); }

    for (var eid in ecoles) {
      if (!Object.prototype.hasOwnProperty.call(ecoles, eid)) continue;
      var e = ecoles[eid];
      if (!e || e.statut === "supprime") continue;
      var key = regimeKey(e);
      ecoleKey[eid] = key;
      var ippId = e.ippId || "", poolId = e.poolId || "";
      regTop(key).ecoles++; res.total.ecoles++;
      var gi = grp(res.byIpp, ippId); reg(gi, key).ecoles++; gi.total.ecoles++;
      var gp = grp(res.byPool, poolId, { ippId: ippId }); reg(gp, key).ecoles++; gp.total.ecoles++;
    }

    for (var cid in classes) {
      if (!Object.prototype.hasOwnProperty.call(classes, cid)) continue;
      var c = classes[cid];
      if (!c || c.statut === "supprime") continue;
      var ec = ecoles[c.ecoleId];
      if (!ec || ec.statut === "supprime") continue;
      var k2 = ecoleKey[c.ecoleId];
      var eff = effectifs[cid] || {};
      var f = eff.nb_filles || 0, g = eff.nb_garcons || 0, h = eff.nb_handicap || 0;
      var o = { classes: 1, eleves: f + g, filles: f, garcons: g, handicap: h };

      add(regTop(k2), o); add(res.total, o);
      var ippId2 = ec.ippId || "", poolId2 = ec.poolId || "";
      var gi2 = grp(res.byIpp, ippId2); add(reg(gi2, k2), o); add(gi2.total, o);
      var gp2 = grp(res.byPool, poolId2, { ippId: ippId2 }); add(reg(gp2, k2), o); add(gp2.total, o);
      var cb = cycleBucketKey(c);
      add(res.byCycle[cb] || (res.byCycle[cb] = bucket()), o);
    }
    return res;
  }

  // Sommes utiles
  function sumPublic(regimes) {
    var b = bucket();
    LIST.forEach(function (c) { if (regimes[c.code]) add(b, regimes[c.code]); });
    if (regimes[KEY_PUB_NR]) add(b, regimes[KEY_PUB_NR]);
    return b;
  }

  // ==================== RENDU ====================
  function styles(opts) {
    opts = opts || {};
    var ui = opts.mode === "ui";
    return {
      ui: ui,
      th: opts.thStyle || 'border:1px solid #e5e7eb;padding:5px 6px;background:#f3f4f6;text-align:left;font-size:10px;',
      td: opts.tdStyle || 'border:1px solid #e5e7eb;padding:5px 6px;text-align:left;font-size:10px;',
      section: opts.sectionStyle || 'font-size:14px;font-weight:bold;background:#eef5fe;padding:6px 10px;border-left:4px solid #1762cb;margin:20px 0 10px;'
    };
  }

  function table(st, headers, rows, opts) {
    opts = opts || {};
    var h = '';
    if (st.ui) h += '<div class="table-wrap"><table class="data-table"><thead><tr>';
    else h += '<table style="width:100%;border-collapse:collapse;margin-bottom:15px;"><thead><tr>';
    headers.forEach(function (x) {
      var title = x.title ? ' title="' + esc(x.title) + '"' : '';
      h += '<th' + title + (st.ui ? '' : ' style="' + st.th + (x.num ? 'text-align:right;' : '') + '"') + '>' + x.label + '</th>';
    });
    h += '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var rowStyle = r.strong ? (st.ui ? ' style="font-weight:700;background:var(--c-primary-50,#eef5fe)"' : ' style="font-weight:bold;background:#f9fafb;"') : '';
      h += '<tr' + rowStyle + '>';
      r.cells.forEach(function (cell, i) {
        var num = headers[i] && headers[i].num;
        var s = st.ui ? (num ? ' style="text-align:right"' : '') : ' style="' + st.td + (num ? 'text-align:right;' : '') + '"';
        h += '<td' + s + '>' + cell + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table>';
    if (st.ui) h += '</div>';
    return h;
  }

  function sectionTitle(st, title, no) {
    var t = (no ? no + ". " : "") + title;
    if (st.ui) return '<h4 style="margin:18px 0 8px;font-size:14px;font-weight:700;border-left:4px solid #1762cb;padding:4px 10px;background:#eef5fe;">' + esc(t) + '</h4>';
    return '<div style="' + st.section + '">' + esc(t) + '</div>';
  }

  // Tableau par régime
  function regimeTable(agg, st) {
    var pub = sumPublic(agg.byRegime);
    var rows = [];
    function row(label, b, strong, indent) {
      var lab = indent ? '<span style="padding-left:14px;display:inline-block">' + esc(label) + '</span>' : esc(label);
      rows.push({ strong: strong, cells: [lab, fmt(b.ecoles), fmt(b.classes), fmt(b.filles), fmt(b.garcons), fmt(b.eleves), fmt(b.handicap), pct(b.handicap, b.eleves)] });
    }
    row("Écoles publiques", pub, true);
    LIST.forEach(function (c) { row(c.display, agg.byRegime[c.code] || bucket(), false, true); });
    if (agg.byRegime[KEY_PUB_NR]) row("Convention non renseignée", agg.byRegime[KEY_PUB_NR], false, true);
    row("Écoles privées", agg.byRegime[KEY_PRIVEE] || bucket(), true);
    if (agg.byRegime[KEY_NR]) row("Régime non renseigné", agg.byRegime[KEY_NR], false);
    row("TOTAL", agg.total, true);
    return table(st, [
      { label: "Régime de gestion" }, { label: "Écoles", num: 1 }, { label: "Classes", num: 1 },
      { label: "Filles", num: 1 }, { label: "Garçons", num: 1 }, { label: "Total élèves", num: 1 },
      { label: "Élèves handicapés", num: 1 }, { label: "% handicap", num: 1 }
    ], rows);
  }

  // Tableau : un groupe (IPP / pool) par ligne, un régime par colonne (nombre d'écoles)
  function groupRegimeTable(groups, st, firstLabel) {
    var hasNr = groups.some(function (g) { return g.data.regimes[KEY_PUB_NR] || g.data.regimes[KEY_NR]; });
    var headers = [{ label: firstLabel }, { label: "Publiques", num: 1, title: "Total des écoles publiques" }];
    LIST.forEach(function (c) { headers.push({ label: c.short, num: 1, title: c.display }); });
    if (hasNr) headers.push({ label: "Non préc.", num: 1, title: "Convention ou régime non renseigné" });
    headers.push({ label: "Privées", num: 1 });
    headers.push({ label: "Total", num: 1 });

    var tot = { regimes: {}, total: bucket() };
    var rows = groups.map(function (g) {
      var r = g.data.regimes, pub = sumPublic(r);
      var cells = [esc(g.name), fmt(pub.ecoles)];
      LIST.forEach(function (c) { cells.push(fmt((r[c.code] || {}).ecoles)); });
      if (hasNr) cells.push(fmt(((r[KEY_PUB_NR] || {}).ecoles || 0) + ((r[KEY_NR] || {}).ecoles || 0)));
      cells.push(fmt((r[KEY_PRIVEE] || {}).ecoles));
      cells.push(fmt(g.data.total.ecoles));
      for (var k in r) { tot.regimes[k] = tot.regimes[k] || bucket(); add(tot.regimes[k], r[k]); }
      add(tot.total, g.data.total);
      return { cells: cells };
    });
    var pubT = sumPublic(tot.regimes);
    var tc = ["TOTAL", fmt(pubT.ecoles)];
    LIST.forEach(function (c) { tc.push(fmt((tot.regimes[c.code] || {}).ecoles)); });
    if (hasNr) tc.push(fmt(((tot.regimes[KEY_PUB_NR] || {}).ecoles || 0) + ((tot.regimes[KEY_NR] || {}).ecoles || 0)));
    tc.push(fmt((tot.regimes[KEY_PRIVEE] || {}).ecoles));
    tc.push(fmt(tot.total.ecoles));
    rows.push({ strong: true, cells: tc });
    var legend = '<p style="font-size:' + (st.ui ? '12px' : '10px') + ';color:#6b7280;margin:-8px 0 14px;">Codes : ' +
      LIST.map(function (c) { return esc(c.display); }).join(" · ") + '</p>';
    return table(st, headers, rows) + legend;
  }

  // Tableau élèves / handicap par groupe
  function groupHandicapTable(groups, st, firstLabel) {
    var tot = bucket();
    var rows = groups.map(function (g) {
      var t = g.data.total; add(tot, t);
      return { cells: [esc(g.name), fmt(t.ecoles), fmt(t.filles), fmt(t.garcons), fmt(t.eleves), fmt(t.handicap), pct(t.handicap, t.eleves)] };
    });
    rows.push({ strong: true, cells: ["TOTAL", fmt(tot.ecoles), fmt(tot.filles), fmt(tot.garcons), fmt(tot.eleves), fmt(tot.handicap), pct(tot.handicap, tot.eleves)] });
    return table(st, [
      { label: firstLabel }, { label: "Écoles", num: 1 }, { label: "Filles", num: 1 }, { label: "Garçons", num: 1 },
      { label: "Total élèves", num: 1 }, { label: "Élèves handicapés", num: 1 }, { label: "% handicap", num: 1 }
    ], rows);
  }

  function cycleHandicapTable(agg, st) {
    var rows = [], tot = bucket();
    CYCLE_LABELS.forEach(function (c) {
      var b = agg.byCycle[c[0]];
      if (!b) return;
      add(tot, b);
      rows.push({ cells: [esc(c[1]), fmt(b.classes), fmt(b.eleves), fmt(b.handicap), pct(b.handicap, b.eleves)] });
    });
    rows.push({ strong: true, cells: ["TOTAL", fmt(tot.classes), fmt(tot.eleves), fmt(tot.handicap), pct(tot.handicap, tot.eleves)] });
    return table(st, [
      { label: "Cycle" }, { label: "Classes", num: 1 }, { label: "Total élèves", num: 1 },
      { label: "Élèves handicapés", num: 1 }, { label: "% handicap", num: 1 }
    ], rows);
  }

  // Liste de groupes nommés (IPP / pools)
  function ippGroups(agg, ipps) {
    var out = [], seen = {};
    for (var id in (ipps || {})) {
      var p = ipps[id];
      if (!p || p.statut === "supprime") continue;
      seen[id] = 1;
      out.push({ id: id, name: p.nomEntite || p.nom || id, data: agg.byIpp[id] || { regimes: {}, total: bucket() } });
    }
    for (var k in agg.byIpp) if (!seen[k]) out.push({ id: k, name: k ? k : "Non rattaché à un IPP", data: agg.byIpp[k] });
    out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "fr"); });
    return out;
  }
  function poolGroups(agg, pools, ipps, withIpp) {
    var out = [], seen = {};
    function nm(id, p) {
      var n = (p && (p.nom || p.nomEntite)) || id || "Non rattaché à un pool";
      if (withIpp && p && p.ippId && ipps && ipps[p.ippId]) n += " — " + (ipps[p.ippId].nomEntite || "");
      return n;
    }
    for (var id in (pools || {})) {
      var p = pools[id];
      if (!p || p.statut === "supprime") continue;
      seen[id] = 1;
      out.push({ id: id, name: nm(id, p), data: agg.byPool[id] || { regimes: {}, total: bucket() } });
    }
    for (var k in agg.byPool) if (!seen[k]) out.push({ id: k, name: nm(k, null), data: agg.byPool[k] });
    out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "fr"); });
    return out;
  }

  // ---- KPI (cartes) ----
  function kpiHtml(agg) {
    var pub = sumPublic(agg.byRegime);
    function card(icon, color, label, val) {
      return '<div class="kpi-card"><div class="kpi-icon ' + color + '"><i class="fas ' + icon + '"></i></div>' +
        '<div class="kpi-body"><span class="kpi-label">' + esc(label) + '</span><span class="kpi-value">' + fmt(val) + '</span></div></div>';
    }
    var h = '<div class="kpi-grid">';
    h += card("fa-landmark", "kpi-blue", "Écoles publiques", pub.ecoles);
    h += card("fa-building", "kpi-cyan", "Écoles privées", (agg.byRegime[KEY_PRIVEE] || {}).ecoles);
    h += card("fa-wheelchair", "kpi-purple", "Élèves handicapés", agg.total.handicap);
    h += card("fa-percent", "kpi-purple", "Taux de handicap", 0).replace('>0<', '>' + pct(agg.total.handicap, agg.total.eleves) + '<');
    h += '</div>';
    h += '<div class="kpi-grid">';
    LIST.forEach(function (c) {
      h += '<div class="mini-card"><span class="mini-label"><i class="fas fa-church"></i> ' + esc(c.display) + '</span><span class="mini-value">' +
        fmt((agg.byRegime[c.code] || {}).ecoles) + '</span></div>';
    });
    if (agg.byRegime[KEY_PUB_NR]) {
      h += '<div class="mini-card"><span class="mini-label"><i class="fas fa-circle-question"></i> Publique, convention non renseignée</span><span class="mini-value">' +
        fmt(agg.byRegime[KEY_PUB_NR].ecoles) + '</span></div>';
    }
    h += '</div>';
    return h;
  }

  /**
   * Sections complètes (tableaux).
   * ctx  : { ecoles, classes, effectifs, ipps, pools, scope: 'ige'|'ipp'|'pool'|'inspecteur' }
   * opts : { mode:'ui'|'inline', thStyle, tdStyle, sectionStyle, startNo }
   * Retourne { html, next }
   */
  function sections(ctx, opts) {
    opts = opts || {};
    var st = styles(opts);
    var agg = ctx.agg || aggregate(ctx);
    var no = opts.startNo || 0;
    var html = '';
    function title(t) { var n = no ? no++ : null; return sectionTitle(st, t, n); }

    html += title("Écoles par régime de gestion");
    html += regimeTable(agg, st);

    if (ctx.scope === "ige") {
      var gi = ippGroups(agg, ctx.ipps);
      html += title("Écoles par régime de gestion et par IPP");
      html += gi.length ? groupRegimeTable(gi, st, "IPP (Province)") : '<p>Aucun IPP.</p>';
    }
    if (ctx.scope === "ige" || ctx.scope === "ipp") {
      var gp = poolGroups(agg, ctx.pools, ctx.ipps, ctx.scope === "ige");
      html += title("Écoles par régime de gestion et par pool");
      html += gp.length ? groupRegimeTable(gp, st, "Pool") : '<p>Aucun pool.</p>';
    }

    html += title("Élèves vivant avec un handicap — par cycle");
    html += cycleHandicapTable(agg, st);

    if (ctx.scope === "ige") {
      html += title("Élèves vivant avec un handicap — par IPP");
      html += groupHandicapTable(ippGroups(agg, ctx.ipps), st, "IPP (Province)");
    }
    if (ctx.scope === "ige" || ctx.scope === "ipp") {
      html += title("Élèves vivant avec un handicap — par pool");
      html += groupHandicapTable(poolGroups(agg, ctx.pools, ctx.ipps, ctx.scope === "ige"), st, "Pool");
    }
    return { html: html, next: no };
  }

  // Remplit le conteneur de l'aperçu (KPI + tableaux)
  function renderOverview(containerId, ctx) {
    var el = document.getElementById(containerId);
    if (!el) return;
    var agg = aggregate(ctx);
    ctx.agg = agg;
    el.innerHTML = kpiHtml(agg) + sections(ctx, { mode: "ui" }).html;
  }

  window.EKOL_CONV = {
    LIST: LIST,
    isValidConvention: isValidConvention,
    conventionLabel: conventionLabel,
    conventionNum: conventionNum,
    regimeKey: regimeKey,
    regimeLabel: regimeLabel,
    keyLabel: keyLabel,
    fillSelect: fillSelect,
    aggregate: aggregate,
    kpiHtml: kpiHtml,
    sections: sections,
    renderOverview: renderOverview
  };
})();
