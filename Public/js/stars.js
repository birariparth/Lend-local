/* Shared star widgets: LLStars.createInput() and LLStars.readOnly() */
(function () {
  var STAR_PATH = "M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z";

  var css = `
    .ll-star-input { display: inline-flex; gap: 6px; }
    .ll-star-input button {
      background: none; border: 0; padding: 2px; margin: 0; width: auto;
      cursor: pointer; line-height: 0; border-radius: 8px;
    }
    .ll-star-input button:focus-visible { outline: 2px solid #2563EB; outline-offset: 2px; }
    .ll-star-input svg {
      width: 36px; height: 36px;
      fill: #FFFFFF; stroke: #CBD5E1; stroke-width: 1.4; stroke-linejoin: round;
      transition: transform .22s cubic-bezier(.34, 1.56, .64, 1), fill .15s ease, stroke .15s ease, filter .22s ease;
      transition-delay: calc(var(--i) * 28ms);
    }
    .ll-star-input button.on svg { fill: #FBBF24; stroke: #F59E0B; }
    .ll-star-input button.lift svg {
      transform: translateY(-6px) scale(1.15);
      filter: drop-shadow(0 8px 6px rgba(245, 158, 11, .35));
    }
    @media (prefers-reduced-motion: reduce) {
      .ll-star-input svg { transition: none; }
      .ll-star-input button.lift svg { transform: none; }
    }

    .ll-stars-ro {
      position: relative; display: inline-block; vertical-align: middle;
      font-size: 15px; line-height: 1; letter-spacing: 2px; color: #E2E8F0;
    }
    .ll-stars-ro::before { content: "\\2605\\2605\\2605\\2605\\2605"; }
    .ll-stars-ro > span {
      position: absolute; left: 0; top: 0; width: var(--pct);
      overflow: hidden; white-space: nowrap; color: #FBBF24;
    }
    .ll-stars-ro > span::before { content: "\\2605\\2605\\2605\\2605\\2605"; }
    .ll-stars-num { font-size: 12px; color: #64748B; margin-left: 4px; vertical-align: middle; }
    .ll-stars-empty { font-size: 12px; color: #94A3B8; }
  `;

  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // Clickable 5-star selector. Options: { value, onChange(n), onPreview(n) }
  function createInput(container, options) {
    options = options || {};
    var selected = options.value || 0;
    var buttons = [];

    container.classList.add("ll-star-input");
    container.setAttribute("role", "radiogroup");
    container.innerHTML = "";

    function paint(n, lift) {
      buttons.forEach(function (b, idx) {
        var on = idx < n;
        b.classList.toggle("on", on);
        b.classList.toggle("lift", on && lift);
        b.setAttribute("aria-checked", String(idx + 1 === selected));
        b.tabIndex = (selected ? idx + 1 === selected : idx === 0) ? 0 : -1;
      });
      if (options.onPreview) options.onPreview(n);
    }

    function select(n) {
      selected = n;
      paint(n, false);
      if (options.onChange) options.onChange(n);
    }

    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-label", n + (n === 1 ? " star" : " stars"));
        btn.style.setProperty("--i", n - 1);
        btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + STAR_PATH + '"/></svg>';

        btn.addEventListener("mouseenter", function () { paint(n, true); });
        btn.addEventListener("click", function () { select(n); });
        btn.addEventListener("keydown", function (e) {
          var next = null;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(5, (selected || 0) + 1);
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(1, (selected || 1) - 1);
          if (next !== null) {
            e.preventDefault();
            select(next);
            buttons[next - 1].focus();
          }
        });

        container.appendChild(btn);
        buttons.push(btn);
      })(i);
    }

    container.addEventListener("mouseleave", function () { paint(selected, false); });
    paint(selected, false);

    return {
      getValue: function () { return selected; },
      setValue: function (v) { selected = v; paint(v, false); }
    };
  }

  // Read-only stars for averages, partly filled (e.g. 4.3 out of 5)
  function readOnly(avg, count) {
    var n = Number(avg);
    var c = Number(count);
    if (!c || isNaN(n)) return '<span class="ll-stars-empty">No ratings yet</span>';
    var pct = Math.max(0, Math.min(100, (n / 5) * 100));
    return '<span class="ll-stars-ro" style="--pct:' + pct + '%" role="img" aria-label="Rated ' +
      n.toFixed(1) + ' out of 5"><span></span></span>' +
      '<span class="ll-stars-num">' + n.toFixed(1) + ' (' + c + ')</span>';
  }

  window.LLStars = { createInput: createInput, readOnly: readOnly };
})();