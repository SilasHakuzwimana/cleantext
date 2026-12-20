/*
 * Theme switch: System → Light → Dark. Loaded in <head> (not deferred) so the
 * saved choice applies before the page is drawn, without a flash.
 * The choice is stored only in this browser (localStorage "ct-theme").
 */
(function () {
  var KEY = "ct-theme";
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* storage blocked: follow the system */ }
  if (saved === "light" || saved === "dark") root.setAttribute("data-theme", saved);

  var ORDER = ["system", "light", "dark"];
  function current() { return root.getAttribute("data-theme") || "system"; }

  document.addEventListener("DOMContentLoaded", function () {
    var btn = document.getElementById("themeBtn");
    if (!btn) return;
    function show() {
      var mode = current();
      btn.setAttribute("data-mode", mode);
      var label = btn.getAttribute("data-label-" + mode) || mode;
      btn.setAttribute("aria-label", label);
      btn.title = label;
    }
    btn.addEventListener("click", function () {
      var next = ORDER[(ORDER.indexOf(current()) + 1) % ORDER.length];
      if (next === "system") root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", next);
      try {
        if (next === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, next);
      } catch (e) { /* the choice lasts until the page is closed */ }
      show();
    });
    show();
  });
})();
