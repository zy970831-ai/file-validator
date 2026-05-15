(() => {
  const $ = id => document.getElementById(id);

  // ── file inputs ──────────────────────────────────────────────────────────
  let fileA = null, fileB = null;

  function setupZone(zoneId, inputId, nameId, slot) {
    const zone  = $(zoneId);
    const input = $(inputId);
    const label = $(nameId);

    zone.addEventListener("click", () => input.click());

    input.addEventListener("change", () => {
      const f = input.files[0];
      if (!f) return;
      slot === "a" ? (fileA = f) : (fileB = f);
      label.textContent = f.name;
      zone.classList.add("has-file");
      checkReady();
    });

    zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("drag-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
    zone.addEventListener("drop", e => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const f = e.dataTransfer.files[0];
      if (!f) return;
      slot === "a" ? (fileA = f) : (fileB = f);
      label.textContent = f.name;
      zone.classList.add("has-file");
      checkReady();
    });
  }

  setupZone("zone-a", "file-a", "name-a", "a");
  setupZone("zone-b", "file-b", "name-b", "b");

  function checkReady() {
    $("compare-btn").disabled = !(fileA && fileB);
  }

  // ── comparison state ─────────────────────────────────────────────────────
  let resultData = null;
  let activeSheet = null;

  // ── compare button ───────────────────────────────────────────────────────
  $("compare-btn").addEventListener("click", async () => {
    const form = new FormData();
    form.append("file_a", fileA);
    form.append("file_b", fileB);

    $("results").classList.add("hidden");
    $("spinner").classList.remove("hidden");
    $("compare-btn").disabled = true;

    try {
      const res = await fetch("/compare", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json();
        alert("Error: " + (err.detail || res.statusText));
        return;
      }
      resultData = await res.json();
      renderResults();
    } catch (e) {
      alert("Request failed: " + e.message);
    } finally {
      $("spinner").classList.add("hidden");
      $("compare-btn").disabled = false;
    }
  });

  // ── filters ───────────────────────────────────────────────────────────────
  ["show-match", "show-diff", "show-missing"].forEach(id => {
    $(id).addEventListener("change", renderGrid);
  });
  $("search-box").addEventListener("input", renderGrid);

  // ── render ────────────────────────────────────────────────────────────────
  function renderResults() {
    const { summary, sheets } = resultData;

    // summary bar
    $("summary-bar").innerHTML = `
      <div class="stat-chip total">Total cells: ${summary.total}</div>
      <div class="stat-chip match">Match: ${summary.match}</div>
      <div class="stat-chip diff">Different: ${summary.diff}</div>
      <div class="stat-chip missing">Missing: ${summary.missing}</div>
    `;

    // sheet tabs
    const tabsEl = $("sheet-tabs");
    tabsEl.innerHTML = "";
    const sheetNames = Object.keys(sheets);
    sheetNames.forEach(name => {
      const s = sheets[name];
      const btn = document.createElement("button");
      btn.className = "tab" + (s.summary && s.summary.diff > 0 ? " has-diff" : "");
      btn.textContent = name + (s.status === "missing" ? " ⚠" : "");
      btn.dataset.sheet = name;
      btn.addEventListener("click", () => {
        activeSheet = name;
        document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
        btn.classList.add("active");
        renderGrid();
      });
      tabsEl.appendChild(btn);
    });

    activeSheet = sheetNames[0];
    tabsEl.querySelector(".tab")?.classList.add("active");

    $("results").classList.remove("hidden");
    renderGrid();
  }

  function renderGrid() {
    if (!resultData || !activeSheet) return;

    const sheetData = resultData.sheets[activeSheet];
    const cells = sheetData.cells || [];

    const showMatch   = $("show-match").checked;
    const showDiff    = $("show-diff").checked;
    const showMissing = $("show-missing").checked;
    const query       = $("search-box").value.trim().toLowerCase();

    // build row→col→cell map
    const rowMap = new Map();
    let maxCol = 0;
    cells.forEach(cell => {
      if (!rowMap.has(cell.row)) rowMap.set(cell.row, new Map());
      rowMap.get(cell.row).set(cell.col, cell);
      if (cell.col > maxCol) maxCol = cell.col;
    });

    const rows = [...rowMap.keys()].sort((a, b) => a - b);

    // header
    const head = $("grid-head");
    const colLabels = Array.from({ length: maxCol + 1 }, (_, i) => colName(i));
    head.innerHTML = `<tr>
      <th></th>
      ${colLabels.map(l => `<th>${l}</th><th></th>`).join("")}
    </tr>
    <tr>
      <th>Row</th>
      ${colLabels.map(() => `<th>File A</th><th>File B</th>`).join("")}
    </tr>`;

    const body = $("grid-body");
    body.innerHTML = "";

    rows.forEach(r => {
      const colMap = rowMap.get(r);
      // check if any cell in this row passes filters
      const rowCells = [...colMap.values()];
      const rowVisible = rowCells.some(c => cellVisible(c, showMatch, showDiff, showMissing, query));
      if (!rowVisible) return;

      // determine dominant status for row colour
      const statuses = rowCells.map(c => c.status);
      const rowStatus = statuses.includes("diff") ? "diff"
        : statuses.includes("missing") ? "missing"
        : "match";

      const tr = document.createElement("tr");
      tr.className = rowStatus;

      let html = `<td class="row-hdr">${r + 1}</td>`;
      for (let c = 0; c <= maxCol; c++) {
        const cell = colMap.get(c) || { val_a: "", val_b: "", status: "match" };
        const visible = cellVisible(cell, showMatch, showDiff, showMissing, query);

        if (cell.status === "diff") {
          html += visible
            ? `<td><span class="changed">${esc(cell.val_a)}</span></td><td><span class="changed">${esc(cell.val_b)}</span></td>`
            : `<td></td><td></td>`;
        } else {
          html += visible
            ? `<td>${esc(cell.val_a)}</td><td>${esc(cell.val_b)}</td>`
            : `<td></td><td></td>`;
        }
      }

      tr.innerHTML = html;
      body.appendChild(tr);
    });

    if (body.children.length === 0) {
      body.innerHTML = `<tr><td colspan="999" style="text-align:center;padding:24px;color:#aaa">No rows match the current filters.</td></tr>`;
    }
  }

  function cellVisible(cell, showMatch, showDiff, showMissing, query) {
    const statusOk = (cell.status === "match" && showMatch)
      || (cell.status === "diff" && showDiff)
      || (cell.status === "missing" && showMissing);
    if (!statusOk) return false;
    if (!query) return true;
    return cell.val_a.toLowerCase().includes(query) || cell.val_b.toLowerCase().includes(query);
  }

  function colName(n) {
    let s = "";
    while (n >= 0) {
      s = String.fromCharCode(65 + (n % 26)) + s;
      n = Math.floor(n / 26) - 1;
    }
    return s;
  }

  function esc(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
})();
