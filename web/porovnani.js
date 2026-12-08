/* Porovnání tarifů na mobilu: výběr dvou tarifů a „Jen rozdíly“ mezi nimi.
   Bez JS se ukážou všechny tři sloupce. HTML generuje scripts/web/porovnani.ts. */
(function () {
  "use strict";
  var pt = document.getElementById("porovnani");
  if (!pt) return;
  var a = pt.querySelector('select[data-pt="a"]');
  var b = pt.querySelector('select[data-pt="b"]');
  var par = pt.querySelector(".pt-par");
  if (!a || !b || !par) return;
  par.hidden = false;

  function obnov(zmenil) {
    // Stejný tarif dvakrát nedává smysl – druhý výběr se posune na jiný.
    if (a.value === b.value) {
      var jiny = zmenil === a ? b : a;
      var moznosti = Array.prototype.map.call(jiny.options, function (o) { return o.value; });
      jiny.value = moznosti.filter(function (v) { return v !== zmenil.value; })[0];
    }
    pt.setAttribute("data-par", a.value + " " + b.value);
    pt.querySelectorAll("tbody").forEach(function (tb) {
      var vse = true;
      tb.querySelectorAll("tr").forEach(function (tr) {
        var ca = tr.querySelector('td[data-tarif="' + a.value + '"]');
        var cb = tr.querySelector('td[data-tarif="' + b.value + '"]');
        if (!ca || !cb) return;
        var stejne = ca.getAttribute("data-v") === cb.getAttribute("data-v");
        tr.toggleAttribute("data-stejne-par", stejne);
        if (!stejne) vse = false;
      });
      tb.toggleAttribute("data-stejne-par", vse);
    });
  }
  a.addEventListener("change", function () { obnov(a); });
  b.addEventListener("change", function () { obnov(b); });
  obnov(b);
})();
