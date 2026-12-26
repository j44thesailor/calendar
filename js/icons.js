(function () {
  "use strict";
  const Cal = (window.Cal = window.Cal || {});
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Compact [x, y, w, h] integer pixel-art rectangles on a 16x16 crispEdges grid.
  const ICONS = {
    "menu": [
      [2, 3, 12, 2],
      [2, 7, 12, 2],
      [2, 11, 12, 2]
    ],
    "chevron-left": [
      [9, 3, 2, 1],
      [8, 4, 2, 1],
      [7, 5, 2, 1],
      [6, 6, 2, 1],
      [5, 7, 2, 2],
      [6, 9, 2, 1],
      [7, 10, 2, 1],
      [8, 11, 2, 1],
      [9, 12, 2, 1]
    ],
    "chevron-right": [
      [5, 3, 2, 1],
      [6, 4, 2, 1],
      [7, 5, 2, 1],
      [8, 6, 2, 1],
      [9, 7, 2, 2],
      [8, 9, 2, 1],
      [7, 10, 2, 1],
      [6, 11, 2, 1],
      [5, 12, 2, 1]
    ],
    "chevron-down": [
      [3, 5, 1, 2],
      [4, 6, 1, 2],
      [5, 7, 1, 2],
      [6, 8, 1, 2],
      [7, 9, 2, 2],
      [9, 8, 1, 2],
      [10, 7, 1, 2],
      [11, 6, 1, 2],
      [12, 5, 1, 2]
    ],
    "plus": [
      [7, 3, 2, 10],
      [3, 7, 4, 2],
      [9, 7, 4, 2]
    ],
    "minus": [
      [3, 7, 10, 2]
    ],
    "search": [
      [4, 2, 5, 1],
      [3, 3, 2, 1],
      [8, 3, 2, 1],
      [2, 4, 2, 5],
      [9, 4, 2, 5],
      [3, 9, 2, 1],
      [8, 9, 2, 1],
      [4, 10, 5, 1],
      [10, 10, 2, 2],
      [11, 11, 2, 2],
      [12, 12, 2, 2]
    ],
    "sun": [
      [6, 5, 4, 1],
      [5, 6, 6, 4],
      [6, 10, 4, 1],
      [7, 2, 2, 2],
      [7, 12, 2, 2],
      [2, 7, 2, 2],
      [12, 7, 2, 2],
      [3, 3, 2, 2],
      [11, 3, 2, 2],
      [3, 11, 2, 2],
      [11, 11, 2, 2]
    ],
    "moon": [
      [7, 2, 4, 1],
      [11, 3, 1, 1],
      [4, 3, 4, 1],
      [3, 4, 3, 1],
      [3, 5, 2, 1],
      [2, 6, 2, 4],
      [3, 10, 2, 1],
      [3, 11, 3, 1],
      [11, 11, 2, 1],
      [4, 12, 8, 1],
      [6, 13, 5, 1]
    ],
    "keyboard": [
      [1, 4, 14, 1],
      [1, 12, 14, 1],
      [1, 5, 1, 7],
      [14, 5, 1, 7],
      [3, 6, 1, 1],
      [5, 6, 1, 1],
      [7, 6, 1, 1],
      [9, 6, 1, 1],
      [11, 6, 2, 1],
      [3, 8, 2, 1],
      [6, 8, 1, 1],
      [8, 8, 1, 1],
      [10, 8, 1, 1],
      [12, 8, 1, 1],
      [3, 10, 1, 1],
      [5, 10, 6, 1],
      [12, 10, 1, 1]
    ],
    "spark": [
      [6, 3, 1, 11],
      [1, 8, 11, 1],
      [5, 5, 3, 7],
      [4, 7, 5, 3],
      [12, 2, 1, 3],
      [11, 3, 3, 1]
    ],
    "settings": [
      [7, 1, 2, 2],
      [7, 13, 2, 2],
      [1, 7, 2, 2],
      [13, 7, 2, 2],
      [3, 3, 2, 2],
      [11, 3, 2, 2],
      [3, 11, 2, 2],
      [11, 11, 2, 2],
      [5, 3, 6, 2],
      [5, 11, 6, 2],
      [3, 5, 2, 6],
      [11, 5, 2, 6],
      [5, 5, 1, 1],
      [10, 5, 1, 1],
      [5, 10, 1, 1],
      [10, 10, 1, 1]
    ],
    "mic": [
      [6, 2, 4, 1],
      [5, 3, 6, 5],
      [6, 8, 4, 1],
      [3, 6, 1, 4],
      [12, 6, 1, 4],
      [4, 10, 8, 1],
      [7, 11, 2, 2],
      [4, 13, 8, 1]
    ],
    "image": [
      [1, 2, 14, 1],
      [1, 13, 14, 1],
      [1, 3, 1, 10],
      [14, 3, 1, 10],
      [4, 5, 2, 2],
      [9, 7, 2, 1],
      [8, 8, 4, 1],
      [4, 9, 2, 1],
      [7, 9, 6, 1],
      [3, 10, 10, 2]
    ],
    "focus": [
      [2, 2, 4, 2],
      [2, 4, 2, 2],
      [10, 2, 4, 2],
      [12, 4, 2, 2],
      [2, 10, 2, 2],
      [2, 12, 4, 2],
      [12, 10, 2, 2],
      [10, 12, 4, 2],
      [7, 7, 2, 2]
    ],
    "volume": [
      [2, 6, 3, 4],
      [5, 5, 1, 6],
      [6, 4, 1, 8],
      [7, 3, 2, 10],
      [10, 6, 1, 4],
      [11, 4, 1, 1],
      [12, 5, 1, 6],
      [11, 11, 1, 1]
    ],
    "volume-mute": [
      [1, 6, 3, 4],
      [4, 5, 1, 6],
      [5, 4, 1, 8],
      [6, 3, 2, 10],
      [9, 5, 2, 1],
      [13, 5, 2, 1],
      [10, 6, 2, 1],
      [12, 6, 2, 1],
      [11, 7, 2, 2],
      [10, 9, 2, 1],
      [12, 9, 2, 1],
      [9, 10, 2, 1],
      [13, 10, 2, 1]
    ],
    "check": [
      [2, 8, 2, 2],
      [3, 9, 2, 2],
      [4, 10, 2, 2],
      [5, 11, 2, 2],
      [6, 10, 2, 2],
      [7, 9, 2, 2],
      [8, 8, 2, 2],
      [9, 7, 2, 2],
      [10, 6, 2, 2],
      [11, 5, 2, 2],
      [12, 4, 2, 2]
    ],
    "flame": [
      [8, 1, 1, 1],
      [7, 2, 2, 1],
      [6, 3, 3, 1],
      [5, 4, 5, 1],
      [4, 5, 7, 1],
      [11, 5, 1, 2],
      [4, 6, 8, 1],
      [3, 7, 10, 1],
      [3, 8, 4, 1],
      [9, 8, 4, 1],
      [3, 9, 3, 1],
      [10, 9, 3, 1],
      [3, 10, 3, 1],
      [7, 10, 2, 3],
      [10, 10, 3, 1],
      [3, 11, 3, 1],
      [10, 11, 3, 1],
      [4, 12, 3, 1],
      [9, 12, 3, 1],
      [5, 13, 6, 1],
      [6, 14, 4, 1]
    ],
    "trash": [
      [6, 2, 4, 1],
      [3, 3, 10, 2],
      [4, 6, 1, 7],
      [11, 6, 1, 7],
      [6, 7, 1, 5],
      [9, 7, 1, 5],
      [4, 13, 8, 1]
    ],
    "edit": [
      [12, 2, 2, 2],
      [11, 3, 2, 2],
      [9, 5, 2, 2],
      [8, 6, 2, 2],
      [7, 7, 2, 2],
      [6, 8, 2, 2],
      [5, 9, 2, 2],
      [4, 10, 2, 2],
      [3, 11, 2, 2],
      [2, 12, 2, 2]
    ],
    "close": [
      [3, 3, 2, 2],
      [11, 3, 2, 2],
      [4, 4, 2, 2],
      [10, 4, 2, 2],
      [5, 5, 2, 2],
      [9, 5, 2, 2],
      [6, 6, 4, 4],
      [5, 9, 2, 2],
      [9, 9, 2, 2],
      [4, 10, 2, 2],
      [10, 10, 2, 2],
      [3, 11, 2, 2],
      [11, 11, 2, 2]
    ],
    "export": [
      [7, 2, 2, 1],
      [7, 3, 2, 7],
      [5, 4, 2, 1],
      [9, 4, 2, 1],
      [4, 5, 2, 1],
      [10, 5, 2, 1],
      [2, 9, 2, 5],
      [12, 9, 2, 5],
      [2, 12, 12, 2]
    ],
    "import": [
      [7, 2, 2, 6],
      [4, 6, 2, 1],
      [10, 6, 2, 1],
      [5, 7, 2, 1],
      [9, 7, 2, 1],
      [6, 8, 4, 1],
      [7, 9, 2, 1],
      [2, 10, 2, 4],
      [12, 10, 2, 4],
      [2, 12, 12, 2]
    ],
    "calendar": [
      [4, 1, 2, 2],
      [10, 1, 2, 2],
      [2, 3, 12, 3],
      [2, 6, 1, 8],
      [13, 6, 1, 8],
      [4, 7, 2, 2],
      [7, 7, 2, 2],
      [10, 7, 2, 2],
      [4, 10, 2, 2],
      [7, 10, 2, 2],
      [10, 10, 2, 2],
      [2, 13, 12, 1]
    ],
    "clock": [
      [5, 2, 6, 1],
      [3, 3, 2, 1],
      [11, 3, 2, 1],
      [3, 4, 1, 1],
      [12, 4, 1, 1],
      [2, 5, 1, 6],
      [13, 5, 1, 6],
      [3, 11, 1, 1],
      [12, 11, 1, 1],
      [3, 12, 2, 1],
      [11, 12, 2, 1],
      [5, 13, 6, 1],
      [7, 4, 1, 5],
      [8, 8, 3, 1]
    ],
    "leaf": [
      [10, 2, 4, 1],
      [8, 3, 6, 1],
      [6, 4, 7, 1],
      [5, 5, 8, 1],
      [4, 6, 5, 1],
      [10, 6, 3, 1],
      [4, 7, 4, 1],
      [9, 7, 3, 1],
      [3, 8, 4, 1],
      [8, 8, 4, 1],
      [3, 9, 3, 1],
      [7, 9, 4, 1],
      [4, 10, 1, 1],
      [6, 10, 4, 1],
      [3, 11, 1, 1],
      [5, 11, 4, 1],
      [2, 12, 2, 2],
      [6, 12, 2, 1]
    ],
    "snowflake": [
      [7, 1, 1, 13],
      [1, 7, 13, 1],
      [5, 2, 1, 1],
      [9, 2, 1, 1],
      [3, 3, 1, 1],
      [6, 3, 1, 1],
      [8, 3, 1, 1],
      [11, 3, 1, 1],
      [4, 4, 1, 1],
      [10, 4, 1, 1],
      [2, 5, 1, 1],
      [5, 5, 1, 1],
      [9, 5, 1, 1],
      [12, 5, 1, 1],
      [3, 6, 1, 1],
      [11, 6, 1, 1],
      [3, 8, 1, 1],
      [11, 8, 1, 1],
      [2, 9, 1, 1],
      [5, 9, 1, 1],
      [9, 9, 1, 1],
      [12, 9, 1, 1],
      [4, 10, 1, 1],
      [10, 10, 1, 1],
      [3, 11, 1, 1],
      [6, 11, 1, 1],
      [8, 11, 1, 1],
      [11, 11, 1, 1],
      [5, 12, 1, 1],
      [9, 12, 1, 1]
    ],
    "flower": [
      [7, 1, 2, 1],
      [6, 2, 4, 3],
      [5, 5, 1, 1],
      [7, 5, 2, 1],
      [10, 5, 1, 1],
      [2, 6, 3, 4],
      [11, 6, 3, 4],
      [1, 7, 1, 2],
      [5, 7, 1, 2],
      [7, 7, 2, 2],
      [10, 7, 1, 2],
      [14, 7, 1, 2],
      [5, 10, 1, 1],
      [7, 10, 2, 1],
      [10, 10, 1, 1],
      [6, 11, 4, 3],
      [7, 14, 2, 1]
    ],
    "sun-season": [
      [7, 1, 2, 3],
      [7, 12, 2, 3],
      [1, 7, 3, 2],
      [12, 7, 3, 2],
      [2, 2, 2, 2],
      [12, 2, 2, 2],
      [2, 12, 2, 2],
      [12, 12, 2, 2],
      [6, 5, 4, 1],
      [5, 6, 6, 4],
      [6, 10, 4, 1]
    ],
    "lock": [
      [6, 1, 4, 2],
      [5, 3, 2, 4],
      [9, 3, 2, 4],
      [3, 7, 10, 2],
      [3, 9, 4, 3],
      [9, 9, 4, 3],
      [3, 12, 10, 2]
    ],
    "chart": [
      [2, 2, 1, 12],
      [2, 13, 12, 1],
      [4, 8, 2, 5],
      [7, 4, 2, 9],
      [10, 6, 2, 7]
    ],
    "inbox": [
      [3, 3, 10, 1],
      [2, 4, 1, 9],
      [13, 4, 1, 9],
      [3, 9, 3, 1],
      [10, 9, 3, 1],
      [3, 10, 3, 3],
      [6, 11, 4, 2],
      [10, 10, 3, 3],
      [2, 13, 12, 1]
    ],
    "countdown": [
      [3, 2, 10, 2],
      [4, 4, 1, 2],
      [11, 4, 1, 2],
      [6, 5, 4, 1],
      [5, 6, 1, 1],
      [7, 6, 2, 1],
      [10, 6, 1, 1],
      [6, 7, 1, 2],
      [9, 7, 1, 2],
      [7, 8, 2, 1],
      [5, 9, 1, 1],
      [10, 9, 1, 1],
      [4, 10, 1, 2],
      [7, 10, 2, 1],
      [11, 10, 1, 2],
      [5, 11, 6, 1],
      [3, 12, 10, 2]
    ],
    "cmdk": [
      [5, 2, 1, 12],
      [10, 2, 1, 12],
      [2, 5, 12, 1],
      [2, 10, 12, 1],
      [2, 2, 3, 1],
      [2, 3, 1, 2],
      [11, 2, 3, 1],
      [13, 3, 1, 2],
      [2, 11, 1, 2],
      [2, 13, 3, 1],
      [13, 11, 1, 2],
      [11, 13, 3, 1]
    ]
  };

  function createSvgElement(tag) {
    if (typeof document === "undefined" || !document) return null;
    if (typeof document.createElementNS === "function") {
      return document.createElementNS(SVG_NS, tag);
    }
    if (typeof document.createElement === "function") {
      return document.createElement(tag);
    }
    return null;
  }

  function setAttr(el, name, value) {
    if (!el) return;
    if (typeof el.setAttribute === "function") {
      el.setAttribute(name, String(value));
    } else {
      el[name] = String(value);
    }
  }

  function applyClasses(el, className) {
    const tokens = ["pixel-icon"];
    if (typeof className === "string" && className.trim()) {
      className.trim().split(/\s+/).forEach(function (c) {
        if (c && tokens.indexOf(c) === -1) tokens.push(c);
      });
    }
    setAttr(el, "class", tokens.join(" "));
    if (el.classList && typeof el.classList.add === "function") {
      tokens.forEach(function (c) { el.classList.add(c); });
    }
  }

  function has(name) {
    return typeof name === "string" && Object.prototype.hasOwnProperty.call(ICONS, name);
  }

  function list() {
    return Object.keys(ICONS);
  }

  function svg(name, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const rawSize = Number(options.size);
    const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : 16;
    const root = createSvgElement("svg");
    if (!root) return null;

    setAttr(root, "width", size);
    setAttr(root, "height", size);
    setAttr(root, "viewBox", "0 0 16 16");
    setAttr(root, "shape-rendering", "crispEdges");
    setAttr(root, "focusable", "false");
    setAttr(root, "aria-hidden", "true");
    applyClasses(root, options.className);

    if (typeof options.label === "string" && options.label.trim()) {
      if (typeof root.removeAttribute === "function") {
        root.removeAttribute("aria-hidden");
      } else if (root.attributes) {
        delete root.attributes["aria-hidden"];
      }
      setAttr(root, "role", "img");
      setAttr(root, "aria-label", options.label.trim());
    }

    const rects = has(name) ? ICONS[name] : null;
    if (rects && typeof root.appendChild === "function") {
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        const rect = createSvgElement("rect");
        if (!rect) continue;
        setAttr(rect, "x", r[0]);
        setAttr(rect, "y", r[1]);
        setAttr(rect, "width", r[2]);
        setAttr(rect, "height", r[3]);
        setAttr(rect, "fill", "currentColor");
        if (r.length > 4 && r[4] !== undefined && r[4] !== null) {
          setAttr(rect, "fill-opacity", r[4]);
        }
        root.appendChild(rect);
      }
    }

    return root;
  }

  function renderInto(el, name, opts) {
    if (!el) return null;
    el.textContent = "";
    if (el.firstChild !== undefined) {
      while (el.firstChild) {
        if (typeof el.removeChild === "function") el.removeChild(el.firstChild);
        else break;
      }
    } else if (Array.isArray(el.children) && typeof el.removeChild === "function") {
      while (el.children.length > 0) {
        el.removeChild(el.children[0]);
      }
    }
    const node = svg(name, opts);
    if (node && typeof el.appendChild === "function") {
      el.appendChild(node);
    }
    return node;
  }

  Cal.icons = { svg, renderInto, has, list };
})();
