/* Jobi – veřejný web. Skript je záměrně malý: stránka funguje i bez něj
   (menu na mobilu a přepínač ceny jsou jediné věci, které ho potřebují). */
(function () {
  "use strict";

  // ---- Mobilní menu ----
  var header = document.getElementById("site-header");
  var toggle = document.getElementById("nav-toggle");
  if (header && toggle) {
    toggle.addEventListener("click", function () {
      var open = header.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Zavřít menu" : "Otevřít menu");
    });
    header.querySelectorAll(".nav-links a").forEach(function (a) {
      a.addEventListener("click", function () {
        header.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  // ---- Ceník: měsíčně / ročně ----
  var tlacitka = document.querySelectorAll(".billing-toggle button");
  if (tlacitka.length) {
    var texty = document.querySelectorAll("[data-m][data-y]");
    tlacitka.forEach(function (b) {
      b.addEventListener("click", function () {
        var rocne = b.getAttribute("data-period") === "yearly";
        tlacitka.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        texty.forEach(function (el) {
          var t = el.getAttribute(rocne ? "data-y" : "data-m");
          el.innerHTML = t === "" ? "&nbsp;" : t;
        });
      });
    });
  }

  var GITHUB_RELEASE = "https://api.github.com/repos/alexpapillier-lab/jobi/releases/latest";

  // ---- Stáhnout Jobi nebo JobiDocs DMG z GitHub ----
  var downloadLoading = document.getElementById("download-loading");
  var downloadMsgEl = document.getElementById("download-msg");

  var NAZEV_OS = { mac: "macOS" };
  var NAZEV_APP = { jobi: "Jobi", jobidocs: "JobiDocs" };

  /* Tlačítko dřív při nenalezeném instalátoru mlčky otevřelo GitHub a člověk
     tam koukal na stránku vydání bez souboru, který hledal. Radši to řekneme
     rovnou a nabídneme cestu dál. */
  function ukazZpravu(html) {
    if (!downloadMsgEl) return;
    downloadMsgEl.innerHTML = html;
    downloadMsgEl.hidden = false;
  }

  function skryjZpravu() {
    if (!downloadMsgEl) return;
    downloadMsgEl.hidden = true;
    downloadMsgEl.innerHTML = "";
  }

  function zpravaChybiVydani(which, os) {
    ukazZpravu(
      "<strong>" + NAZEV_APP[which] + " pro " + NAZEV_OS[os] + " zatím není vydaný.</strong> " +
      "V posledním vydání na GitHubu instalátor pro tenhle systém není. " +
      "Napište na <a href=\"mailto:info@appjobi.com?subject=Instal%C3%A1tor%20" + NAZEV_APP[which] + "%20pro%20" + NAZEV_OS[os] + "\">info@appjobi.com</a> " +
      "a dáme vědět, jakmile bude, nebo se podívejte na " +
      "<a href=\"https://github.com/alexpapillier-lab/jobi/releases/latest\" target=\"_blank\" rel=\"noopener\">stránku vydání</a>."
    );
  }

  function zpravaNedostupnyGitHub() {
    ukazZpravu(
      "<strong>Nepodařilo se zjistit poslední vydání.</strong> " +
      "Zkuste to za chvíli znovu, nebo otevřete " +
      "<a href=\"https://github.com/alexpapillier-lab/jobi/releases/latest\" target=\"_blank\" rel=\"noopener\">stránku vydání na GitHubu</a>."
    );
  }

  function triggerDownload(url, filename) {
    var a = document.createElement("a");
    a.href = url;
    a.download = filename || "";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /* Najde v assetech release instalátor pro macOS. Pro Windows zatím nevydáváme. */
  function findAsset(assets, which) {
    var ext = ".dmg";
    return assets.find(function (a) {
      var n = (a.name || "").toLowerCase();
      if (!n.endsWith(ext)) return false;
      var isDocs = n.indexOf("jobidocs") !== -1;
      return which === "jobidocs" ? isDocs : (n.indexOf("jobi") === 0 && !isDocs);
    });
  }

  function fetchReleaseAndDownload(which, btn) {
    if (!btn) return;
    btn.disabled = true;
    skryjZpravu();
    if (downloadLoading) downloadLoading.hidden = false;
    var os = "mac";
    fetch(GITHUB_RELEASE)
      .then(function (r) {
        if (!r.ok) throw new Error("GitHub odpověděl " + r.status);
        return r.json();
      })
      .then(function (data) {
        var assets = data.assets || [];
        var file = findAsset(assets, which);
        if (file && file.browser_download_url) {
          triggerDownload(file.browser_download_url, file.name);
        } else {
          zpravaChybiVydani(which, os);
        }
      })
      .catch(function () {
        zpravaNedostupnyGitHub();
      })
      .finally(function () {
        btn.disabled = false;
        if (downloadLoading) downloadLoading.hidden = true;
      });
  }

  var jobiBtn = document.getElementById("download-jobi-btn");
  var jobidocsBtn = document.getElementById("download-jobidocs-btn");
  if (jobiBtn) {
    jobiBtn.addEventListener("click", function () { fetchReleaseAndDownload("jobi", jobiBtn); });
  }
  if (jobidocsBtn) {
    jobidocsBtn.addEventListener("click", function () { fetchReleaseAndDownload("jobidocs", jobidocsBtn); });
  }
})();
