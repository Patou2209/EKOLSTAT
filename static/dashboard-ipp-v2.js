/* ============================================================
   EKOLSTAT — Tableau de bord IPP - Version 2.0
   Responsabilités : Gestion des Pools, suivi provincial
   ============================================================ */

(function() {
  const auth = firebase.auth();
  const db = firebase.database();

  let currentUser = null;
  let currentProfile = null;
  let currentIppId = null;

  // État global
  let pools = {};
  let inspecteurs = {};
  let ecoles = {};
  let classes = {};
  let effectifs = {};

  // Graphique
  let evolutionChart = null;

  // Application Firebase secondaire (pour créer des comptes sans déconnecter l'IPP)
  let secondaryApp = null;
  function getSecondaryAuth() {
    if (!secondaryApp) {
      try {
        secondaryApp = firebase.initializeApp(firebase.app().options, "ekolstat-create-sd");
      } catch (e) {
        secondaryApp = firebase.app("ekolstat-create-sd");
      }
    }
    return secondaryApp.auth();
  }

  const fmt = (n) => n ? n.toLocaleString("fr-FR") : "0";
  const pct = (num, den) => den ? ((num / den) * 100).toFixed(1).replace(".", ",") + "%" : "0%";

  // Génération de mot de passe sécurisé
  function generatePassword(len = 10) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    let out = "";
    const arr = new Uint32Array(len);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 1e9);
    }
    for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
    return out;
  }

  // ==================== SERIAL NUMBER ====================
  function generateSerialNumber() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const rand4 = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    return 'SERIE:MINENNC' + yyyy + mm + rand4;
  }

  // ==================== AUTHENTIFICATION ====================
  auth.onAuthStateChanged(async (user) => {
    if (!user) {
      window.location.href = "../login.html";
      return;
    }

    const snap = await db.ref("utilisateurs/" + user.uid).get();
    if (!snap.exists()) {
      await auth.signOut();
      window.location.href = "../login.html";
      return;
    }

    currentProfile = snap.val();
    if (currentProfile.role !== "ipp") {
      toast("Accès non autorisé", "error");
      await auth.signOut();
      setTimeout(() => window.location.href = "../login.html", 1200);
      return;
    }

    currentUser = user;
    currentIppId = currentProfile.entiteId || currentProfile.ippId || user.uid;

    document.getElementById("user-name").textContent = currentProfile.nomEntite || "IPP";
    document.getElementById("user-role").textContent = "Inspection Principale Provinciale";

    init();
  });

  // ==================== INITIALISATION ====================
  function init() {
    bindEvents();
    loadData();
  }

  function loadData() {
    // Pools rattachés à cette IPP
    db.ref("pools").orderByChild("ippId").equalTo(currentIppId).on("value", (snap) => {
      pools = snap.val() || {};
      _sched.mark("sd");
      renderAll();
    });

    // Inspecteurs itinérants de la province
    db.ref("inspecteurs").orderByChild("ippId").equalTo(currentIppId).on("value", (snap) => {
      inspecteurs = snap.val() || {};
      _sched.mark("insp");
      renderAll();
    });

    // Écoles
    db.ref("ecoles").orderByChild("ippId").equalTo(currentIppId).on("value", (snap) => {
      ecoles = snap.val() || {};
      _sched.mark("ecoles");
      renderAll();
    });

    // Classes
    db.ref("classes").orderByChild("ippId").equalTo(currentIppId).on("value", (snap) => {
      classes = snap.val() || {};
      _sched.mark("classes");
      effWatch.sync(Object.keys(classes));
      renderAll();
    });
  }

  function bindEvents() {
    // Déconnexion
    const logoutLink = document.getElementById("logout-link");
    if (logoutLink) logoutLink.addEventListener("click", () => auth.signOut());

    // Rafraîchir
    const refreshBtn = document.getElementById("refresh-btn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => {
        renderAll();
        toast("Données rafraîchies", "success");
      });
    }

    // Recherche
    const globalSearch = document.getElementById("global-search");
    if (globalSearch) {
      globalSearch.addEventListener("input", function(e) {
        const q = e.target.value.toLowerCase().trim();
        const rows = document.querySelectorAll("#sd-summary-container tbody tr, #sd-management-container tbody tr");
        rows.forEach(function(r) {
          if (!q) { r.style.display = ""; return; }
          r.style.display = r.textContent.toLowerCase().includes(q) ? "" : "none";
        });
      });
    }

    // Navigation
    document.querySelectorAll(".nav-link[data-view]").forEach(link => {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        const view = link.getAttribute("data-view");

        document.querySelectorAll(".nav-link").forEach(l => l.classList.remove("active"));
        link.classList.add("active");

        document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
        const viewEl = document.getElementById("view-" + view);
        if (viewEl) viewEl.classList.add("active");

        const titles = {
          "overview": "Vue d'ensemble",
          "pools": "Pools",
          "reports": "Rapports"
        };
        const pageTitle = document.getElementById("page-title");
        if (pageTitle) pageTitle.textContent = titles[view] || view;

        if (view === "overview") renderEvolutionChart();

        // Fermer le drawer mobile après navigation
        const sb = document.getElementById("sidebar");
        const ov = document.getElementById("sidebar-overlay");
        if (sb) sb.classList.remove("open");
        if (ov) ov.classList.remove("show");
      });
    });

    // Modal SD
    const btnNewSd = document.getElementById("btn-new-sd");
    const formSd = document.getElementById("form-sd");
    const genPass = document.getElementById("gen-pass");
    if (btnNewSd) btnNewSd.addEventListener("click", () => openSdModal());
    const btnImportSd = document.getElementById("btn-import-sd");
    if (btnImportSd) btnImportSd.addEventListener("click", openSdImport);
    if (formSd) formSd.addEventListener("submit", saveSd);
    if (genPass) {
      genPass.addEventListener("click", function() {
        const passInput = document.getElementById("sd-password");
        if (passInput) passInput.value = generatePassword(10);
      });
    }

    // Export PDF
    const btnExportPdf = document.getElementById("btn-export-pdf");
    if (btnExportPdf) btnExportPdf.addEventListener("click", exportToPdf);

    // Fermeture des modals
    document.querySelectorAll("[data-close-modal]").forEach(btn => {
      btn.addEventListener("click", () => {
        const modal = btn.closest(".modal");
        if (modal) modal.classList.remove("show");
      });
    });

    // ==================== HAMBURGER (responsive, tous écrans) ====================
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("sidebar-overlay");
    const burger = document.getElementById("hamburger-btn");

    if (burger && sidebar) {
      burger.addEventListener("click", () => {
        if (window.innerWidth <= 1024) {
          sidebar.classList.add("open");
          if (overlay) overlay.classList.add("show");
        } else {
          sidebar.classList.toggle("collapsed");
        }
      });
    }
    if (overlay && sidebar) {
      overlay.addEventListener("click", () => {
        sidebar.classList.remove("open");
        overlay.classList.remove("show");
      });
    }
    window.addEventListener("resize", () => {
      if (window.innerWidth > 1024) {
        sidebar.classList.remove("open");
        if (overlay) overlay.classList.remove("show");
      }
    });
  }

  // ==================== AGRÉGATION ====================
  function getStats() {
    const stats = {
      totalSD: 0,
      totalEcoles: 0,
      ecolesPubliques: 0,
      ecolesPrivees: 0,
      totalClasses: 0,
      totalEleves: 0,
      totalFilles: 0,
      totalGarcons: 0,
      totalHandicap: 0,
      totalInspecteurs: 0,
      sdStats: {}
    };

    for (const iid in inspecteurs) {
      if (inspecteurs.hasOwnProperty(iid) && inspecteurs[iid].statut !== "supprime") stats.totalInspecteurs++;
    }

    // Compter les SD actives
    for (const poolId in pools) {
      if (!pools.hasOwnProperty(poolId)) continue;
      const sd = pools[poolId];
      if (sd.statut === "supprime") continue;
      stats.totalSD++;
      stats.sdStats[poolId] = {
        nom: sd.nom,
        responsable: sd.responsable || "",
        statut: sd.statut || "actif",
        ecoles: 0, classes: 0, eleves: 0, filles: 0, garcons: 0
      };
    }

    // Écoles
    for (const ecoleId in ecoles) {
      if (!ecoles.hasOwnProperty(ecoleId)) continue;
      const ecole = ecoles[ecoleId];
      if (ecole.statut === "supprime") continue;
      stats.totalEcoles++;
      if (ecole.categorie === "publique") stats.ecolesPubliques++;
      else if (ecole.categorie === "privee") stats.ecolesPrivees++;
      if (ecole.poolId && stats.sdStats[ecole.poolId]) {
        stats.sdStats[ecole.poolId].ecoles++;
      }
    }

    // Classes + effectifs
    for (const id in classes) {
      if (!classes.hasOwnProperty(id)) continue;
      const classe = classes[id];
      if (classe.statut === "supprime") continue;

      const eff = effectifs[id] || { nb_filles:0, nb_garcons:0 };
      const f = eff.nb_filles || 0;
      const g = eff.nb_garcons || 0;
      const total = f + g;

      stats.totalClasses++;
      stats.totalEleves += total;
      stats.totalFilles += f;
      stats.totalGarcons += g;
      stats.totalHandicap += eff.nb_handicap || 0;

      if (classe.poolId && stats.sdStats[classe.poolId]) {
        stats.sdStats[classe.poolId].classes++;
        stats.sdStats[classe.poolId].eleves += total;
        stats.sdStats[classe.poolId].filles += f;
        stats.sdStats[classe.poolId].garcons += g;
      }
    }

    return stats;
  }

  // Stats détaillées par cycle (pour rapports + PDF)
  function getStatsDetaillees() {
    const statsMaternelle = { 1:0, 2:0, 3:0, filles:{1:0,2:0,3:0}, garcons:{1:0,2:0,3:0} };
    const statsPrimaire = { 1:0,2:0,3:0,4:0,5:0,6:0, filles:{1:0,2:0,3:0,4:0,5:0,6:0}, garcons:{1:0,2:0,3:0,4:0,5:0,6:0} };
    const statsCTEB = { 7:0, 8:0, filles:{7:0,8:0}, garcons:{7:0,8:0} };
    const statsCycleLong = {};
    const statsCycleCourt = {};

    for (const id in classes) {
      if (!classes.hasOwnProperty(id)) continue;
      const classe = classes[id];
      if (classe.statut === "supprime") continue;

      const eff = effectifs[id] || { nb_filles:0, nb_garcons:0 };
      const f = eff.nb_filles || 0;
      const g = eff.nb_garcons || 0;

      const niveau = classe.niveau;
      const cycle = classe.cycle;
      const option = classe.optionCode;

      if (cycle === "maternelle") {
        statsMaternelle[niveau] = (statsMaternelle[niveau] || 0) + f + g;
        statsMaternelle.filles[niveau] = (statsMaternelle.filles[niveau] || 0) + f;
        statsMaternelle.garcons[niveau] = (statsMaternelle.garcons[niveau] || 0) + g;
      } else if (cycle === "primaire") {
        statsPrimaire[niveau] = (statsPrimaire[niveau] || 0) + f + g;
        statsPrimaire.filles[niveau] = (statsPrimaire.filles[niveau] || 0) + f;
        statsPrimaire.garcons[niveau] = (statsPrimaire.garcons[niveau] || 0) + g;
      } else if (cycle === "secondaire") {
        const sousCycle = classe.sousCycle;
        if (sousCycle === "cteb") {
          statsCTEB[niveau] = (statsCTEB[niveau] || 0) + f + g;
          statsCTEB.filles[niveau] = (statsCTEB.filles[niveau] || 0) + f;
          statsCTEB.garcons[niveau] = (statsCTEB.garcons[niveau] || 0) + g;
        } else if (sousCycle === "long") {
          if (!statsCycleLong[niveau]) statsCycleLong[niveau] = {};
          if (!statsCycleLong[niveau][option]) {
            statsCycleLong[niveau][option] = { total:0, filles:0, garcons:0, optionLibelle: classe.optionLibelle };
          }
          statsCycleLong[niveau][option].total += f + g;
          statsCycleLong[niveau][option].filles += f;
          statsCycleLong[niveau][option].garcons += g;
        } else if (sousCycle === "court") {
          if (!statsCycleCourt[niveau]) statsCycleCourt[niveau] = {};
          if (!statsCycleCourt[niveau][option]) {
            statsCycleCourt[niveau][option] = { total:0, filles:0, garcons:0, optionLibelle: classe.optionLibelle };
          }
          statsCycleCourt[niveau][option].total += f + g;
          statsCycleCourt[niveau][option].filles += f;
          statsCycleCourt[niveau][option].garcons += g;
        }
      }
    }

    return { statsMaternelle, statsPrimaire, statsCTEB, statsCycleLong, statsCycleCourt };
  }

  // ==================== RENDU ====================
  // Rendu groupé : un seul rendu une fois les données initiales reçues
  var _sched = EKOLSTAT.createRenderScheduler(function () { renderAllNow(); }, ["sd", "insp", "ecoles", "classes", "effectifs"]);
  function renderAll() { _sched.render(); }

  // Effectifs : uniquement ceux des classes du périmètre (avant : tout le pays)
  var effWatch = EKOLSTAT.watchEffectifs(db,
    function (data) { effectifs = data; renderAll(); },
    function () { _sched.mark("effectifs"); });

  function renderAllNow() {
    if (window.EKOL_CONV) window.EKOL_CONV.renderOverview("regime-overview", { ecoles: ecoles, classes: classes, effectifs: effectifs, pools: pools, scope: "ipp" });
    const stats = getStats();
    renderKPIs(stats);
    renderSDSummaryTable(stats);
    renderSDManagementTable(stats);
    renderReports(stats);
    if (window.Chart) renderEvolutionChart();
  }

  function renderKPIs(stats) {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = fmt(val); };
    set("total-sd", stats.totalSD);
    set("total-inspecteurs", stats.totalInspecteurs);
    set("total-handicap", stats.totalHandicap);
    set("total-ecoles", stats.totalEcoles);
    set("total-eleves", stats.totalEleves);
    set("total-filles", stats.totalFilles);
    set("total-garcons", stats.totalGarcons);
    set("ecoles-publiques", stats.ecolesPubliques);
    set("ecoles-privees", stats.ecolesPrivees);
  }

  function renderSDSummaryTable(stats) {
    const container = document.getElementById("sd-summary-container");
    if (!container) return;

    if (Object.keys(stats.sdStats).length === 0) {
      container.innerHTML = '<div class="empty">Aucun Pool. Créez-en un dans la section "Pools".</div>';
      return;
    }

    let html = '<table class="data-table">';
    html += '<thead><tr>';
    html += '<th>Pool</th>';
    html += '<th>Responsable</th>';
    html += '<th>Écoles</th>';
    html += '<th>Classes</th>';
    html += '<th>Filles</th>';
    html += '<th>Garçons</th>';
    html += '<th><strong>Total élèves</strong></th>';
    html += '</tr></thead><tbody>';

    for (const poolId in stats.sdStats) {
      if (!stats.sdStats.hasOwnProperty(poolId)) continue;
      const s = stats.sdStats[poolId];
      html += '<tr>';
      html += '<td><strong>' + escape(s.nom) + '</strong></td>';
      html += '<td>' + escape(s.responsable || "-") + '</td>';
      html += '<td>' + fmt(s.ecoles) + '</td>';
      html += '<td>' + fmt(s.classes) + '</td>';
      html += '<td>' + fmt(s.filles) + ' (' + pct(s.filles, s.eleves) + ')</td>';
      html += '<td>' + fmt(s.garcons) + ' (' + pct(s.garcons, s.eleves) + ')</td>';
      html += '<td><strong>' + fmt(s.eleves) + '</strong></td>';
      html += '</tr>';
    }

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  function renderSDManagementTable(stats) {
    const container = document.getElementById("sd-management-container");
    if (!container) return;

    if (Object.keys(pools).length === 0) {
      container.innerHTML = '<div class="empty">Aucun Pool. Cliquez sur "Nouveau Pool" pour commencer.</div>';
      return;
    }

    let html = '<table class="data-table">';
    html += '<thead><tr>';
    html += '<th>Nom</th>';
    html += '<th>Responsable</th>';
    html += '<th>Email</th>';
    html += '<th>Écoles</th>';
    html += '<th>Statut</th>';
    html += '<th>Actions</th>';
    html += '</tr></thead><tbody>';

    for (const poolId in pools) {
      if (!pools.hasOwnProperty(poolId)) continue;
      const sd = pools[poolId];
      if (sd.statut === "supprime") continue;

      const s = stats.sdStats[poolId] || { ecoles: 0 };
      const statusBadge = sd.statut === "inactif" ? "badge-muted" : "badge-success";
      const statusText = sd.statut === "inactif" ? "Inactif" : "Actif";

      html += '<tr>';
      html += '<td><strong>' + escape(sd.nom) + '</strong></td>';
      html += '<td>' + escape(sd.responsable || "-") + '</td>';
      html += '<td>' + escape(sd.email || "-") + '</td>';
      html += '<td>' + fmt(s.ecoles) + '</td>';
      html += '<td><span class="badge ' + statusBadge + '">' + statusText + '</span></td>';
      html += '<td>';
      html += '  <div class="row-actions">';
      html += '    <button class="icon-btn" onclick="editSd(\'' + poolId + '\')" title="Modifier"><i class="fas fa-edit"></i></button>';
      html += '    <button class="icon-btn" onclick="resetSdPassword(\'' + escape(sd.email || '') + '\', \'' + escape(sd.nom) + '\')" title="Réinitialiser MDP"><i class="fas fa-key"></i></button>';
      html += '    <button class="icon-btn ' + (sd.statut === "inactif" ? "" : "warning") + '" onclick="toggleSd(\'' + poolId + '\', \'' + (sd.statut || "actif") + '\')" title="' + (sd.statut === "inactif" ? "Réactiver" : "Désactiver") + '">';
      html += '      <i class="fas ' + (sd.statut === "inactif" ? "fa-circle-play" : "fa-circle-pause") + '"></i>';
      html += '    </button>';
      html += '    <button class="icon-btn danger" onclick="deleteSd(\'' + poolId + '\', \'' + escape(sd.nom) + '\')" title="Supprimer"><i class="fas fa-trash"></i></button>';
      html += '  </div>';
      html += '</td>';
      html += '</tr>';
    }

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  // ==================== RAPPORTS (UI) ====================
  function renderReports(stats) {
    const container = document.getElementById("reports-container");
    if (!container) return;

    const d = getStatsDetaillees();

    const thStyle = 'border:1px solid #e5e7eb;padding:6px 8px;background:#f3f4f6;text-align:left;';
    const tdStyle = 'border:1px solid #e5e7eb;padding:6px 8px;text-align:left;';
    const sectionStyle = 'font-size:14px;font-weight:bold;background:#eef5fe;padding:6px 10px;border-left:4px solid #1762cb;margin:20px 0 10px;';

    let html = '';

    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">Cycle Maternelle</h3>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildMaternelleRows(d.statsMaternelle), thStyle, tdStyle);
    html += '</div>';

    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">Cycle Primaire</h3>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildPrimaireRows(d.statsPrimaire), thStyle, tdStyle);
    html += '</div>';

    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">CTEB (7ème & 8ème)</h3>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildCtebRows(d.statsCTEB), thStyle, tdStyle);
    html += '</div>';

    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">Cycle Long (1ère → 4ème Humanité)</h3>';
    html += buildReportTable(['Niveau','Option','Code','Filles','Garçons','<strong>Total</strong>'], buildCycleLongRows(d.statsCycleLong), thStyle, tdStyle);
    html += '</div>';

    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">Cycle Court (1ère → 3ème Humanité)</h3>';
    html += buildReportTable(['Niveau','Option','Code','Filles','Garçons','<strong>Total</strong>'], buildCycleCourtRows(d.statsCycleCourt), thStyle, tdStyle);
    html += '</div>';

    // Synthèse par Pool
    html += '<div style="margin-bottom:25px;"><h3 style="' + sectionStyle + '">Synthèse par Pool</h3>';
    html += buildReportTable(
      ['Pool','Écoles','Classes','Filles','Garçons','<strong>Total</strong>'],
      buildSDSummaryRows(stats),
      thStyle, tdStyle
    );
    html += '</div>';

    if (window.EKOL_CONV) {
      html += window.EKOL_CONV.sections({ ecoles: ecoles, classes: classes, effectifs: effectifs, pools: pools, scope: "ipp" }, {
        mode: "inline", thStyle: thStyle + "font-size:11px;", tdStyle: tdStyle + "font-size:11px;", sectionStyle: sectionStyle
      }).html;
    }
    container.innerHTML = html;
  }

  // ---- Helpers de construction de lignes (UI + PDF) ----
  function buildMaternelleRows(s) {
    const rows = [];
    const niveaux = ["1ère Maternelle", "2ème Maternelle", "3ème Maternelle"];
    for (let i = 1; i <= 3; i++) {
      const total = s[i] || 0;
      const filles = s.filles[i] || 0;
      const garcons = s.garcons[i] || 0;
      rows.push([
        niveaux[i-1],
        fmt(filles) + ' (' + pct(filles, total) + ')',
        fmt(garcons) + ' (' + pct(garcons, total) + ')',
        '<strong>' + fmt(total) + '</strong>'
      ]);
    }
    return rows;
  }
  function buildPrimaireRows(s) {
    const rows = [];
    const niveaux = ["1ère Primaire", "2ème Primaire", "3ème Primaire", "4ème Primaire", "5ème Primaire", "6ème Primaire"];
    for (let i = 1; i <= 6; i++) {
      const total = s[i] || 0;
      const filles = s.filles[i] || 0;
      const garcons = s.garcons[i] || 0;
      rows.push([
        niveaux[i-1],
        fmt(filles) + ' (' + pct(filles, total) + ')',
        fmt(garcons) + ' (' + pct(garcons, total) + ')',
        '<strong>' + fmt(total) + '</strong>'
      ]);
    }
    return rows;
  }
  function buildCtebRows(s) {
    const rows = [];
    const niveaux = [7, 8];
    for (let n = 0; n < niveaux.length; n++) {
      const niv = niveaux[n];
      const total = s[niv] || 0;
      const filles = s.filles[niv] || 0;
      const garcons = s.garcons[niv] || 0;
      rows.push([
        niv + 'ème',
        fmt(filles) + ' (' + pct(filles, total) + ')',
        fmt(garcons) + ' (' + pct(garcons, total) + ')',
        '<strong>' + fmt(total) + '</strong>'
      ]);
    }
    return rows;
  }
  function buildCycleLongRows(s) {
    const rows = [];
    for (let niveau = 1; niveau <= 4; niveau++) {
      if (s[niveau] && Object.keys(s[niveau]).length > 0) {
        for (const code in s[niveau]) {
          if (!s[niveau].hasOwnProperty(code)) continue;
          const data = s[niveau][code];
          const total = data.total || 0;
          const filles = data.filles || 0;
          const garcons = data.garcons || 0;
          rows.push([
            niveau + "ère Humanité",
            escape(data.optionLibelle || code),
            code,
            fmt(filles) + ' (' + pct(filles, total) + ')',
            fmt(garcons) + ' (' + pct(garcons, total) + ')',
            '<strong>' + fmt(total) + '</strong>'
          ]);
        }
      }
    }
    if (rows.length === 0) rows.push(['—','—','—','0','0','<strong>0</strong>']);
    return rows;
  }
  function buildCycleCourtRows(s) {
    const rows = [];
    for (let niveau = 1; niveau <= 3; niveau++) {
      if (s[niveau] && Object.keys(s[niveau]).length > 0) {
        for (const code in s[niveau]) {
          if (!s[niveau].hasOwnProperty(code)) continue;
          const data = s[niveau][code];
          const total = data.total || 0;
          const filles = data.filles || 0;
          const garcons = data.garcons || 0;
          rows.push([
            niveau + "ère Humanité",
            escape(data.optionLibelle || code),
            code,
            fmt(filles) + ' (' + pct(filles, total) + ')',
            fmt(garcons) + ' (' + pct(garcons, total) + ')',
            '<strong>' + fmt(total) + '</strong>'
          ]);
        }
      }
    }
    if (rows.length === 0) rows.push(['—','—','—','0','0','<strong>0</strong>']);
    return rows;
  }
  function buildSDSummaryRows(stats) {
    const rows = [];
    for (const poolId in stats.sdStats) {
      if (!stats.sdStats.hasOwnProperty(poolId)) continue;
      const s = stats.sdStats[poolId];
      rows.push([
        escape(s.nom),
        fmt(s.ecoles),
        fmt(s.classes),
        fmt(s.filles) + ' (' + pct(s.filles, s.eleves) + ')',
        fmt(s.garcons) + ' (' + pct(s.garcons, s.eleves) + ')',
        '<strong>' + fmt(s.eleves) + '</strong>'
      ]);
    }
    if (rows.length === 0) rows.push(['—','0','0','0','0','<strong>0</strong>']);
    return rows;
  }

  function buildReportTable(headers, rows, thStyle, tdStyle) {
    let html = '<table style="width:100%;border-collapse:collapse;margin-bottom:15px;font-size:12px;' + window.EKOLSTAT.PDF_TABLE_FIXED + '">';
    html += window.EKOLSTAT.pdfColgroup(headers);
    html += '<thead><tr>';
    for (let h = 0; h < headers.length; h++) html += '<th style="' + thStyle + '">' + headers[h] + '</th>';
    html += '</tr></thead><tbody>';
    for (let r = 0; r < rows.length; r++) {
      html += '<tr>';
      for (let c = 0; c < rows[r].length; c++) html += '<td style="' + tdStyle + '">' + rows[r][c] + '</td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    return html;
  }

  // ==================== EXPORT PDF (vrai PDF via html2pdf) ====================
  function buildPdfFilename() {
    const nomEntite = (currentProfile && currentProfile.nomEntite) ? currentProfile.nomEntite : "IPP";
    const slug = String(nomEntite)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase();
    const d = new Date();
    const pad = (n) => n < 10 ? "0" + n : "" + n;
    const date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    return "RAPPORT_STATISTIQUE_" + slug + "_" + date;
  }

  function exportToPdf() {
    if (!window.html2pdf) {
      // Module PDF chargé à la demande (≈900 Ko) puis relance de l'export
      EKOLSTAT.withLib("html2pdf", function () { exportToPdf(); });
      return;
    }

    toast("Préparation du rapport PDF...", "info");

    const nomEntite = (currentProfile && currentProfile.nomEntite) || "Inspection Principale Provinciale";
    const responsable = (currentProfile && currentProfile.responsable) || "Non spécifié";
    const now = new Date();
    const dateRapport = now.toLocaleDateString('fr-FR', { year: 'numeric', month: 'long', day: 'numeric' });
    const yyyy = now.getFullYear();
    const serial = generateSerialNumber();

    const stats = getStats();
    const d = getStatsDetaillees();

    const wrapper = document.createElement("div");
    wrapper.style.cssText = "font-family:'Satoshi','Urbanist',Arial,sans-serif;padding:20px;box-sizing:border-box;color:#111827;background:white;width:1040px;";

    const thStyle = 'border:1px solid #e5e7eb;padding:6px 8px;background:#f3f4f6;text-align:left;';
    const tdStyle = 'border:1px solid #e5e7eb;padding:6px 8px;text-align:left;';
    const sectionStyle = 'font-size:14px;font-weight:bold;background:#eef5fe;padding:6px 10px;border-left:4px solid #1762cb;margin:20px 0 10px;';

    let html = "";

    // En-tête officiel
    html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;padding-bottom:14px;border-bottom:2px solid #1762cb;">';
    html += '  <img src="../img/logo min backless.png" alt="RDC Ministère" style="height:120px;object-fit:contain;" />';
    html += '  <div style="text-align:center;flex:1;padding:0 20px;">';
    html += '    <div style="font-size:11px;font-weight:600;color:#374151;text-transform:uppercase;letter-spacing:0.5px;">REPUBLIQUE DEMOCRATIQUE DU CONGO</div>';
    html += '    <div style="font-size:10px;color:#374151;margin-top:2px;">MINISTERE DE L\'EDUCATION NATIONALE ET NOUVELLE CITOYENNETE</div>';
    html += '    <div style="font-size:14px;font-weight:bold;color:#124ea3;margin-top:6px;">' + escape(nomEntite).toUpperCase() + '</div>';
    html += '    <div style="font-size:12px;font-weight:600;color:#1762cb;margin-top:4px;">RAPPORT STATISTIQUE DES BULLETINS SCOLAIRES ' + yyyy + '-' + (yyyy + 1) + '</div>';
    html += '  </div>';
    html += '  <div style="width:80px;"></div>';
    html += '</div>';

    // Synthèse globale
    html += '<div style="' + sectionStyle + '">1. SYNTHÈSE GLOBALE</div>';
    html += '<table style="width:100%;border-collapse:collapse;margin-bottom:15px;font-size:12px;">';
    html += '<thead><tr>';
    html += '<th style="' + thStyle + '">Indicateur</th><th style="' + thStyle + '">Valeur</th>';
    html += '</tr></thead><tbody>';
    html += '<tr><td style="' + tdStyle + '">Pools</td><td style="' + tdStyle + '">' + fmt(stats.totalSD) + '</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Inspecteurs itinérants</td><td style="' + tdStyle + '">' + fmt(stats.totalInspecteurs) + '</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Écoles</td><td style="' + tdStyle + '">' + fmt(stats.totalEcoles) + '</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Classes</td><td style="' + tdStyle + '">' + fmt(stats.totalClasses) + '</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Total élèves</td><td style="' + tdStyle + '"><strong>' + fmt(stats.totalEleves) + '</strong></td></tr>';
    html += '<tr><td style="' + tdStyle + '">Filles</td><td style="' + tdStyle + '">' + fmt(stats.totalFilles) + ' (' + pct(stats.totalFilles, stats.totalEleves) + ')</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Garçons</td><td style="' + tdStyle + '">' + fmt(stats.totalGarcons) + ' (' + pct(stats.totalGarcons, stats.totalEleves) + ')</td></tr>';
    html += '<tr><td style="' + tdStyle + '">Élèves vivant avec un handicap</td><td style="' + tdStyle + '">' + fmt(stats.totalHandicap) + ' (' + pct(stats.totalHandicap, stats.totalEleves) + ')</td></tr>';
    html += '</tbody></table>';

    html += '<div style="' + sectionStyle + '">2. CYCLE MATERNELLE</div>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildMaternelleRows(d.statsMaternelle), thStyle, tdStyle);

    html += '<div style="' + sectionStyle + '">3. CYCLE PRIMAIRE</div>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildPrimaireRows(d.statsPrimaire), thStyle, tdStyle);

    html += '<div style="' + sectionStyle + '">4. CTEB (7ème & 8ème)</div>';
    html += buildReportTable(['Classe','Filles','Garçons','<strong>Total</strong>'], buildCtebRows(d.statsCTEB), thStyle, tdStyle);

    html += '<div style="' + sectionStyle + '">5. CYCLE LONG</div>';
    html += buildReportTable(['Niveau','Option','Code','Filles','Garçons','<strong>Total</strong>'], buildCycleLongRows(d.statsCycleLong), thStyle, tdStyle);

    html += '<div style="' + sectionStyle + '">6. CYCLE COURT</div>';
    html += buildReportTable(['Niveau','Option','Code','Filles','Garçons','<strong>Total</strong>'], buildCycleCourtRows(d.statsCycleCourt), thStyle, tdStyle);

    html += '<div style="' + sectionStyle + '">7. SYNTHÈSE PAR POOL</div>';
    html += buildReportTable(
      ['Pool','Écoles','Classes','Filles','Garçons','<strong>Total</strong>'],
      buildSDSummaryRows(stats),
      thStyle, tdStyle
    );

    if (window.EKOL_CONV) {
      html += window.EKOL_CONV.sections({ ecoles: ecoles, classes: classes, effectifs: effectifs, pools: pools, scope: "ipp" }, {
        mode: "inline", thStyle: thStyle + "font-size:10px;", tdStyle: tdStyle + "font-size:10px;", sectionStyle: sectionStyle, startNo: 8
      }).html;
    }

    // Pied de page officiel
    html += '<div style="margin-top:30px;padding-top:15px;border-top:2px solid #1762cb;display:flex;justify-content:space-between;align-items:flex-end;">';
    html += '  <div style="width:280px;text-align:center;">';
    html += '    <div style="font-size:11px;">Fait à Kinshasa, le ' + dateRapport + '</div>';
    html += '    <div style="margin-top:50px;border-top:1px solid #000;width:100%;"></div>';
    html += '    <div style="margin-top:6px;font-size:11px;">L\'Inspecteur Principal Provincial</div>';
    html += '    <div style="font-size:12px;font-weight:bold;">' + escape(responsable) + '</div>';
    html += '  </div>';
    html += '  <div style="text-align:center;font-size:9px;color:#6b7280;">';
    html += '    <div>' + serial + '</div>';
    html += '  </div>';
    html += '  <div style="width:140px;height:90px;border:1px dashed #9ca3af;display:flex;align-items:center;justify-content:center;color:#9ca3af;font-size:10px;">Sceau / Cachet</div>';
    html += '</div>';

    wrapper.innerHTML = html;

    const filename = buildPdfFilename() + ".pdf";

    const opt = {
      margin:       [10, 10, 10, 10],
      filename:     filename,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, useCORS: true, logging: false },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' },
      pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
    };

    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none;z-index:-9999;";
    wrapper.style.position = "relative";
    wrapper.style.left = "0";
    wrapper.style.top = "0";
    host.appendChild(wrapper);
    document.body.appendChild(host);

    setTimeout(() => {
      window.html2pdf().set(opt).from(wrapper).save().then(() => {
        if (host.parentNode) document.body.removeChild(host);
        toast("Rapport PDF généré : " + filename, "success");
      }).catch((err) => {
        if (host.parentNode) document.body.removeChild(host);
        console.error(err);
        toast("Erreur lors de la génération du PDF", "error");
      });
    }, 100);
  }

  // ==================== CHART ====================
  function renderEvolutionChart() {
    const ctx = document.getElementById("chart-evolution");
    if (!ctx || !window.Chart) return;

    if (evolutionChart) evolutionChart.destroy();

    const labels = [];
    const data = [];
    const now = new Date();

    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      labels.push(d.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" }));
      data.push(0);
    }

    for (const id in classes) {
      if (!classes.hasOwnProperty(id)) continue;
      const classe = classes[id];
      if (classe.statut === "supprime") continue;
      const eff = effectifs[id];
      if (!eff) continue;
      const last = eff.lastUpdate || 0;
      if (!last) continue;
      const total = (eff.nb_filles || 0) + (eff.nb_garcons || 0);
      const dEff = new Date(last);
      for (let i = 0; i < 12; i++) {
        const monthDate = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
        if (dEff.getFullYear() === monthDate.getFullYear() && dEff.getMonth() === monthDate.getMonth()) {
          data[i] += total;
          break;
        }
      }
    }

    evolutionChart = new Chart(ctx, {
      type: "line",
      data: {
        labels: labels,
        datasets: [{
          label: "Effectifs",
          data: data,
          borderColor: "#1762cb",
          backgroundColor: "rgba(23,98,203, 0.1)",
          fill: true,
          tension: 0.3,
          pointRadius: 4,
          pointBackgroundColor: "#1762cb"
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
        scales: { y: { beginAtZero: true, title: { display: true, text: "Nombre d'élèves" } } }
      }
    });
  }

  // ==================== POOL CRUD ====================
  function openSdModal(id = null) {
    const modal = document.getElementById("modal-sd");
    if (!modal) return;

    const poolIdInput = document.getElementById("sd-id");
    const nomInput = document.getElementById("sd-nom");
    const respInput = document.getElementById("sd-responsable");
    const emailInput = document.getElementById("sd-email");
    const passwordInput = document.getElementById("sd-password");
    const passwordField = document.getElementById("field-password");
    const modalTitle = document.getElementById("modal-sd-title");

    if (id && pools[id]) {
      const sd = pools[id];
      if (poolIdInput) poolIdInput.value = id;
      if (nomInput) nomInput.value = sd.nom || "";
      if (respInput) respInput.value = sd.responsable || "";
      if (emailInput) {
        emailInput.value = sd.email || "";
        emailInput.disabled = true;
      }
      if (passwordField) passwordField.style.display = "none";
      if (modalTitle) modalTitle.innerHTML = '<i class="fas fa-edit"></i> Modifier le Pool';
    } else {
      if (poolIdInput) poolIdInput.value = "";
      if (nomInput) nomInput.value = "";
      if (respInput) respInput.value = "";
      if (emailInput) {
        emailInput.value = "";
        emailInput.disabled = false;
      }
      if (passwordInput) passwordInput.value = generatePassword(10);
      if (passwordField) passwordField.style.display = "";
      if (modalTitle) modalTitle.innerHTML = '<i class="fas fa-plus-circle"></i> Nouveau Pool';
    }

    modal.classList.add("show");
    if (nomInput) nomInput.focus();
  }

  async function saveSd(e) {
    e.preventDefault();

    const id = document.getElementById("sd-id").value;
    const nom = document.getElementById("sd-nom").value.trim();
    const responsable = document.getElementById("sd-responsable").value.trim();
    const email = document.getElementById("sd-email").value.trim();
    const password = document.getElementById("sd-password").value;

    if (!nom || !email) {
      toast("Le nom et l'email sont obligatoires", "error");
      return;
    }

    try {
      if (id) {
        await db.ref("pools/" + id).update({
          nom: nom,
          responsable: responsable,
          updatedAt: firebase.database.ServerValue.TIMESTAMP
        });
        toast("Pool mis à jour", "success");
      } else {
        const secAuth = getSecondaryAuth();
        const cred = await secAuth.createUserWithEmailAndPassword(email, password);
        const newUid = cred.user.uid;

        const sdData = {
          nom: nom,
          responsable: responsable,
          email: email,
          ippId: currentIppId,
          statut: "actif",
          createdAt: firebase.database.ServerValue.TIMESTAMP
        };

        await db.ref("pools/" + newUid).set(sdData);
        await db.ref("utilisateurs/" + newUid).set({
          role: "pool",
          nomEntite: nom,
          responsable: responsable,
          entiteId: newUid,
          poolId: newUid,
          ippId: currentIppId,
          email: email,
          createdAt: firebase.database.ServerValue.TIMESTAMP
        });

        await secAuth.signOut();

        toast('Pool "' + nom + '" créé. Mot de passe : ' + password, "success");
      }

      document.getElementById("modal-sd").classList.remove("show");

    } catch (error) {
      console.error(error);
      toast("Erreur : " + error.message, "error");
    }
  }

  // ==================== IMPORT EXCEL DES POOLS ====================
  // Colonnes : Nom | Code | Responsable
  // Chaque ligne crée un compte : <nom>@gmail.com / 111111
  function openSdImport() {
    if (!window.EKOLSTAT || !window.EKOLSTAT.openImportModal) {
      toast("Module d'import indisponible", "error");
      return;
    }
    window.EKOLSTAT.openImportModal({
      entityLabel: "Pool",
      entityLabelPlural: "Pools",
      node: "pools",
      db: db,
      getSecondaryAuth: getSecondaryAuth,
      templateFile: "modele-import-pools.xlsx",
      templateExamples: [
        ["Pool Gombe", "POOL-001", "Jean Mukendi"],
        ["Pool Limete", "POOL-002", "Marie Kabeya"]
      ],
      columns: [
        { key: "nom", header: "Nom", required: true,
          aliases: ["nom", "nom de l'entite", "nom entite", "entite", "designation", "denomination",
                    "nom du pool", "nom pool", "nom sous division", "pool", "sous division"] },
        { key: "code", header: "Code",
          aliases: ["code", "code entite", "code de l'entite", "code pool", "code sous division", "matricule"] },
        { key: "responsable", header: "Responsable",
          aliases: ["responsable", "nom du responsable", "chef", "directeur"] }
      ],
      getExisting: function() {
        return Object.keys(pools).map(function(k) { return pools[k]; });
      },
      entityData: function(v) {
        return { nom: v.nom, code: v.code, responsable: v.responsable, ippId: currentIppId };
      },
      userData: function(v, uid) {
        return {
          role: "pool",
          nomEntite: v.nom,
          code: v.code,
          responsable: v.responsable,
          entiteId: uid,
          poolId: uid,
          ippId: currentIppId
        };
      }
    });
  }

  async function resetSdPassword(email, nom) {
    if (!email) { toast("Ce Pool n'a pas d'email", "error"); return; }
    const ok = await confirmDialog("Réinitialiser le mot de passe", "Envoyer un email à " + email + " ?");
    if (!ok) return;
    try {
      await auth.sendPasswordResetEmail(email);
      toast("Email envoyé à " + email, "success");
    } catch (err) { toast(err.message, "error"); }
  }

  async function toggleSd(id, currentStatut) {
    const sd = pools[id];
    if (!sd) return;

    const willInactivate = currentStatut !== "inactif";
    const ok = await confirmDialog(
      willInactivate ? "Désactiver ce Pool ?" : "Réactiver ce Pool ?",
      willInactivate
        ? 'Le Pool "' + sd.nom + '" sera marqué inactif.'
        : 'Le Pool "' + sd.nom + '" redeviendra actif.'
    );
    if (!ok) return;

    try {
      await db.ref("pools/" + id + "/statut").set(willInactivate ? "inactif" : "actif");
      toast(willInactivate ? "Pool désactivé" : "Pool réactivé", "success");
    } catch (err) {
      toast("Erreur : " + err.message, "error");
    }
  }

  async function deleteSd(id, nom) {
    const ok = await confirmDialog(
      "⚠️ Supprimer définitivement ?",
      'Le Pool "' + nom + '" sera marqué supprimé. Action IRRÉVERSIBLE.'
    );
    if (!ok) return;

    try {
      await db.ref("pools/" + id + "/statut").set("supprime");
      toast('Pool "' + nom + '" supprimé', "success");
    } catch (err) {
      toast("Erreur : " + err.message, "error");
    }
  }

  // Exposer pour onclick
  window.editSd = openSdModal;
  window.toggleSd = toggleSd;
  window.deleteSd = deleteSd;
  window.resetSdPassword = resetSdPassword;

  // ==================== HELPERS ====================
  function escape(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function confirmDialog(title, message) {
    return new Promise((resolve) => {
      const modal = document.getElementById("modal-confirm");
      if (!modal) { resolve(false); return; }

      const confirmTitle = document.getElementById("confirm-title");
      const confirmMessage = document.getElementById("confirm-message");
      const okBtn = document.getElementById("confirm-ok");

      if (confirmTitle) confirmTitle.innerHTML = '<i class="fas fa-circle-question"></i> ' + escape(title);
      if (confirmMessage) confirmMessage.textContent = message;

      const onOk = function() { cleanup(); resolve(true); };
      const onCancel = function() { cleanup(); resolve(false); };

      function cleanup() {
        modal.classList.remove("show");
        if (okBtn) okBtn.removeEventListener("click", onOk);
        const closeButtons = modal.querySelectorAll("[data-close-modal]");
        closeButtons.forEach(btn => btn.removeEventListener("click", onCancel));
      }

      if (okBtn) okBtn.addEventListener("click", onOk);
      const closeButtons = modal.querySelectorAll("[data-close-modal]");
      closeButtons.forEach(btn => btn.addEventListener("click", onCancel));
      modal.classList.add("show");
    });
  }

  function toast(msg, type) {
    const toastEl = document.getElementById("toast");
    const toastMsg = document.getElementById("toast-msg");
    if (!toastEl) return;
    if (toastMsg) toastMsg.textContent = msg;
    toastEl.className = "toast " + (type || "info");
    toastEl.classList.remove("hidden");
    setTimeout(() => toastEl.classList.add("hidden"), 3000);
  }
})();
