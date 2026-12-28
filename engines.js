// Euler Mobile Interactive Engines (Chart, Plot3D, Wave, Diagram, Tree, Ladder, Robot2D, Bitfield, VecField, Pinout, Heatmap, Mermaid, SVG, Steps)
const _loadedScripts = new Map();
function loadScriptOnce(src) {
  if (_loadedScripts.has(src)) return _loadedScripts.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Failed to load " + src));
    document.head.appendChild(s);
  });
  _loadedScripts.set(src, p);
  return p;
}
function buildVisualMarkdownDom(md, mdFilePath, isNested) {
  const div = document.createElement("div");
  if (typeof window.renderMarkdownInto === "function") {
    window.renderMarkdownInto(div, md || "", mdFilePath || "", true);
  } else {
    div.textContent = md || "";
  }
  return { container: div, hasPending: false };
}
    let _mermaidPromise = null;
    let _mermaidSeq = 0;
    function ensureMermaid() {
      if (window.mermaid) return Promise.resolve();
      if (!_mermaidPromise) _mermaidPromise = loadScriptOnce("https://cdn.jsdelivr.net/npm/mermaid@10.9.3/dist/mermaid.min.js");
      return _mermaidPromise;
    }

    function sanitizeSvg(raw) {
      const wrap = document.createElement("div");
      wrap.innerHTML = raw || "";
      const svg = wrap.querySelector("svg");
      if (!svg) return "";
      svg.querySelectorAll("script, iframe, object, embed, foreignObject").forEach((n) => n.remove());
      svg.querySelectorAll("*").forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          const n = attr.name.toLowerCase();
          if (n.startsWith("on") || ((n === "href" || n === "xlink:href") && /^\s*javascript:/i.test(attr.value))) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return svg.outerHTML;
    }

    function extractSpecialFences(rawMd) {
      const widgets = [];
      const lines = (rawMd || "").split(/\r?\n/);
      const out = [];
      let i = 0;
      const SPECIAL = new Set([
        "chart", "reze-chart",
        "plot3d", "chart3d",
        "wave", "wavedrom",
        "diagram", "reze-diagram",
        "tree", "reze-tree",
        "ladder", "plc",
        "robot2d", "arm2d",
        "bitfield", "reg",
        "vecfield", "phase",
        "pinout",
        "heatmap", "matrix",
        "mermaid", "svg",
        "steps", "reze-steps"
      ]);
      while (i < lines.length) {
        const m = lines[i].match(/^(`{3,})\s*([A-Za-z0-9_-]+)\s*$/);
        if (m && SPECIAL.has(m[2].toLowerCase())) {
          const fenceLen = m[1].length;
          const lang = m[2].toLowerCase();
          const closeRe = new RegExp("^`{" + fenceLen + ",}\\s*$");
          const buf = [];
          let j = i + 1;
          while (j < lines.length && !closeRe.test(lines[j])) {
            buf.push(lines[j]);
            j++;
          }
          const idx = widgets.length;
          widgets.push({ lang, raw: buf.join("\n") });
          out.push(`\n@@WIDGET_${idx}@@\n`);
          i = j < lines.length ? j + 1 : lines.length;
          continue;
        }
        out.push(lines[i]);
        i++;
      }
      return { text: out.join("\n"), widgets };
    }

    // Safe recursive-descent math expression parser & AST cache (ZERO eval / new Function)
    const SAFE_MATH_FUNCS = {
      sin: Math.sin, cos: Math.cos, tan: Math.tan,
      asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
      sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
      exp: Math.exp, log: Math.log, ln: Math.log, log10: Math.log10, log2: Math.log2,
      sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, pow: Math.pow,
      min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign
    };
    const SAFE_MATH_CONSTS = { PI: Math.PI, E: Math.E, LN2: Math.LN2, LN10: Math.LN10, SQRT2: Math.SQRT2 };
    const EXPR_AST_CACHE = new Map();

    function tokenizeMathExpr(src) {
      const tokens = [];
      let i = 0;
      const s = String(src || "").slice(0, 512);
      while (i < s.length) {
        const ch = s[i];
        if (/\s/.test(ch)) { i++; continue; }
        if (/[0-9.]/.test(ch)) {
          let j = i;
          while (j < s.length && /[0-9.]/.test(s[j])) j++;
          if (j < s.length && (s[j] === "e" || s[j] === "E")) {
            j++;
            if (j < s.length && (s[j] === "+" || s[j] === "-")) j++;
            while (j < s.length && /[0-9]/.test(s[j])) j++;
          }
          tokens.push({ t: "num", v: Number(s.slice(i, j)) });
          i = j;
          continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
          let j = i + 1;
          while (j < s.length && /[A-Za-z0-9_.]/.test(s[j])) j++;
          const id = s.slice(i, j).replace(/^Math\./, "");
          tokens.push({ t: "id", v: id });
          i = j;
          continue;
        }
        if ("+-*/%^(),".includes(ch)) {
          if (ch === "*" && s[i + 1] === "*") { tokens.push({ t: "op", v: "^" }); i += 2; continue; }
          tokens.push({ t: ch === "(" || ch === ")" || ch === "," ? ch : "op", v: ch });
          i++;
          continue;
        }
        return null;
      }
      return tokens;
    }

    function parseMathAst(src) {
      const key = String(src || "");
      if (EXPR_AST_CACHE.has(key)) return EXPR_AST_CACHE.get(key);
      const toks = tokenizeMathExpr(key);
      let ast = null;
      if (toks && toks.length) {
        let pos = 0;
        const peek = () => toks[pos];
        const next = () => toks[pos++];
        const parseAdd = () => {
          let left = parseMul();
          while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
            const op = next().v;
            left = { k: "bin", op, l: left, r: parseMul() };
          }
          return left;
        };
        const parseMul = () => {
          let left = parsePow();
          while (peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/" || peek().v === "%")) {
            const op = next().v;
            left = { k: "bin", op, l: left, r: parsePow() };
          }
          return left;
        };
        const parsePow = () => {
          let base = parseUnary();
          if (peek() && peek().t === "op" && peek().v === "^") {
            next();
            return { k: "bin", op: "^", l: base, r: parsePow() };
          }
          return base;
        };
        const parseUnary = () => {
          if (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
            const op = next().v;
            return { k: "un", op, a: parseUnary() };
          }
          return parsePrimary();
        };
        const parsePrimary = () => {
          const tk = peek();
          if (!tk) throw new Error("eof");
          if (tk.t === "num") { next(); return { k: "num", v: tk.v }; }
          if (tk.t === "id") {
            next();
            if (peek() && peek().t === "(") {
              next();
              const args = [];
              if (!peek() || peek().t !== ")") {
                args.push(parseAdd());
                while (peek() && peek().t === ",") { next(); args.push(parseAdd()); }
              }
              if (!peek() || peek().t !== ")") throw new Error(")");
              next();
              return { k: "call", name: tk.v, args };
            }
            return { k: "var", name: tk.v };
          }
          if (tk.t === "(") {
            next();
            const e = parseAdd();
            if (!peek() || peek().t !== ")") throw new Error(")");
            next();
            return e;
          }
          throw new Error("tok");
        };
        try {
          const root = parseAdd();
          if (pos === toks.length) ast = root;
        } catch { ast = null; }
      }
      if (EXPR_AST_CACHE.size > 400) EXPR_AST_CACHE.clear();
      EXPR_AST_CACHE.set(key, ast);
      return ast;
    }

    function evalMathAst(node, env) {
      if (!node) return NaN;
      switch (node.k) {
        case "num": return node.v;
        case "var":
          if (Object.prototype.hasOwnProperty.call(env, node.name)) return env[node.name];
          if (Object.prototype.hasOwnProperty.call(SAFE_MATH_CONSTS, node.name)) return SAFE_MATH_CONSTS[node.name];
          return NaN;
        case "un": {
          const a = evalMathAst(node.a, env);
          return node.op === "-" ? -a : a;
        }
        case "bin": {
          const l = evalMathAst(node.l, env);
          const r = evalMathAst(node.r, env);
          if (node.op === "+") return l + r;
          if (node.op === "-") return l - r;
          if (node.op === "*") return l * r;
          if (node.op === "/") return l / r;
          if (node.op === "%") return l % r;
          if (node.op === "^") return Math.pow(l, r);
          return NaN;
        }
        case "call": {
          const fn = SAFE_MATH_FUNCS[node.name];
          if (typeof fn !== "function") return NaN;
          const args = node.args.map((a) => evalMathAst(a, env));
          return fn(...args);
        }
        default: return NaN;
      }
    }

    function evalChartExpr(expr, xVal, params, varName = "x") {
      const ast = parseMathAst(expr);
      if (!ast) return NaN;
      const env = Object.assign({}, params);
      env[varName] = xVal;
      const y = Number(evalMathAst(ast, env));
      return Number.isFinite(y) ? y : NaN;
    }

    function eval2DExpr(expr, xVal, yVal, params) {
      const ast = parseMathAst(expr);
      if (!ast) return NaN;
      const env = Object.assign({}, params);
      env.x = xVal;
      env.y = yVal;
      const z = Number(evalMathAst(ast, env));
      return Number.isFinite(z) ? z : NaN;
    }

    function drawBodeToCanvas(canvas, cfg, paramVals, isLight, palette) {
      if (!cfg || typeof cfg !== "object") return;
      const dpr = Math.max(window.devicePixelRatio || 1, isLight ? 2 : 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 300;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = isLight ? "#FFFFFF" : "#1F2233";
      const grid = isLight ? "#E2E8F0" : "#363A4F";
      const txt = isLight ? "#334155" : "#A6ADC8";
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const wMinRaw = Number(cfg.w && cfg.w.min != null ? cfg.w.min : 0.1);
      const wMaxRaw = Number(cfg.w && cfg.w.max != null ? cfg.w.max : 100);
      const wMin = Number.isFinite(wMinRaw) && wMinRaw > 0 ? wMinRaw : 0.1;
      const wMax = Number.isFinite(wMaxRaw) && wMaxRaw > wMin ? wMaxRaw : wMin * 100;
      const logMin = Math.log10(wMin);
      const logMax = Math.log10(wMax);
      const series = (Array.isArray(cfg.series) ? cfg.series : [])
        .filter((s) => s && typeof s === "object")
        .slice(0, 8);
      const samples = 220;

      const pad = { l: 52, r: 18, t: 16, b: 30, gap: 22 };
      const pw = Math.max(40, cssW - pad.l - pad.r);
      const ph = Math.max(36, (cssH - pad.t - pad.b - pad.gap) / 2);
      const panels = [
        { top: pad.t, label: "Biên độ (dB)", key: "magExpr", fallback: "0" },
        { top: pad.t + ph + pad.gap, label: "Pha (độ)", key: "phaseExpr", fallback: "0" }
      ];

      const tx = (w) => pad.l + ((Math.log10(w) - logMin) / (logMax - logMin || 1)) * pw;

      panels.forEach((pan) => {
        const computed = series.map((s) => {
          const pts = [];
          const expr = s[pan.key] || pan.fallback;
          for (let k = 0; k <= samples; k++) {
            const lw = logMin + (logMax - logMin) * (k / samples);
            const w = Math.pow(10, lw);
            const y = evalChartExpr(expr, w, paramVals, "w");
            pts.push([w, y]);
          }
          return pts;
        });

        let yMin = Infinity, yMax = -Infinity;
        for (const pts of computed) {
          for (const [, y] of pts) {
            if (Number.isFinite(y)) {
              if (y < yMin) yMin = y;
              if (y > yMax) yMax = y;
            }
          }
        }
        if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) { yMin = -40; yMax = 20; }
        if (Math.abs(yMax - yMin) < 1e-6) { yMin -= 10; yMax += 10; }
        const m = (yMax - yMin) * 0.1;
        yMin -= m; yMax += m;
        const ty = (y) => pan.top + (1 - (y - yMin) / (yMax - yMin || 1)) * ph;

        ctx.strokeStyle = grid;
        ctx.lineWidth = 1;
        ctx.font = "10.5px Consolas, monospace";
        ctx.fillStyle = txt;
        for (let d = Math.ceil(logMin); d <= Math.floor(logMax); d++) {
          const gx = tx(Math.pow(10, d));
          ctx.beginPath(); ctx.moveTo(gx, pan.top); ctx.lineTo(gx, pan.top + ph); ctx.stroke();
          if (pan === panels[1]) {
            ctx.textAlign = "center";
            ctx.fillText(`10^${d}`, gx, pan.top + ph + 14);
          }
        }
        for (let g = 0; g <= 3; g++) {
          const gy = pan.top + (ph * g) / 3;
          ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
          const yv = yMax - ((yMax - yMin) * g) / 3;
          ctx.textAlign = "right";
          ctx.fillText(Number(yv.toFixed(1)).toString(), pad.l - 6, gy + 3.5);
        }
        ctx.textAlign = "left";
        ctx.fillText(pan.label, pad.l + 6, pan.top + 12);

        ctx.save();
        ctx.beginPath();
        ctx.rect(pad.l, pan.top, pw, ph);
        ctx.clip();
        computed.forEach((pts, idx) => {
          ctx.strokeStyle = series[idx].color || palette[idx % palette.length];
          ctx.lineWidth = 2;
          ctx.beginPath();
          let started = false;
          for (const [w, y] of pts) {
            if (!Number.isFinite(y)) { started = false; continue; }
            const px = tx(w), py = ty(y);
            if (!started) { ctx.moveTo(px, py); started = true; }
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        });
        ctx.restore();
      });

      ctx.fillStyle = txt;
      ctx.textAlign = "center";
      ctx.fillText((cfg.w && cfg.w.label) || "Tần số góc ω (rad/s)", pad.l + pw / 2, cssH - 4);
    }

    function drawChartToCanvas(canvas, cfg, paramVals, forceLight = false) {
      if (!cfg || typeof cfg !== "object") return;
      const isLight = forceLight || document.body.classList.contains("light");
      const palette = isLight
        ? ["#2B5EA7", "#B0446F", "#0284C7", "#7C3AED", "#D97706"]
        : ["#8AADF4", "#F5BDE6", "#A6ADC8", "#91D7E3", "#C6A0F6"];
      const mode = String(cfg.mode || "xy").toLowerCase();
      if (mode === "bode") {
        drawBodeToCanvas(canvas, cfg, paramVals, isLight, palette);
        return;
      }

      const dpr = Math.max(window.devicePixelRatio || 1, forceLight ? 2 : 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 260;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = isLight ? "#FFFFFF" : "#1F2233";
      const grid = isLight ? "#E2E8F0" : "#363A4F";
      const axis = isLight ? "#64748B" : "#9399B2";
      const txt = isLight ? "#334155" : "#A6ADC8";

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const pad = { l: 48, r: 18, t: 18, b: 34 };
      const pw = Math.max(40, cssW - pad.l - pad.r);
      const ph = Math.max(40, cssH - pad.t - pad.b);

      const series = (Array.isArray(cfg.series) ? cfg.series : [])
        .filter((s) => s && typeof s === "object")
        .slice(0, 16);
      const samples = 260;

      let computed;
      let cfgXMin = cfg.x && cfg.x.min != null ? Number(cfg.x.min) : NaN;
      let cfgXMax = cfg.x && cfg.x.max != null ? Number(cfg.x.max) : NaN;

      if (mode === "parametric") {
        const tMinRaw = Number(cfg.t && cfg.t.min != null ? cfg.t.min : 0);
        const tMaxRaw = Number(cfg.t && cfg.t.max != null ? cfg.t.max : 6.2832);
        const tMin = Number.isFinite(tMinRaw) ? tMinRaw : 0;
        const tMax = Number.isFinite(tMaxRaw) && tMaxRaw > tMin ? tMaxRaw : tMin + 6.2832;
        computed = series.map((s) => {
          const pts = [];
          for (let k = 0; k <= samples; k++) {
            const t = tMin + (tMax - tMin) * (k / samples);
            const px = evalChartExpr(s.xExpr || "cos(t)", t, paramVals, "t");
            const py = evalChartExpr(s.yExpr || "sin(t)", t, paramVals, "t");
            pts.push([px, py]);
          }
          return pts;
        });
      } else if (mode === "polar") {
        const thMinRaw = Number(cfg.theta && cfg.theta.min != null ? cfg.theta.min : 0);
        const thMaxRaw = Number(cfg.theta && cfg.theta.max != null ? cfg.theta.max : 6.2832);
        const thMin = Number.isFinite(thMinRaw) ? thMinRaw : 0;
        const thMax = Number.isFinite(thMaxRaw) && thMaxRaw > thMin ? thMaxRaw : thMin + 6.2832;
        computed = series.map((s) => {
          const pts = [];
          for (let k = 0; k <= samples; k++) {
            const th = thMin + (thMax - thMin) * (k / samples);
            const r = evalChartExpr(s.expression || "1", th, paramVals, "theta");
            pts.push([r * Math.cos(th), r * Math.sin(th)]);
          }
          return pts;
        });
      } else {
        const xMinDef = Number.isFinite(cfgXMin) ? cfgXMin : -6;
        const xMaxDef = Number.isFinite(cfgXMax) && cfgXMax > xMinDef ? cfgXMax : xMinDef + 1;
        cfgXMin = xMinDef;
        cfgXMax = xMaxDef;
        computed = series.map((s) => {
          if (Array.isArray(s.points)) {
            return s.points
              .slice(0, 5000)
              .filter((pt) => Array.isArray(pt) && pt.length >= 2)
              .map((pt) => [Number(pt[0]), Number(pt[1])]);
          }
          const pts = [];
          for (let k = 0; k <= samples; k++) {
            const x = xMinDef + (xMaxDef - xMinDef) * (k / samples);
            const y = evalChartExpr(s.expression || "0", x, paramVals, "x");
            pts.push([x, y]);
          }
          return pts;
        });
      }

      let xMin = Number.isFinite(cfgXMin) ? cfgXMin : Infinity;
      let xMax = Number.isFinite(cfgXMax) ? cfgXMax : -Infinity;
      const cfgYMin = cfg.y && cfg.y.min != null ? Number(cfg.y.min) : NaN;
      const cfgYMax = cfg.y && cfg.y.max != null ? Number(cfg.y.max) : NaN;
      let yMin = Number.isFinite(cfgYMin) ? cfgYMin : Infinity;
      let yMax = Number.isFinite(cfgYMax) ? cfgYMax : -Infinity;

      if (!Number.isFinite(cfgXMin) || !Number.isFinite(cfgXMax) || !Number.isFinite(cfgYMin) || !Number.isFinite(cfgYMax)) {
        let aXMin = Infinity, aXMax = -Infinity, aYMin = Infinity, aYMax = -Infinity;
        for (const pts of computed) {
          for (const [x, y] of pts) {
            if (Number.isFinite(x)) { if (x < aXMin) aXMin = x; if (x > aXMax) aXMax = x; }
            if (Number.isFinite(y)) { if (y < aYMin) aYMin = y; if (y > aYMax) aYMax = y; }
          }
        }
        if (!Number.isFinite(aXMin) || !Number.isFinite(aXMax)) { aXMin = -1; aXMax = 1; }
        if (Math.abs(aXMax - aXMin) < 1e-6) { aXMin -= 1; aXMax += 1; }
        const xm = (aXMax - aXMin) * 0.08;
        if (!Number.isFinite(cfgXMin)) xMin = aXMin - xm;
        if (!Number.isFinite(cfgXMax)) xMax = aXMax + xm;

        if (!Number.isFinite(aYMin) || !Number.isFinite(aYMax)) { aYMin = -1; aYMax = 1; }
        if (Math.abs(aYMax - aYMin) < 1e-6) { aYMin -= 1; aYMax += 1; }
        const ym = (aYMax - aYMin) * 0.1;
        if (!Number.isFinite(cfgYMin)) yMin = aYMin - ym;
        if (!Number.isFinite(cfgYMax)) yMax = aYMax + ym;
      }
      if (xMax <= xMin) xMax = xMin + 1;
      if (yMax <= yMin) yMax = yMin + 1;

      const tx = (x) => pad.l + ((x - xMin) / (xMax - xMin || 1)) * pw;
      const ty = (y) => pad.t + (1 - (y - yMin) / (yMax - yMin || 1)) * ph;

      // Grid lines
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.font = "11px Consolas, monospace";
      ctx.fillStyle = txt;
      for (let g = 0; g <= 4; g++) {
        const gx = pad.l + (pw * g) / 4;
        const gy = pad.t + (ph * g) / 4;
        ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
        const xv = xMin + ((xMax - xMin) * g) / 4;
        const yv = yMax - ((yMax - yMin) * g) / 4;
        ctx.textAlign = "center";
        ctx.fillText(Number(xv.toFixed(2)).toString(), gx, pad.t + ph + 15);
        ctx.textAlign = "right";
        ctx.fillText(Number(yv.toFixed(2)).toString(), pad.l - 6, gy + 4);
      }

      // Zero axes if in range
      ctx.strokeStyle = axis;
      ctx.lineWidth = 1.25;
      if (xMin < 0 && xMax > 0) {
        const zx = tx(0);
        ctx.beginPath(); ctx.moveTo(zx, pad.t); ctx.lineTo(zx, pad.t + ph); ctx.stroke();
      }
      if (yMin < 0 && yMax > 0) {
        const zy = ty(0);
        ctx.beginPath(); ctx.moveTo(pad.l, zy); ctx.lineTo(pad.l + pw, zy); ctx.stroke();
      }

      // Series curves (clipped strictly to plot box)
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.l, pad.t, pw, ph);
      ctx.clip();
      computed.forEach((pts, idx) => {
        ctx.strokeStyle = series[idx].color || palette[idx % palette.length];
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        let started = false;
        for (const [x, y] of pts) {
          if (!Number.isFinite(x) || !Number.isFinite(y)) { started = false; continue; }
          const px = tx(x), py = ty(y);
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      });
      ctx.restore();

      // X axis label & legend
      ctx.fillStyle = txt;
      if (cfg.x && cfg.x.label) {
        ctx.textAlign = "center";
        ctx.fillText(cfg.x.label, pad.l + pw / 2, cssH - 4);
      }
      let lx = pad.l + 8;
      series.forEach((s, idx) => {
        if (!s.name) return;
        const col = s.color || palette[idx % palette.length];
        ctx.fillStyle = col;
        ctx.fillRect(lx, pad.t + 6, 12, 3);
        ctx.fillStyle = txt;
        ctx.textAlign = "left";
        ctx.fillText(s.name, lx + 16, pad.t + 11);
        lx += 24 + ctx.measureText(s.name).width;
      });
    }

    // =========================================================================
    // 1. Digital Timing Diagram (WaveDrom-compatible pure SVG renderer)
    // =========================================================================
    function renderWaveSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Wave JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Wave JSON cần là object { signal: [...] }</em>";
      const signals = (Array.isArray(cfg.signal) ? cfg.signal : []).filter((s) => s && typeof s === "object").slice(0, 24);
      if (!signals.length) return "<em>Không có tín hiệu nào (cần mảng signal)</em>";

      const isLight = forceLight || document.body.classList.contains("light");
      const strokeMain = isLight ? "#2B5EA7" : "#8AADF4";
      const strokeData = isLight ? "#B0446F" : "#F5BDE6";
      const fillData = isLight ? "rgba(43,94,167,0.10)" : "rgba(138,173,244,0.14)";
      const fillAlt = isLight ? "rgba(176,68,111,0.10)" : "rgba(245,189,230,0.14)";
      const gridCol = isLight ? "#CBD5E1" : "#363A4F";
      const textCol = isLight ? "#221E1A" : "#A6ADC8";
      const dimCol = isLight ? "#64748B" : "#6C7086";

      const maxSteps = Math.max(1, Math.min(64, ...signals.map((s) => String(s.wave || "").length)));
      const labelW = 96;
      const stepW = 36;
      const rowH = 38;
      const padT = 18;
      const W = labelW + maxSteps * stepW + 18;
      const H = padT + signals.length * rowH + 10;

      let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Consolas,monospace;font-size:12px;">`;
      // Vertical tick guides
      for (let t = 0; t <= maxSteps; t++) {
        const x = labelW + t * stepW;
        out += `<line x1="${x}" y1="${padT - 6}" x2="${x}" y2="${H - 8}" stroke="${gridCol}" stroke-dasharray="2,3" stroke-width="1"/>`;
      }

      signals.forEach((sig, row) => {
        const yTop = padT + row * rowH + 6;
        const yBot = yTop + 22;
        const yMid = (yTop + yBot) / 2;
        const name = escapeHtml(String(sig.name || ""));
        out += `<text x="${labelW - 10}" y="${yMid + 4}" text-anchor="end" fill="${textCol}" font-weight="600">${name}</text>`;

        const wave = String(sig.wave || "").slice(0, 64);
        const dataArr = Array.isArray(sig.data) ? sig.data : String(sig.data || "").split(/\s+/).filter(Boolean);
        let dataIdx = 0;
        let lastCh = "";
        let prevY = null;

        for (let i = 0; i < wave.length; i++) {
          let ch = wave[i];
          const x0 = labelW + i * stepW;
          const x1 = x0 + stepW;
          const xMid = x0 + stepW / 2;

          if (ch === ".") ch = lastCh || "0";
          else lastCh = ch;

          if (ch === "p" || ch === "P") {
            if (prevY !== null && prevY !== yBot) out += `<line x1="${x0}" y1="${prevY}" x2="${x0}" y2="${yBot}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            out += `<polyline points="${x0},${yBot} ${x0},${yTop} ${xMid},${yTop} ${xMid},${yBot} ${x1},${yBot}" fill="none" stroke="${strokeMain}" stroke-width="1.8"/>`;
            if (ch === "P") out += `<polygon points="${x0 - 3},${yMid + 2} ${x0 + 3},${yMid + 2} ${x0},${yMid - 4}" fill="${strokeMain}"/>`;
            prevY = yBot;
          } else if (ch === "n" || ch === "N") {
            if (prevY !== null && prevY !== yTop) out += `<line x1="${x0}" y1="${prevY}" x2="${x0}" y2="${yTop}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            out += `<polyline points="${x0},${yTop} ${x0},${yBot} ${xMid},${yBot} ${xMid},${yTop} ${x1},${yTop}" fill="none" stroke="${strokeMain}" stroke-width="1.8"/>`;
            if (ch === "N") out += `<polygon points="${x0 - 3},${yMid - 2} ${x0 + 3},${yMid - 2} ${x0},${yMid + 4}" fill="${strokeMain}"/>`;
            prevY = yTop;
          } else if (ch === "1" || ch === "h" || ch === "H") {
            if (prevY !== null && prevY !== yTop) out += `<line x1="${x0}" y1="${prevY}" x2="${x0}" y2="${yTop}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            out += `<line x1="${x0}" y1="${yTop}" x2="${x1}" y2="${yTop}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            prevY = yTop;
          } else if (ch === "0" || ch === "l" || ch === "L") {
            if (prevY !== null && prevY !== yBot) out += `<line x1="${x0}" y1="${prevY}" x2="${x0}" y2="${yBot}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            out += `<line x1="${x0}" y1="${yBot}" x2="${x1}" y2="${yBot}" stroke="${strokeMain}" stroke-width="1.8"/>`;
            prevY = yBot;
          } else if (ch === "z") {
            out += `<line x1="${x0}" y1="${yMid}" x2="${x1}" y2="${yMid}" stroke="${dimCol}" stroke-width="1.6" stroke-dasharray="4,2"/>`;
            prevY = yMid;
          } else if (ch === "x") {
            out += `<polygon points="${x0 + 3},${yTop} ${x1 - 3},${yTop} ${x1},${yMid} ${x1 - 3},${yBot} ${x0 + 3},${yBot} ${x0},${yMid}" fill="${gridCol}" fill-opacity="0.45" stroke="${dimCol}" stroke-width="1.4"/>`;
            prevY = null;
          } else if ("=23456789".includes(ch)) {
            let span = 1;
            while (i + span < wave.length && wave[i + span] === ".") span++;
            const xEnd = labelW + (i + span) * stepW;
            const fill = (ch === "4" || ch === "5") ? fillAlt : fillData;
            const stroke = (ch === "4" || ch === "5") ? strokeData : strokeMain;
            out += `<polygon points="${x0 + 4},${yTop} ${xEnd - 4},${yTop} ${xEnd},${yMid} ${xEnd - 4},${yBot} ${x0 + 4},${yBot} ${x0},${yMid}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
            const lbl = dataArr[dataIdx++] || "";
            if (lbl) out += `<text x="${(x0 + xEnd) / 2}" y="${yMid + 4}" text-anchor="middle" fill="${textCol}" font-size="11">${escapeHtml(String(lbl))}</text>`;
            i += span - 1;
            prevY = null;
          }
        }
      });

      out += "</svg>";
      return out;
    }

    function buildWaveWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "wave";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>⎍ Giản đồ xung số</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      body.innerHTML = renderWaveSvg(raw, false);
      card._rerenderTheme = () => { body.innerHTML = renderWaveSvg(raw, false); };
      card.append(head, body);
      return card;
    }

    // =========================================================================
    // 2. Interactive 3D Surface / Trajectory Plotter (Pure Canvas, Mouse Orbit)
    // =========================================================================
    function computePlot3dGrid(cfg, paramVals) {
      const xMinRaw = Number(cfg.x && cfg.x.min != null ? cfg.x.min : -3);
      const xMaxRaw = Number(cfg.x && cfg.x.max != null ? cfg.x.max : 3);
      const xMin = Number.isFinite(xMinRaw) ? xMinRaw : -3;
      const xMax = Number.isFinite(xMaxRaw) && xMaxRaw > xMin ? xMaxRaw : xMin + 1;
      const yMinRaw = Number(cfg.y && cfg.y.min != null ? cfg.y.min : -3);
      const yMaxRaw = Number(cfg.y && cfg.y.max != null ? cfg.y.max : 3);
      const yMin = Number.isFinite(yMinRaw) ? yMinRaw : -3;
      const yMax = Number.isFinite(yMaxRaw) && yMaxRaw > yMin ? yMaxRaw : yMin + 1;
      const gridN = Math.max(8, Math.min(32, parseInt(cfg.grid, 10) || 20));
      const expr = String(cfg.expression || "sin(sqrt(x*x + y*y))");
      const zGrid = [];
      let zMin = Infinity, zMax = -Infinity;
      for (let i = 0; i <= gridN; i++) {
        const row = [];
        const xv = xMin + (xMax - xMin) * (i / gridN);
        for (let j = 0; j <= gridN; j++) {
          const yv = yMin + (yMax - yMin) * (j / gridN);
          const zv = eval2DExpr(expr, xv, yv, paramVals);
          row.push(zv);
          if (Number.isFinite(zv)) {
            if (zv < zMin) zMin = zv;
            if (zv > zMax) zMax = zv;
          }
        }
        zGrid.push(row);
      }
      if (!Number.isFinite(zMin) || !Number.isFinite(zMax)) { zMin = -1; zMax = 1; }
      if (Math.abs(zMax - zMin) < 1e-6) { zMin -= 1; zMax += 1; }
      return { zGrid, zMin, zMax, gridN };
    }

    function drawPlot3dToCanvas(canvas, cfg, paramVals, view, forceLight = false, cachedGrid = null) {
      if (!cfg || typeof cfg !== "object") return;
      const isLight = forceLight || document.body.classList.contains("light");
      const dpr = Math.max(window.devicePixelRatio || 1, forceLight ? 2 : 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 300;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = isLight ? "#FFFFFF" : "#1F2233";
      const gridCol = isLight ? "#CBD5E1" : "#363A4F";
      const txtCol = isLight ? "#334155" : "#A6ADC8";
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const { zGrid, zMin, zMax, gridN } = cachedGrid || computePlot3dGrid(cfg, paramVals);

      const yaw = view.yaw;
      const pitch = view.pitch;
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
      const scale = Math.min(cssW, cssH) * 0.34;
      const cx = cssW * 0.5;
      const cy = cssH * 0.54;

      const project = (nx, ny, nz) => {
        const rx = nx * cosY - ny * sinY;
        const ry = nx * sinY + ny * cosY;
        const rz = nz * cosP - ry * sinP;
        const depth = nz * sinP + ry * cosP;
        const persp = 3.6 / (3.6 - depth * 0.45);
        return { x: cx + rx * scale * persp, y: cy - rz * scale * persp, depth };
      };

      // Draw base bounding box axes
      const o = project(-1, -1, -1);
      const axX = project(1.15, -1, -1);
      const axY = project(-1, 1.15, -1);
      const axZ = project(-1, -1, 1.15);
      ctx.strokeStyle = gridCol;
      ctx.lineWidth = 1.2;
      ctx.font = "11px Consolas, monospace";
      ctx.fillStyle = txtCol;
      [[axX, (cfg.x && cfg.x.label) || "X"], [axY, (cfg.y && cfg.y.label) || "Y"], [axZ, (cfg.z && cfg.z.label) || "Z"]].forEach(([pt, lbl]) => {
        ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
        ctx.fillText(lbl, pt.x + 4, pt.y + 4);
      });

      // Build quads & painter-sort back to front
      const quads = [];
      for (let i = 0; i < gridN; i++) {
        for (let j = 0; j < gridN; j++) {
          const z00 = zGrid[i][j], z10 = zGrid[i + 1][j], z11 = zGrid[i + 1][j + 1], z01 = zGrid[i][j + 1];
          if (!Number.isFinite(z00) || !Number.isFinite(z10) || !Number.isFinite(z11) || !Number.isFinite(z01)) continue;
          const n = (v, a, b) => -1 + 2 * ((v - a) / (b - a));
          const x0 = -1 + 2 * (i / gridN), x1 = -1 + 2 * ((i + 1) / gridN);
          const y0 = -1 + 2 * (j / gridN), y1 = -1 + 2 * ((j + 1) / gridN);
          const p00 = project(x0, y0, n(z00, zMin, zMax));
          const p10 = project(x1, y0, n(z10, zMin, zMax));
          const p11 = project(x1, y1, n(z11, zMin, zMax));
          const p01 = project(x0, y1, n(z01, zMin, zMax));
          const avgDepth = (p00.depth + p10.depth + p11.depth + p01.depth) * 0.25;
          const tCol = ((z00 + z10 + z11 + z01) * 0.25 - zMin) / (zMax - zMin);
          quads.push({ pts: [p00, p10, p11, p01], depth: avgDepth, t: Math.max(0, Math.min(1, tCol)) });
        }
      }
      quads.sort((a, b) => a.depth - b.depth);

      // Gradient from Blue (#8AADF4 / #2B5EA7) to Pink (#F5BDE6 / #B0446F)
      const c0 = isLight ? [43, 94, 167] : [138, 173, 244];
      const c1 = isLight ? [176, 68, 111] : [245, 189, 230];
      const wire = isLight ? "rgba(30,41,59,0.22)" : "rgba(31,34,51,0.45)";

      for (const q of quads) {
        const r = Math.round(c0[0] + (c1[0] - c0[0]) * q.t);
        const g = Math.round(c0[1] + (c1[1] - c0[1]) * q.t);
        const b = Math.round(c0[2] + (c1[2] - c0[2]) * q.t);
        ctx.fillStyle = `rgba(${r},${g},${b},0.82)`;
        ctx.strokeStyle = wire;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(q.pts[0].x, q.pts[0].y);
        ctx.lineTo(q.pts[1].x, q.pts[1].y);
        ctx.lineTo(q.pts[2].x, q.pts[2].y);
        ctx.lineTo(q.pts[3].x, q.pts[3].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.fillStyle = txtCol;
      ctx.font = "10.5px Consolas, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`z ∈ [${zMin.toFixed(2)}, ${zMax.toFixed(2)}]  •  Kéo chuột để xoay`, 10, cssH - 8);
    }

    function buildPlot3dWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-plot3d-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "plot3d";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;

      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        card.innerHTML = `<div class="qp-widget-head"><span>🧊 Plot3D (JSON lỗi)</span></div><div class="qp-chart-body"><pre><code>${escapeHtml(String(e))}</code></pre></div>`;
        return card;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
        card.innerHTML = `<div class="qp-widget-head"><span>🧊 Plot3D (JSON không hợp lệ)</span></div>`;
        return card;
      }

      const view = { yaw: -0.68, pitch: 0.55 };
      const paramVals = {};
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>🧊 ${escapeHtml(cfg.title || "Mặt cong 3D")}</span>`;
      const resetBtn = document.createElement("button");
      resetBtn.className = "qp-cbtn";
      resetBtn.textContent = "↺ Góc mặc định";
      head.appendChild(resetBtn);

      const body = document.createElement("div");
      body.className = "qp-chart-body";
      const canvas = document.createElement("canvas");
      canvas.className = "qp-chart-canvas";
      canvas.style.height = "300px";
      canvas.style.cursor = "grab";
      body.appendChild(canvas);

      const sliders = (Array.isArray(cfg.sliders) ? cfg.sliders : [])
        .filter((sl) => sl && typeof sl === "object" && typeof sl.name === "string" && sl.name.trim());
      const sliderInputs = [];
      let cachedGrid = null;
      const recomputeAndDraw = (forceLight = false) => {
        cachedGrid = computePlot3dGrid(cfg, paramVals);
        drawPlot3dToCanvas(canvas, cfg, paramVals, view, forceLight, cachedGrid);
      };

      let dragPtrId = null, lastX = 0, lastY = 0;
      canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        dragPtrId = e.pointerId;
        lastX = e.clientX; lastY = e.clientY;
        canvas.style.cursor = "grabbing";
        try { canvas.setPointerCapture(e.pointerId); } catch {}
      });
      canvas.addEventListener("pointermove", (e) => {
        if (dragPtrId !== e.pointerId) return;
        view.yaw += (e.clientX - lastX) * 0.01;
        view.pitch = Math.max(-1.2, Math.min(1.4, view.pitch + (e.clientY - lastY) * 0.01));
        lastX = e.clientX; lastY = e.clientY;
        drawPlot3dToCanvas(canvas, cfg, paramVals, view, false, cachedGrid);
      });
      const endDrag = (e) => {
        if (dragPtrId !== e.pointerId) return;
        dragPtrId = null;
        canvas.style.cursor = "grab";
        try { canvas.releasePointerCapture(e.pointerId); } catch {}
      };
      canvas.addEventListener("pointerup", endDrag);
      canvas.addEventListener("pointercancel", endDrag);

      if (sliders.length) {
        const sGrid = document.createElement("div");
        sGrid.className = "qp-chart-sliders";
        sliders.forEach((sl) => {
          const sMin = Number.isFinite(Number(sl.min)) ? Number(sl.min) : 0;
          const sMax = Number.isFinite(Number(sl.max)) && Number(sl.max) > sMin ? Number(sl.max) : sMin + 10;
          const sStep = Number.isFinite(Number(sl.step)) && Number(sl.step) > 0 ? Number(sl.step) : 0.1;
          const rawVal = Number(sl.value != null ? sl.value : sMin);
          const val0 = Number.isFinite(rawVal) ? Math.max(sMin, Math.min(sMax, rawVal)) : sMin;
          const key = sl.name.trim();
          paramVals[key] = val0;
          const row = document.createElement("div");
          row.className = "qp-slider-row";
          const top = document.createElement("div");
          top.className = "qp-slider-top";
          const lbl = document.createElement("span");
          lbl.textContent = sl.label ? `${sl.label} (${key})` : key;
          const valSpan = document.createElement("strong");
          valSpan.textContent = String(val0);
          top.append(lbl, valSpan);

          const inp = document.createElement("input");
          inp.type = "range";
          inp.min = String(sMin);
          inp.max = String(sMax);
          inp.step = String(sStep);
          inp.value = String(val0);
          inp.addEventListener("input", () => {
            const v = Number(inp.value);
            paramVals[key] = v;
            valSpan.textContent = String(v);
            recomputeAndDraw(false);
          });
          sliderInputs.push({ inp, valSpan, name: key, def: val0 });
          row.append(top, inp);
          sGrid.appendChild(row);
        });
        body.appendChild(sGrid);
      }

      resetBtn.onclick = () => {
        view.yaw = -0.68; view.pitch = 0.55;
        sliderInputs.forEach((it) => {
          it.inp.value = String(it.def);
          it.valSpan.textContent = String(it.def);
          paramVals[it.name] = it.def;
        });
        recomputeAndDraw(false);
      };

      card._redrawChart = (forceLight) => drawPlot3dToCanvas(canvas, cfg, paramVals, view, forceLight, cachedGrid);
      card._plot3dView = view;
      card._chartParams = paramVals;
      card.append(head, body);
      requestAnimationFrame(() => recomputeAndDraw(false));
      return card;
    }

    // =========================================================================
    // 3. Declarative Graph Diagram & Binary Tree (Pure SVG)
    // =========================================================================
    let _diagramSeq = 0;
    function renderDiagramSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Diagram JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Diagram JSON cần là object</em>";
      const isLight = forceLight || document.body.classList.contains("light");
      const W = Math.max(160, Math.min(1200, Number(cfg.width) || 440));
      const H = Math.max(100, Math.min(900, Number(cfg.height) || 210));
      const nodes = (Array.isArray(cfg.nodes) ? cfg.nodes : []).filter((n) => n && n.id != null).slice(0, 60);
      const edges = (Array.isArray(cfg.edges) ? cfg.edges : []).filter((e) => e && e.from != null && e.to != null).slice(0, 120);
      const byId = new Map(nodes.map((n) => [String(n.id), n]));

      const strokeBase = isLight ? "#2B5EA7" : "#8AADF4";
      const fillBase = isLight ? "#EEF3FA" : "#2B2F44";
      const fillActive = isLight ? "#FCE7F3" : "rgba(245,189,230,0.22)";
      const strokeActive = isLight ? "#B0446F" : "#F5BDE6";
      const fillVisited = isLight ? "#E2E8F0" : "#363A4F";
      const txtCol = isLight ? "#221E1A" : "#A6ADC8";
      const edgeCol = isLight ? "#64748B" : "#9399B2";
      const r = 22;

      const arrId = `dg-arr-${++_diagramSeq}`;
      let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:'Segoe UI',sans-serif;font-size:12.5px;">`;
      svg += `<defs><marker id="${arrId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${edgeCol}"/></marker></defs>`;

      for (const e of edges) {
        const a = byId.get(String(e.from)), b = byId.get(String(e.to));
        if (!a || !b) continue;
        const ax = Number(a.x) || 0, ay = Number(a.y) || 0;
        const bx = Number(b.x) || 0, by = Number(b.y) || 0;
        const dx = bx - ax, dy = by - ay;
        const dist = Math.hypot(dx, dy) || 1;
        const x1 = ax + (dx / dist) * r, y1 = ay + (dy / dist) * r;
        const x2 = bx - (dx / dist) * (r + 2), y2 = by - (dy / dist) * (r + 2);
        const marker = e.directed === false ? "" : ` marker-end="url(#${arrId})"`;
        svg += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${edgeCol}" stroke-width="1.8"${marker}/>`;
        if (e.label) {
          svg += `<text x="${((x1 + x2) / 2).toFixed(1)}" y="${((y1 + y2) / 2 - 6).toFixed(1)}" text-anchor="middle" fill="${edgeCol}" font-size="11">${escapeHtml(String(e.label))}</text>`;
        }
      }

      for (const n of nodes) {
        const x = Number(n.x) || 0, y = Number(n.y) || 0;
        const st = String(n.state || "normal").toLowerCase();
        const fill = st === "active" ? fillActive : (st === "visited" ? fillVisited : fillBase);
        const stroke = st === "active" ? strokeActive : strokeBase;
        const op = st === "muted" ? ' opacity="0.45"' : "";
        svg += `<g${op}><circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        svg += `<text x="${x}" y="${y + 4.5}" text-anchor="middle" fill="${txtCol}" font-weight="600">${escapeHtml(String(n.label ?? n.id))}</text></g>`;
      }
      svg += "</svg>";
      return svg;
    }

    function renderTreeSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Tree JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object") {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Tree JSON phải là object</code></pre>`;
      }
      const vals = (Array.isArray(cfg.values) ? cfg.values : []).slice(0, 31);
      const hi = new Set((Array.isArray(cfg.highlight) ? cfg.highlight : []).map(Number));
      const depth = Math.max(1, Math.floor(Math.log2(Math.max(1, vals.length))) + 1);
      const W = Math.max(340, Math.pow(2, depth - 1) * 76);
      const H = depth * 64 + 26;
      const nodes = [];
      const edges = [];
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] === null || vals[i] === undefined) continue;
        const lvl = Math.floor(Math.log2(i + 1));
        const posInLvl = i - (Math.pow(2, lvl) - 1);
        const slots = Math.pow(2, lvl);
        const x = ((posInLvl + 0.5) / slots) * W;
        const y = 34 + lvl * 60;
        nodes.push({ id: i, label: String(vals[i]), x: Math.round(x), y, state: hi.has(i) ? "active" : "normal" });
        if (i > 0) {
          const p = Math.floor((i - 1) / 2);
          if (vals[p] !== null && vals[p] !== undefined) edges.push({ from: p, to: i, directed: false });
        }
      }
      return renderDiagramSvg(JSON.stringify({ width: W, height: H, nodes, edges }), forceLight);
    }

    function buildDiagramWidget(raw, lang) {
      const isTree = lang === "tree" || lang === "reze-tree";
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = isTree ? "tree" : "diagram";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      let title = isTree ? "Cây nhị phân" : "Đồ thị / Mạng";
      try { const o = JSON.parse(raw); if (o && o.title) title = o.title; } catch {}
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>${isTree ? "⑂" : "◉"} ${escapeHtml(title)}</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      const renderFn = () => { body.innerHTML = isTree ? renderTreeSvg(raw, false) : renderDiagramSvg(raw, false); };
      renderFn();
      card._rerenderTheme = renderFn;
      card.append(head, body);
      return card;
    }

    // =========================================================================
    // 4. PLC Ladder Logic Diagram (Pure SVG)
    // =========================================================================
    function truncSvg(str, maxChars) {
      const s = String(str || "");
      return s.length > maxChars ? s.slice(0, Math.max(1, maxChars - 1)) + "…" : s;
    }

    function renderLadderSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Ladder JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Ladder JSON cần là object { rungs: [...] }</em>";
      const rungs = (Array.isArray(cfg.rungs) ? cfg.rungs : []).filter((r) => r && typeof r === "object").slice(0, 24);
      if (!rungs.length) return "<em>Chưa có rung nào</em>";

      const isLight = forceLight || document.body.classList.contains("light");
      const railCol = isLight ? "#1E3A5F" : "#8AADF4";
      const wireCol = isLight ? "#475569" : "#9399B2";
      const symCol = isLight ? "#2B5EA7" : "#8AADF4";
      const coilCol = isLight ? "#B0446F" : "#F5BDE6";
      const boxFill = isLight ? "#EEF3FA" : "#2B2F44";
      const txtCol = isLight ? "#221E1A" : "#A6ADC8";
      const dimCol = isLight ? "#64748B" : "#6C7086";

      const W = 660;
      const railL = 36, railR = W - 36;
      const rungHeights = rungs.map((rg) => {
        const hasPar = Array.isArray(rg.elements) && rg.elements.some((el) => el && el.type === "OR" && Array.isArray(el.branches) && el.branches.length > 1);
        const maxBr = hasPar ? Math.max(...rg.elements.filter((el) => el && el.type === "OR").map((el) => Math.min(4, el.branches.length))) : 1;
        return 44 + (maxBr - 1) * 38 + (rg.comment ? 18 : 0);
      });
      const H = 20 + rungHeights.reduce((a, b) => a + b, 0) + 16;

      let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Consolas,monospace;font-size:11.5px;">`;
      svg += `<line x1="${railL}" y1="12" x2="${railL}" y2="${H - 12}" stroke="${railCol}" stroke-width="3"/>`;
      svg += `<line x1="${railR}" y1="12" x2="${railR}" y2="${H - 12}" stroke="${railCol}" stroke-width="3"/>`;

      const drawElem = (el, cx, cy) => {
        if (!el || typeof el !== "object") return "";
        const t = String(el.type || "NO").toUpperCase();
        const lbl = escapeHtml(truncSvg(el.label || el.addr || "", 14));
        const sub = el.preset ? escapeHtml(truncSvg(el.preset, 8)) : "";
        let s = "";
        if (t === "NO" || t === "NC") {
          s += `<line x1="${cx - 28}" y1="${cy}" x2="${cx - 7}" y2="${cy}" stroke="${wireCol}" stroke-width="1.8"/>`;
          s += `<line x1="${cx + 7}" y1="${cy}" x2="${cx + 28}" y2="${cy}" stroke="${wireCol}" stroke-width="1.8"/>`;
          s += `<line x1="${cx - 7}" y1="${cy - 10}" x2="${cx - 7}" y2="${cy + 10}" stroke="${symCol}" stroke-width="2.2"/>`;
          s += `<line x1="${cx + 7}" y1="${cy - 10}" x2="${cx + 7}" y2="${cy + 10}" stroke="${symCol}" stroke-width="2.2"/>`;
          if (t === "NC") s += `<line x1="${cx - 5}" y1="${cy + 9}" x2="${cx + 5}" y2="${cy - 9}" stroke="${coilCol}" stroke-width="2"/>`;
          s += `<text x="${cx}" y="${cy - 14}" text-anchor="middle" fill="${txtCol}" font-weight="600">${lbl}</text>`;
        } else if (t === "COIL" || t === "SET" || t === "RST") {
          s += `<line x1="${cx - 28}" y1="${cy}" x2="${cx - 12}" y2="${cy}" stroke="${wireCol}" stroke-width="1.8"/>`;
          s += `<line x1="${cx + 12}" y1="${cy}" x2="${cx + 28}" y2="${cy}" stroke="${wireCol}" stroke-width="1.8"/>`;
          s += `<path d="M ${cx - 8} ${cy - 11} A 11 11 0 0 0 ${cx - 8} ${cy + 11}" fill="none" stroke="${coilCol}" stroke-width="2.2"/>`;
          s += `<path d="M ${cx + 8} ${cy - 11} A 11 11 0 0 1 ${cx + 8} ${cy + 11}" fill="none" stroke="${coilCol}" stroke-width="2.2"/>`;
          if (t === "SET" || t === "RST") s += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${coilCol}" font-weight="700" font-size="11">${t[0]}</text>`;
          s += `<text x="${cx}" y="${cy - 14}" text-anchor="middle" fill="${coilCol}" font-weight="700">${lbl}</text>`;
        } else {
          s += `<rect x="${cx - 32}" y="${cy - 16}" width="64" height="32" rx="4" fill="${boxFill}" stroke="${symCol}" stroke-width="1.8"/>`;
          s += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="${symCol}" font-weight="700" font-size="10.5">${escapeHtml(t)}</text>`;
          s += `<text x="${cx}" y="${cy + 11}" text-anchor="middle" fill="${txtCol}" font-size="10">${sub || lbl}</text>`;
          if (sub && lbl) s += `<text x="${cx}" y="${cy - 20}" text-anchor="middle" fill="${txtCol}" font-weight="600" font-size="10.5">${lbl}</text>`;
        }
        return s;
      };

      let curY = 26;
      rungs.forEach((rg, rIdx) => {
        if (rg.comment) {
          svg += `<text x="${railL + 10}" y="${curY - 4}" fill="${dimCol}" font-size="10.5">// Rung ${rIdx + 1}: ${escapeHtml(truncSvg(rg.comment, 76))}</text>`;
          curY += 18;
        }
        const y0 = curY + 14;
        const elems = (Array.isArray(rg.elements) ? rg.elements : []).filter((e) => e && typeof e === "object").slice(0, 8);
        const coil = rg.coil && typeof rg.coil === "object" ? rg.coil : null;
        const nLeft = elems.length;
        const usableW = (railR - railL) - (coil ? 110 : 30);
        const stepX = nLeft > 0 ? Math.min(115, usableW / nLeft) : 0;

        let lastX = railL;
        elems.forEach((el, idx) => {
          const cx = railL + 46 + idx * stepX;
          if (String(el.type || "").toUpperCase() === "OR" && Array.isArray(el.branches) && el.branches.length) {
            const brs = el.branches.slice(0, 4);
            const leftBar = cx - 34, rightBar = cx + 34;
            svg += `<line x1="${lastX}" y1="${y0}" x2="${leftBar}" y2="${y0}" stroke="${wireCol}" stroke-width="1.8"/>`;
            const botY = y0 + (brs.length - 1) * 38;
            svg += `<line x1="${leftBar}" y1="${y0}" x2="${leftBar}" y2="${botY}" stroke="${wireCol}" stroke-width="1.8"/>`;
            svg += `<line x1="${rightBar}" y1="${y0}" x2="${rightBar}" y2="${botY}" stroke="${wireCol}" stroke-width="1.8"/>`;
            brs.forEach((b, bi) => {
              const by = y0 + bi * 38;
              svg += `<line x1="${leftBar}" y1="${by}" x2="${cx - 28}" y2="${by}" stroke="${wireCol}" stroke-width="1.8"/>`;
              svg += `<line x1="${cx + 28}" y1="${by}" x2="${rightBar}" y2="${by}" stroke="${wireCol}" stroke-width="1.8"/>`;
              svg += drawElem(b, cx, by);
            });
            lastX = rightBar;
          } else {
            const half = (String(el.type || "NO").toUpperCase() === "NO" || String(el.type || "NO").toUpperCase() === "NC") ? 28 : 32;
            svg += `<line x1="${lastX}" y1="${y0}" x2="${cx - half}" y2="${y0}" stroke="${wireCol}" stroke-width="1.8"/>`;
            svg += drawElem(el, cx, y0);
            lastX = cx + half;
          }
        });

        if (coil) {
          const coilX = railR - 46;
          svg += `<line x1="${lastX}" y1="${y0}" x2="${coilX - 28}" y2="${y0}" stroke="${wireCol}" stroke-width="1.8"/>`;
          svg += drawElem(coil, coilX, y0);
          svg += `<line x1="${coilX + 28}" y1="${y0}" x2="${railR}" y2="${y0}" stroke="${wireCol}" stroke-width="1.8"/>`;
        } else {
          svg += `<line x1="${lastX}" y1="${y0}" x2="${railR}" y2="${y0}" stroke="${wireCol}" stroke-width="1.8"/>`;
        }

        curY += rungHeights[rIdx] - (rg.comment ? 18 : 0);
      });

      svg += "</svg>";
      return svg;
    }

    function buildLadderWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "ladder";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      let title = "Sơ đồ PLC Ladder";
      try { const o = JSON.parse(raw); if (o && o.title) title = o.title; } catch {}
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>┤├ ${escapeHtml(title)}</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      const renderFn = () => { body.innerHTML = renderLadderSvg(raw, false); };
      renderFn();
      card._rerenderTheme = renderFn;
      card.append(head, body);
      return card;
    }

    // =========================================================================
    // 5. Interactive 2D Robot Arm Kinematics (2R / 3R Planar FK + Trail)
    // =========================================================================
    function drawRobot2dToCanvas(canvas, cfg, anglesDeg, trail, forceLight = false) {
      if (!cfg || typeof cfg !== "object") return;
      const isLight = forceLight || document.body.classList.contains("light");
      const dpr = Math.max(window.devicePixelRatio || 1, forceLight ? 2 : 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 290;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = isLight ? "#FFFFFF" : "#1F2233";
      const gridCol = isLight ? "#E2E8F0" : "#363A4F";
      const axisCol = isLight ? "#94A3B8" : "#5B6078";
      const linkCol = isLight ? "#2B5EA7" : "#8AADF4";
      const eeCol = isLight ? "#B0446F" : "#F5BDE6";
      const txtCol = isLight ? "#221E1A" : "#A6ADC8";

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const links = (Array.isArray(cfg.links) ? cfg.links : [1.0, 0.8])
        .slice(0, 4)
        .map((v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 1.0; });
      const totalL = links.reduce((a, b) => a + b, 0) || 2;
      const scale = (Math.min(cssW, cssH) * 0.41) / totalL;
      const ox = cssW * 0.5;
      const oy = cssH * 0.56;

      ctx.strokeStyle = gridCol;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(ox, oy, totalL * scale, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = axisCol;
      ctx.beginPath(); ctx.moveTo(20, oy); ctx.lineTo(cssW - 20, oy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ox, 16); ctx.lineTo(ox, cssH - 16); ctx.stroke();

      const pts = [[0, 0]];
      let cumRad = 0, x = 0, y = 0;
      for (let i = 0; i < links.length; i++) {
        cumRad += ((Number(anglesDeg[i]) || 0) * Math.PI) / 180;
        x += links[i] * Math.cos(cumRad);
        y += links[i] * Math.sin(cumRad);
        pts.push([x, y]);
      }

      const toPx = (wx, wy) => [ox + wx * scale, oy - wy * scale];

      if (trail && trail.length > 1) {
        ctx.strokeStyle = eeCol;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        trail.forEach(([tx, ty], i) => {
          const [px, py] = toPx(tx, ty);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.fillStyle = axisCol;
      ctx.fillRect(ox - 16, oy + 4, 32, 8);

      ctx.strokeStyle = linkCol;
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach(([wx, wy], i) => {
        const [px, py] = toPx(wx, wy);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();

      pts.forEach(([wx, wy], i) => {
        const [px, py] = toPx(wx, wy);
        const isEE = i === pts.length - 1;
        ctx.fillStyle = isEE ? eeCol : bg;
        ctx.strokeStyle = isEE ? eeCol : linkCol;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, isEE ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });

      const phiDeg = ((cumRad * 180) / Math.PI) % 360;
      ctx.fillStyle = txtCol;
      ctx.font = "11.5px Consolas, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`EE: x = ${x.toFixed(3)}, y = ${y.toFixed(3)}, φ = ${phiDeg.toFixed(1)}°`, 12, 20);
      ctx.fillText(`Links: [${links.join(", ")}]`, 12, cssH - 10);
    }

    function buildRobot2dWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-robot-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "robot2d";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;

      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        card.innerHTML = `<div class="qp-widget-head"><span>🦾 Robot2D (JSON lỗi)</span></div><div class="qp-chart-body"><pre><code>${escapeHtml(String(e))}</code></pre></div>`;
        return card;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
        card.innerHTML = `<div class="qp-widget-head"><span>🦾 Robot2D (JSON không hợp lệ)</span></div>`;
        return card;
      }

      const links = (Array.isArray(cfg.links) ? cfg.links : [1.0, 0.8]).slice(0, 4);
      const initAngles = Array.isArray(cfg.angles) ? cfg.angles : links.map((_, i) => i === 0 ? 35 : -45);
      const angles = links.map((_, i) => Number.isFinite(Number(initAngles[i])) ? Number(initAngles[i]) : 0);
      const trail = [];

      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>🦾 ${escapeHtml(cfg.title || "Động học tay máy Robot 2D")}</span>`;
      const btnBox = document.createElement("div");
      btnBox.style.cssText = "display:flex;gap:5px;";
      const clrBtn = document.createElement("button");
      clrBtn.className = "qp-cbtn";
      clrBtn.textContent = "Xóa vết";
      const resetBtn = document.createElement("button");
      resetBtn.className = "qp-cbtn";
      resetBtn.textContent = "↺ Mặc định";
      btnBox.append(clrBtn, resetBtn);
      head.appendChild(btnBox);

      const body = document.createElement("div");
      body.className = "qp-chart-body";
      const canvas = document.createElement("canvas");
      canvas.className = "qp-chart-canvas";
      canvas.style.height = "290px";
      body.appendChild(canvas);

      const recordEE = () => {
        let cum = 0, x = 0, y = 0;
        for (let i = 0; i < links.length; i++) {
          const l = Number(links[i]) > 0 ? Number(links[i]) : 1;
          cum += (angles[i] * Math.PI) / 180;
          x += l * Math.cos(cum);
          y += l * Math.sin(cum);
        }
        trail.push([x, y]);
        if (trail.length > 180) trail.shift();
      };

      const sGrid = document.createElement("div");
      sGrid.className = "qp-chart-sliders";
      const inputs = [];
      links.forEach((_, idx) => {
        const def = angles[idx];
        const row = document.createElement("div");
        row.className = "qp-slider-row";
        const top = document.createElement("div");
        top.className = "qp-slider-top";
        const lbl = document.createElement("span");
        lbl.textContent = `Khớp θ${idx + 1} (độ)`;
        const valSpan = document.createElement("strong");
        valSpan.textContent = `${def}°`;
        top.append(lbl, valSpan);

        const inp = document.createElement("input");
        inp.type = "range";
        inp.min = "-180"; inp.max = "180"; inp.step = "1";
        inp.value = String(def);
        inp.addEventListener("input", () => {
          angles[idx] = Number(inp.value);
          valSpan.textContent = `${angles[idx]}°`;
          recordEE();
          drawRobot2dToCanvas(canvas, cfg, angles, trail, false);
        });
        inputs.push({ inp, valSpan, def });
        row.append(top, inp);
        sGrid.appendChild(row);
      });
      body.appendChild(sGrid);

      clrBtn.onclick = () => { trail.length = 0; drawRobot2dToCanvas(canvas, cfg, angles, trail, false); };
      resetBtn.onclick = () => {
        trail.length = 0;
        inputs.forEach((it, i) => {
          angles[i] = it.def;
          it.inp.value = String(it.def);
          it.valSpan.textContent = `${it.def}°`;
        });
        drawRobot2dToCanvas(canvas, cfg, angles, trail, false);
      };

      card._redrawChart = (forceLight) => drawRobot2dToCanvas(canvas, cfg, angles, trail, forceLight);
      card._robotAngles = angles;
      card._robotTrail = trail;
      card.append(head, body);
      requestAnimationFrame(() => drawRobot2dToCanvas(canvas, cfg, angles, trail, false));
      return card;
    }

    // =========================================================================
    // 6. Register Bitfield Diagram (8/16/32-bit Pure SVG)
    // =========================================================================
    function renderBitfieldSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Bitfield JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Bitfield JSON cần là object { reg: [...] }</em>";
      const fields = (Array.isArray(cfg.reg) ? cfg.reg : []).filter((f) => f && typeof f === "object" && Number(f.bits) > 0).slice(0, 32);
      if (!fields.length) return "<em>Chưa có trường bit nào</em>";

      const isLight = forceLight || document.body.classList.contains("light");
      const totalBits = fields.reduce((s, f) => s + Math.min(32, Math.max(1, parseInt(f.bits, 10) || 1)), 0);
      const W = 680;
      const padX = 14, boxY = 24, boxH = 44;
      const usableW = W - padX * 2;
      const H = boxY + boxH + 26;

      const fills = isLight
        ? ["#EEF3FA", "#FCE7F3", "#E0F2FE", "#F1F5F9"]
        : ["rgba(138,173,244,0.16)", "rgba(245,189,230,0.16)", "rgba(166,173,200,0.14)", "rgba(54,58,79,0.55)"];
      const strokes = isLight ? ["#2B5EA7", "#B0446F", "#0284C7", "#64748B"] : ["#8AADF4", "#F5BDE6", "#A6ADC8", "#5B6078"];
      const txtCol = isLight ? "#221E1A" : "#A6ADC8";
      const dimCol = isLight ? "#64748B" : "#9399B2";

      const ordered = cfg.lsbFirst ? [...fields].reverse() : fields;
      let curBitHigh = totalBits - 1;
      let curX = padX;

      let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Consolas,monospace;font-size:11.5px;">`;
      ordered.forEach((f, idx) => {
        const b = Math.min(32, Math.max(1, parseInt(f.bits, 10) || 1));
        const bw = (b / totalBits) * usableW;
        const lowBit = curBitHigh - b + 1;
        const isRes = !f.name || /^res/i.test(String(f.name));
        const ci = isRes ? 3 : (idx % 3);
        svg += `<rect x="${curX.toFixed(1)}" y="${boxY}" width="${bw.toFixed(1)}" height="${boxH}" fill="${fills[ci]}" stroke="${strokes[ci]}" stroke-width="1.5"/>`;
        if (b === 1) {
          svg += `<text x="${(curX + bw / 2).toFixed(1)}" y="${boxY - 6}" text-anchor="middle" fill="${dimCol}" font-size="10">${curBitHigh}</text>`;
        } else {
          svg += `<text x="${(curX + 4).toFixed(1)}" y="${boxY - 6}" text-anchor="start" fill="${dimCol}" font-size="10">${curBitHigh}</text>`;
          svg += `<text x="${(curX + bw - 4).toFixed(1)}" y="${boxY - 6}" text-anchor="end" fill="${dimCol}" font-size="10">${lowBit}</text>`;
        }
        const maxNameChars = Math.max(2, Math.floor((bw - 4) / 6.8));
        const name = escapeHtml(truncSvg(f.name || "—", maxNameChars));
        const fs = bw < 34 ? "9.5" : "11.5";
        svg += `<text x="${(curX + bw / 2).toFixed(1)}" y="${boxY + boxH / 2 + 4}" text-anchor="middle" fill="${isRes ? dimCol : txtCol}" font-size="${fs}" font-weight="${isRes ? "400" : "700"}">${name}</text>`;
        if (f.attr && bw >= 26) {
          svg += `<text x="${(curX + bw / 2).toFixed(1)}" y="${boxY + boxH + 15}" text-anchor="middle" fill="${dimCol}" font-size="9.5">${escapeHtml(truncSvg(f.attr, maxNameChars))}</text>`;
        }
        curX += bw;
        curBitHigh -= b;
      });
      svg += "</svg>";
      return svg;
    }

    function buildBitfieldWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "bitfield";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      let title = "Thanh ghi Bitfield";
      try { const o = JSON.parse(raw); if (o && o.title) title = o.title; } catch {}
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>01 ${escapeHtml(title)}</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      const renderFn = () => { body.innerHTML = renderBitfieldSvg(raw, false); };
      renderFn();
      card._rerenderTheme = renderFn;
      card.append(head, body);
      return card;
    }

    // =========================================================================
    // 7. 2D Vector Field & Phase Portrait (Click to drop RK4 trajectory)
    // =========================================================================
    function drawVecfieldToCanvas(canvas, cfg, paramVals, seeds, forceLight = false) {
      if (!cfg || typeof cfg !== "object") return null;
      const isLight = forceLight || document.body.classList.contains("light");
      const dpr = Math.max(window.devicePixelRatio || 1, forceLight ? 2 : 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 290;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = isLight ? "#FFFFFF" : "#1F2233";
      const gridCol = isLight ? "#E2E8F0" : "#363A4F";
      const arrowCol = isLight ? "#2B5EA7" : "#8AADF4";
      const trajCol = isLight ? "#B0446F" : "#F5BDE6";
      const txtCol = isLight ? "#334155" : "#A6ADC8";

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const pad = { l: 46, r: 16, t: 16, b: 30 };
      const pw = Math.max(40, cssW - pad.l - pad.r);
      const ph = Math.max(40, cssH - pad.t - pad.b);
      const xMin = Number.isFinite(Number(cfg.x && cfg.x.min)) ? Number(cfg.x.min) : -4;
      const xMax = Number.isFinite(Number(cfg.x && cfg.x.max)) && Number(cfg.x.max) > xMin ? Number(cfg.x.max) : xMin + 8;
      const yMin = Number.isFinite(Number(cfg.y && cfg.y.min)) ? Number(cfg.y.min) : -4;
      const yMax = Number.isFinite(Number(cfg.y && cfg.y.max)) && Number(cfg.y.max) > yMin ? Number(cfg.y.max) : yMin + 8;

      const tx = (x) => pad.l + ((x - xMin) / (xMax - xMin)) * pw;
      const ty = (y) => pad.t + (1 - (y - yMin) / (yMax - yMin)) * ph;

      ctx.strokeStyle = gridCol;
      ctx.lineWidth = 1;
      ctx.font = "10.5px Consolas, monospace";
      ctx.fillStyle = txtCol;
      for (let g = 0; g <= 4; g++) {
        const gx = pad.l + (pw * g) / 4;
        const gy = pad.t + (ph * g) / 4;
        ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
        ctx.textAlign = "center";
        ctx.fillText(Number((xMin + ((xMax - xMin) * g) / 4).toFixed(1)).toString(), gx, pad.t + ph + 14);
        ctx.textAlign = "right";
        ctx.fillText(Number((yMax - ((yMax - yMin) * g) / 4).toFixed(1)).toString(), pad.l - 6, gy + 3.5);
      }

      const dxExpr = String(cfg.dx || "y");
      const dyExpr = String(cfg.dy || "-x - d*y");
      const nx = 17, ny = 11;
      const arrowLen = Math.min(pw / nx, ph / ny) * 0.62;

      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.l, pad.t, pw, ph);
      ctx.clip();

      ctx.strokeStyle = arrowCol;
      ctx.fillStyle = arrowCol;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.72;
      for (let i = 0; i < nx; i++) {
        const xv = xMin + ((i + 0.5) / nx) * (xMax - xMin);
        for (let j = 0; j < ny; j++) {
          const yv = yMin + ((j + 0.5) / ny) * (yMax - yMin);
          const vx = eval2DExpr(dxExpr, xv, yv, paramVals);
          const vy = eval2DExpr(dyExpr, xv, yv, paramVals);
          const mag = Math.hypot(vx, vy);
          if (!Number.isFinite(mag) || mag < 1e-6) continue;
          const ux = vx / mag, uy = -vy / mag;
          const px = tx(xv), py = ty(yv);
          const x2 = px + ux * arrowLen, y2 = py + uy * arrowLen;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x2, y2); ctx.stroke();
          const ang = Math.atan2(uy, ux);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - 5 * Math.cos(ang - 0.5), y2 - 5 * Math.sin(ang - 0.5));
          ctx.lineTo(x2 - 5 * Math.cos(ang + 0.5), y2 - 5 * Math.sin(ang + 0.5));
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      const dt = 0.04;
      const steps = 220;
      ctx.strokeStyle = trajCol;
      ctx.lineWidth = 2;
      for (const [sx, sy] of seeds) {
        if (!Number.isFinite(sx) || !Number.isFinite(sy)) continue;
        let x = sx, y = sy;
        ctx.beginPath();
        ctx.moveTo(tx(x), ty(y));
        for (let k = 0; k < steps; k++) {
          const k1x = eval2DExpr(dxExpr, x, y, paramVals), k1y = eval2DExpr(dyExpr, x, y, paramVals);
          const k2x = eval2DExpr(dxExpr, x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, paramVals);
          const k2y = eval2DExpr(dyExpr, x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, paramVals);
          const k3x = eval2DExpr(dxExpr, x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, paramVals);
          const k3y = eval2DExpr(dyExpr, x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, paramVals);
          const k4x = eval2DExpr(dxExpr, x + dt * k3x, y + dt * k3y, paramVals);
          const k4y = eval2DExpr(dyExpr, x + dt * k3x, y + dt * k3y, paramVals);
          const nx2 = x + (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
          const ny2 = y + (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
          if (!Number.isFinite(nx2) || !Number.isFinite(ny2) || Math.abs(nx2) > 1e4 || Math.abs(ny2) > 1e4) break;
          x = nx2; y = ny2;
          ctx.lineTo(tx(x), ty(y));
        }
        ctx.stroke();
        ctx.fillStyle = trajCol;
        ctx.beginPath(); ctx.arc(tx(sx), ty(sy), 3.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = txtCol;
      ctx.textAlign = "left";
      ctx.fillText("Click lên đồ thị để thả quỹ đạo pha", pad.l + 4, cssH - 4);
      return { pad, pw, ph, xMin, xMax, yMin, yMax };
    }

    function buildVecfieldWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-vecfield-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "vecfield";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;

      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        card.innerHTML = `<div class="qp-widget-head"><span>↗ Vecfield (JSON lỗi)</span></div><div class="qp-chart-body"><pre><code>${escapeHtml(String(e))}</code></pre></div>`;
        return card;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
        card.innerHTML = `<div class="qp-widget-head"><span>↗ Vecfield (JSON không hợp lệ)</span></div>`;
        return card;
      }

      const paramVals = {};
      const initSeeds = Array.isArray(cfg.seeds)
        ? cfg.seeds.filter((p) => Array.isArray(p) && p.length >= 2).slice(0, 12).map((p) => [Number(p[0]), Number(p[1])])
        : [[2.5, 0]];
      const seeds = initSeeds.map((p) => [...p]);

      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>↗ ${escapeHtml(cfg.title || "Trường vector & Quỹ đạo pha")}</span>`;
      const clrBtn = document.createElement("button");
      clrBtn.className = "qp-cbtn";
      clrBtn.textContent = "↺ Xóa quỹ đạo";
      head.appendChild(clrBtn);

      const body = document.createElement("div");
      body.className = "qp-chart-body";
      const canvas = document.createElement("canvas");
      canvas.className = "qp-chart-canvas";
      canvas.style.height = "290px";
      canvas.style.cursor = "crosshair";
      body.appendChild(canvas);

      let lastBox = null;
      const redraw = (forceLight = false) => { lastBox = drawVecfieldToCanvas(canvas, cfg, paramVals, seeds, forceLight); };

      canvas.addEventListener("click", (e) => {
        if (!lastBox) return;
        const r = canvas.getBoundingClientRect();
        const px = e.clientX - r.left, py = e.clientY - r.top;
        const { pad, pw, ph, xMin, xMax, yMin, yMax } = lastBox;
        if (px < pad.l || px > pad.l + pw || py < pad.t || py > pad.t + ph) return;
        const wx = xMin + ((px - pad.l) / pw) * (xMax - xMin);
        const wy = yMax - ((py - pad.t) / ph) * (yMax - yMin);
        seeds.push([wx, wy]);
        if (seeds.length > 16) seeds.shift();
        redraw(false);
      });

      const sliders = (Array.isArray(cfg.sliders) ? cfg.sliders : [])
        .filter((sl) => sl && typeof sl === "object" && typeof sl.name === "string" && sl.name.trim());
      if (sliders.length) {
        const sGrid = document.createElement("div");
        sGrid.className = "qp-chart-sliders";
        sliders.forEach((sl) => {
          const sMin = Number.isFinite(Number(sl.min)) ? Number(sl.min) : 0;
          const sMax = Number.isFinite(Number(sl.max)) && Number(sl.max) > sMin ? Number(sl.max) : sMin + 10;
          const sStep = Number.isFinite(Number(sl.step)) && Number(sl.step) > 0 ? Number(sl.step) : 0.1;
          const rawVal = Number(sl.value != null ? sl.value : sMin);
          const val0 = Number.isFinite(rawVal) ? Math.max(sMin, Math.min(sMax, rawVal)) : sMin;
          const key = sl.name.trim();
          paramVals[key] = val0;
          const row = document.createElement("div");
          row.className = "qp-slider-row";
          const top = document.createElement("div");
          top.className = "qp-slider-top";
          const lbl = document.createElement("span");
          lbl.textContent = sl.label ? `${sl.label} (${key})` : key;
          const valSpan = document.createElement("strong");
          valSpan.textContent = String(val0);
          top.append(lbl, valSpan);

          const inp = document.createElement("input");
          inp.type = "range";
          inp.min = String(sMin); inp.max = String(sMax); inp.step = String(sStep);
          inp.value = String(val0);
          inp.addEventListener("input", () => {
            paramVals[key] = Number(inp.value);
            valSpan.textContent = String(paramVals[key]);
            redraw(false);
          });
          row.append(top, inp);
          sGrid.appendChild(row);
        });
        body.appendChild(sGrid);
      }

      clrBtn.onclick = () => { seeds.length = 0; initSeeds.forEach((p) => seeds.push([...p])); redraw(false); };
      card._redrawChart = (forceLight) => redraw(forceLight);
      card._chartParams = paramVals;
      card._vecSeeds = seeds;
      card.append(head, body);
      requestAnimationFrame(() => redraw(false));
      return card;
    }

    // =========================================================================
    // 8. IC / Board Pinout Diagram (Pure SVG)
    // =========================================================================
    function renderPinoutSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Pinout JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Pinout JSON cần là object { left: [...], right: [...] }</em>";
      const left = (Array.isArray(cfg.left) ? cfg.left : []).slice(0, 32);
      const right = (Array.isArray(cfg.right) ? cfg.right : []).slice(0, 32);
      const rows = Math.max(left.length, right.length, 1);

      const isLight = forceLight || document.body.classList.contains("light");
      const chipFill = isLight ? "#ECE8DF" : "#2B2F44";
      const chipStroke = isLight ? "#2B5EA7" : "#8AADF4";
      const txtCol = isLight ? "#221E1A" : "#A6ADC8";
      const dimCol = isLight ? "#64748B" : "#9399B2";
      const typeColors = isLight
        ? { VCC: "#B0446F", GND: "#475569", GPIO: "#2B5EA7", PWM: "#0284C7", ADC: "#7C3AED", COMM: "#0F766E" }
        : { VCC: "#F5BDE6", GND: "#6C7086", GPIO: "#8AADF4", PWM: "#91D7E3", ADC: "#C6A0F6", COMM: "#A6ADC8" };

      const W = 680, rowH = 26, chipW = 160;
      const chipX = (W - chipW) / 2, chipY = 18, chipH = rows * rowH + 22;
      const H = chipY + chipH + 16;

      let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Consolas,monospace;font-size:11.5px;">`;
      svg += `<rect x="${chipX}" y="${chipY}" width="${chipW}" height="${chipH}" rx="10" fill="${chipFill}" stroke="${chipStroke}" stroke-width="2"/>`;
      svg += `<path d="M ${W / 2 - 14} ${chipY} A 14 14 0 0 0 ${W / 2 + 14} ${chipY}" fill="none" stroke="${chipStroke}" stroke-width="1.8"/>`;
      svg += `<text x="${W / 2}" y="${chipY + chipH / 2 + 4}" text-anchor="middle" fill="${txtCol}" font-weight="700" font-size="13">${escapeHtml(String(cfg.chip || cfg.title || "IC / BOARD"))}</text>`;

      const drawPin = (p, isRight, rIdx) => {
        if (!p || typeof p !== "object") return "";
        const py = chipY + 22 + rIdx * rowH;
        const kind = String(p.type || "GPIO").toUpperCase();
        const col = typeColors[kind] || chipStroke;
        const pinNo = escapeHtml(truncSvg(p.pin ?? (rIdx + 1), 4));
        const name = escapeHtml(truncSvg(p.name || "", 10));
        const func = p.func ? escapeHtml(truncSvg(p.func, 16)) : "";
        let s = "";
        if (!isRight) {
          s += `<line x1="${chipX - 24}" y1="${py}" x2="${chipX}" y2="${py}" stroke="${col}" stroke-width="2.2"/>`;
          s += `<circle cx="${chipX - 24}" cy="${py}" r="4" fill="${col}"/>`;
          s += `<text x="${chipX + 8}" y="${py + 4}" text-anchor="start" fill="${dimCol}" font-size="10">${pinNo}</text>`;
          s += `<text x="${chipX - 34}" y="${py + 4}" text-anchor="end" fill="${col}" font-weight="700">${name}</text>`;
          if (func) s += `<text x="${chipX - 108}" y="${py + 4}" text-anchor="end" fill="${dimCol}" font-size="10.5">${func}</text>`;
        } else {
          const rx = chipX + chipW;
          s += `<line x1="${rx}" y1="${py}" x2="${rx + 24}" y2="${py}" stroke="${col}" stroke-width="2.2"/>`;
          s += `<circle cx="${rx + 24}" cy="${py}" r="4" fill="${col}"/>`;
          s += `<text x="${rx - 8}" y="${py + 4}" text-anchor="end" fill="${dimCol}" font-size="10">${pinNo}</text>`;
          s += `<text x="${rx + 34}" y="${py + 4}" text-anchor="start" fill="${col}" font-weight="700">${name}</text>`;
          if (func) s += `<text x="${rx + 108}" y="${py + 4}" text-anchor="start" fill="${dimCol}" font-size="10.5">${func}</text>`;
        }
        return s;
      };

      for (let i = 0; i < rows; i++) {
        svg += drawPin(left[i], false, i);
        svg += drawPin(right[i], true, i);
      }
      svg += "</svg>";
      return svg;
    }

    function buildPinoutWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "pinout";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      let title = "Sơ đồ chân Pinout";
      try { const o = JSON.parse(raw); if (o && o.title) title = o.title; } catch {}
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>⊞ ${escapeHtml(title)}</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      const renderFn = () => { body.innerHTML = renderPinoutSvg(raw, false); };
      renderFn();
      card._rerenderTheme = renderFn;
      card.append(head, body);
      return card;
    }

    // =========================================================================
    // 9. Heatmap / Image Kernel / Fuzzy FAM Table (Pure SVG)
    // =========================================================================
    function renderHeatmapSvg(raw, forceLight = false) {
      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        return `<pre style="text-align:left;color:var(--mauve);"><code>Heatmap JSON lỗi: ${escapeHtml(String(e))}</code></pre>`;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return "<em>Heatmap JSON cần là object { data: [[...]] }</em>";
      const data = (Array.isArray(cfg.data) ? cfg.data : [])
        .filter((r) => Array.isArray(r))
        .slice(0, 20)
        .map((r) => r.slice(0, 20));
      if (!data.length) return "<em>Chưa có dữ liệu ma trận</em>";

      const isLight = forceLight || document.body.classList.contains("light");
      const rows = data.length;
      const cols = Math.max(1, ...data.map((r) => r.length));
      const rowLabels = Array.isArray(cfg.rows) ? cfg.rows : [];
      const colLabels = Array.isArray(cfg.cols) ? cfg.cols : [];

      let vMin = Infinity, vMax = -Infinity;
      for (const r of data) {
        for (const v of r) {
          const n = Number(v);
          if (Number.isFinite(n)) { if (n < vMin) vMin = n; if (n > vMax) vMax = n; }
        }
      }
      if (!Number.isFinite(vMin) || !Number.isFinite(vMax)) { vMin = 0; vMax = 1; }
      if (Math.abs(vMax - vMin) < 1e-6) { vMin -= 1; vMax += 1; }

      const padL = rowLabels.length ? 76 : 18;
      const padT = colLabels.length ? 30 : 16;
      const cellW = Math.max(34, Math.min(72, Math.floor((580 - padL) / cols)));
      const cellH = Math.max(30, Math.min(48, Math.floor(320 / rows)));
      const W = padL + cols * cellW + 18;
      const H = padT + rows * cellH + 16;

      const c0 = isLight ? [238, 243, 250] : [38, 42, 64];
      const c1 = isLight ? [43, 94, 167] : [138, 173, 244];
      const c2 = isLight ? [176, 68, 111] : [245, 189, 230];
      const borderCol = isLight ? "#CBD5E1" : "#363A4F";
      const txtCol = isLight ? "#221E1A" : "#E6E9F5";
      const dimCol = isLight ? "#475569" : "#9399B2";

      const maxCellChars = Math.max(3, Math.floor((cellW - 6) / 7.2));
      let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Consolas,monospace;font-size:12px;">`;
      for (let c = 0; c < cols; c++) {
        if (colLabels[c] != null) {
          svg += `<text x="${padL + c * cellW + cellW / 2}" y="${padT - 9}" text-anchor="middle" fill="${dimCol}" font-weight="600">${escapeHtml(truncSvg(colLabels[c], maxCellChars))}</text>`;
        }
      }
      for (let r = 0; r < rows; r++) {
        const cy = padT + r * cellH;
        if (rowLabels[r] != null) {
          svg += `<text x="${padL - 8}" y="${cy + cellH / 2 + 4}" text-anchor="end" fill="${dimCol}" font-weight="600">${escapeHtml(truncSvg(rowLabels[r], 9))}</text>`;
        }
        for (let c = 0; c < cols; c++) {
          const cx = padL + c * cellW;
          const rawV = data[r][c];
          const n = Number(rawV);
          const t = Number.isFinite(n) ? (n - vMin) / (vMax - vMin) : 0.5;
          const lerp = (a, b, u) => Math.round(a + (b - a) * u);
          const [rr, gg, bb] = t < 0.5
            ? [lerp(c0[0], c1[0], t * 2), lerp(c0[1], c1[1], t * 2), lerp(c0[2], c1[2], t * 2)]
            : [lerp(c1[0], c2[0], (t - 0.5) * 2), lerp(c1[1], c2[1], (t - 0.5) * 2), lerp(c1[2], c2[2], (t - 0.5) * 2)];
          const cellTxt = (isLight && t > 0.55) ? "#FFFFFF" : (!isLight && t > 0.65 ? "#1F2233" : txtCol);
          svg += `<rect x="${cx}" y="${cy}" width="${cellW}" height="${cellH}" rx="3" fill="rgb(${rr},${gg},${bb})" stroke="${borderCol}" stroke-width="1"/>`;
          svg += `<text x="${cx + cellW / 2}" y="${cy + cellH / 2 + 4}" text-anchor="middle" fill="${cellTxt}" font-weight="600">${escapeHtml(rawV != null ? truncSvg(rawV, maxCellChars) : "")}</text>`;
        }
      }
      svg += "</svg>";
      return svg;
    }

    function buildHeatmapWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "heatmap";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      let title = "Ma trận nhiệt / Kernel";
      try { const o = JSON.parse(raw); if (o && o.title) title = o.title; } catch {}
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>▦ ${escapeHtml(title)}</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      const renderFn = () => { body.innerHTML = renderHeatmapSvg(raw, false); };
      renderFn();
      card._rerenderTheme = renderFn;
      card.append(head, body);
      return card;
    }

    function buildChartWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-chart-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "chart";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;

      let cfg;
      try { cfg = JSON.parse(raw); } catch (e) {
        card.innerHTML = `<div class="qp-widget-head"><span>📈 Chart (JSON lỗi)</span></div><div class="qp-chart-body"><pre><code>${escapeHtml(String(e))}</code></pre></div>`;
        return card;
      }
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
        card.innerHTML = `<div class="qp-widget-head"><span>📈 Chart (JSON không hợp lệ)</span></div>`;
        return card;
      }

      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>📈 ${escapeHtml(cfg.title || "Đồ thị tương tác")}</span>`;
      const resetBtn = document.createElement("button");
      resetBtn.className = "qp-cbtn";
      resetBtn.textContent = "↺ Mặc định";
      head.appendChild(resetBtn);

      const body = document.createElement("div");
      body.className = "qp-chart-body";
      const canvas = document.createElement("canvas");
      canvas.className = "qp-chart-canvas";
      if (String(cfg.mode || "").toLowerCase() === "bode") canvas.style.height = "300px";
      body.appendChild(canvas);

      const paramVals = {};
      const sliders = (Array.isArray(cfg.sliders) ? cfg.sliders : [])
        .filter((sl) => sl && typeof sl === "object" && typeof sl.name === "string" && sl.name.trim());
      const sliderInputs = [];
      if (sliders.length) {
        const sGrid = document.createElement("div");
        sGrid.className = "qp-chart-sliders";
        sliders.forEach((sl) => {
          const sMin = Number.isFinite(Number(sl.min)) ? Number(sl.min) : 0;
          const sMax = Number.isFinite(Number(sl.max)) && Number(sl.max) > sMin ? Number(sl.max) : sMin + 10;
          const sStep = Number.isFinite(Number(sl.step)) && Number(sl.step) > 0 ? Number(sl.step) : 0.1;
          const rawVal = Number(sl.value != null ? sl.value : sMin);
          const val0 = Number.isFinite(rawVal) ? Math.max(sMin, Math.min(sMax, rawVal)) : sMin;
          const key = sl.name.trim();
          paramVals[key] = val0;
          const row = document.createElement("div");
          row.className = "qp-slider-row";
          const top = document.createElement("div");
          top.className = "qp-slider-top";
          const lbl = document.createElement("span");
          lbl.textContent = sl.label ? `${sl.label} (${key})` : key;
          const valSpan = document.createElement("strong");
          valSpan.textContent = String(val0);
          top.append(lbl, valSpan);

          const inp = document.createElement("input");
          inp.type = "range";
          inp.min = String(sMin);
          inp.max = String(sMax);
          inp.step = String(sStep);
          inp.value = String(val0);
          inp.addEventListener("input", () => {
            const v = Number(inp.value);
            paramVals[key] = v;
            valSpan.textContent = String(v);
            drawChartToCanvas(canvas, cfg, paramVals);
          });
          sliderInputs.push({ inp, valSpan, name: key, def: val0 });
          row.append(top, inp);
          sGrid.appendChild(row);
        });
        body.appendChild(sGrid);
      }

      resetBtn.onclick = () => {
        sliderInputs.forEach((it) => {
          it.inp.value = String(it.def);
          it.valSpan.textContent = String(it.def);
          paramVals[it.name] = it.def;
        });
        drawChartToCanvas(canvas, cfg, paramVals);
      };

      card._redrawChart = (forceLight) => drawChartToCanvas(canvas, cfg, paramVals, forceLight);
      card._chartCfg = cfg;
      card._chartParams = paramVals;
      card.append(head, body);
      requestAnimationFrame(() => drawChartToCanvas(canvas, cfg, paramVals));
      return card;
    }

    async function renderMermaidInto(box, raw, forceLight = false) {
      try {
        await ensureMermaid();
        const isLight = forceLight || document.body.classList.contains("light");
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isLight ? "default" : "dark",
          themeVariables: isLight ? {
            primaryColor: "#E8EFF9",
            primaryBorderColor: "#2B5EA7",
            primaryTextColor: "#221E1A",
            lineColor: "#2B5EA7"
          } : {
            primaryColor: "#2B2F44",
            primaryBorderColor: "#8AADF4",
            primaryTextColor: "#A6ADC8",
            lineColor: "#8AADF4",
            secondaryColor: "#363A4F",
            tertiaryColor: "#1F2233",
            background: "#1F2233"
          }
        });
        const id = "mmd_" + (++_mermaidSeq);
        const { svg } = await mermaid.render(id, raw);
        box.innerHTML = svg;
      } catch (e) {
        box.innerHTML = `<pre style="text-align:left;color:var(--mauve);"><code>Mermaid error: ${escapeHtml(String(e))}</code></pre>`;
      }
    }

    function buildMermaidWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "mermaid";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>❖ Sơ đồ Mermaid</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body qp-mermaid-box";
      body.textContent = "Đang vẽ sơ đồ...";
      card.append(head, body);
      card._rerenderMermaid = () => renderMermaidInto(body, raw, false);
      renderMermaidInto(body, raw, false);
      return card;
    }

    function buildSvgWidget(raw, lang) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-diagram-card";
      card.setAttribute("contenteditable", "false");
      card.dataset.wkind = "svg";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      head.innerHTML = `<span>◇ Sơ đồ SVG</span>`;
      const body = document.createElement("div");
      body.className = "qp-diagram-body";
      body.innerHTML = sanitizeSvg(raw) || "<em>SVG không hợp lệ</em>";
      card.append(head, body);
      return card;
    }

    function parseStepsDeck(raw) {
      const trimmed = (raw || "").trim();
      if (trimmed.startsWith("{")) {
        try {
          const obj = JSON.parse(trimmed);
          if (obj && Array.isArray(obj.steps)) {
            return {
              title: obj.title || "Thẻ học từng bước",
              intro: "",
              steps: obj.steps.filter((s) => s && typeof s === "object").map((s, idx) => {
                let md = "";
                if (s.image) md += `![${s.label || ""}](${s.image})\n\n`;
                if (s.description) md += s.description + "\n\n";
                if (s.markdown) md += s.markdown + "\n\n";
                if (s.chart) md += "```chart\n" + JSON.stringify(s.chart, null, 2) + "\n```\n\n";
                return { title: s.label || `Bước ${idx + 1}`, body: md.trim() };
              })
            };
          }
        } catch {}
      }
      const lines = (raw || "").split(/\r?\n/);
      let title = "Thẻ học từng bước";
      const introLines = [];
      const steps = [];
      let curStep = null;
      let inFence = false;
      for (const ln of lines) {
        if (/^`{3,}/.test(ln.trim())) inFence = !inFence;
        if (!inFence && !curStep && /^#\s+/.test(ln) && title === "Thẻ học từng bước") {
          title = ln.replace(/^#\s+/, "").trim();
          continue;
        }
        if (!inFence && /^##(\s+.*)?$/.test(ln)) {
          if (curStep) steps.push(curStep);
          const stTitle = ln.replace(/^##\s*/, "").trim() || `Bước ${steps.length + 1}`;
          curStep = { title: stTitle, lines: [] };
          continue;
        }
        if (curStep) curStep.lines.push(ln);
        else introLines.push(ln);
      }
      if (curStep) steps.push(curStep);
      return {
        title,
        intro: introLines.join("\n").trim(),
        steps: steps.map((s) => ({ title: s.title, body: s.lines.join("\n").trim() }))
      };
    }

    function buildStepsWidget(raw, lang, mdFilePath) {
      const card = document.createElement("div");
      card.className = "qp-widget qp-steps-card";
      card.setAttribute("contenteditable", "false");
      card.setAttribute("tabindex", "0");
      card.dataset.wkind = "steps";
      card.dataset.wlang = lang;
      card.dataset.wraw = raw;

      const deck = parseStepsDeck(raw);
      const total = deck.steps.length;
      if (!total) {
        card.innerHTML = `<div class="qp-widget-head"><span>▤ ${escapeHtml(deck.title)}</span></div><div class="qp-steps-body"><em>Chưa có bước nào (dùng ## Tiêu đề bước).</em></div>`;
        return card;
      }

      let cur = 0;
      const head = document.createElement("div");
      head.className = "qp-widget-head";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = `▤ ${deck.title}`;
      const rightCtrl = document.createElement("div");
      rightCtrl.style.cssText = "display:flex;align-items:center;gap:6px;";
      const counter = document.createElement("span");
      counter.style.cssText = "font-family:var(--font-mono);font-size:11.5px;color:var(--text-dim);";
      const fsBtn = document.createElement("button");
      fsBtn.className = "qp-cbtn";
      fsBtn.textContent = "⤢ Phóng to";
      rightCtrl.append(counter, fsBtn);
      head.append(titleSpan, rightCtrl);

      let introEl = null;
      if (deck.intro) {
        introEl = document.createElement("div");
        introEl.className = "qp-steps-intro";
        introEl.innerHTML = marked.parse(deck.intro, { gfm: true, breaks: true });
        introEl.querySelectorAll("script, iframe, object, embed").forEach((n) => n.remove());
        introEl.querySelectorAll("*").forEach((n) => {
          for (const attr of Array.from(n.attributes)) {
            if (/^on/i.test(attr.name) || (/^(href|src)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value))) {
              n.removeAttribute(attr.name);
            }
          }
        });
      }

      const body = document.createElement("div");
      body.className = "qp-steps-body";

      const foot = document.createElement("div");
      foot.className = "qp-steps-foot";
      const prevBtn = document.createElement("button");
      prevBtn.className = "qp-cbtn";
      prevBtn.textContent = "◀ Trước";
      const dots = document.createElement("div");
      dots.className = "qp-steps-dots";
      const nextBtn = document.createElement("button");
      nextBtn.className = "qp-cbtn";
      nextBtn.textContent = "Tiếp ▶";
      foot.append(prevBtn, dots, nextBtn);

      const renderStep = () => {
        const st = deck.steps[cur];
        counter.textContent = `Bước ${cur + 1} / ${total}`;
        prevBtn.disabled = cur === 0;
        nextBtn.disabled = cur === total - 1;
        body.innerHTML = "";
        const h = document.createElement("div");
        h.className = "qp-steps-step-title";
        h.textContent = st.title;
        body.appendChild(h);
        const sub = buildVisualMarkdownDom(st.body, mdFilePath, true);
        sub.container.removeAttribute("contenteditable");
        sub.container.classList.remove("md-wysiwyg");
        body.appendChild(sub.container);

        dots.innerHTML = "";
        for (let k = 0; k < total; k++) {
          const d = document.createElement("button");
          d.className = "qp-step-dot" + (k === cur ? " active" : "");
          d.title = deck.steps[k].title;
          d.onclick = () => { cur = k; renderStep(); };
          dots.appendChild(d);
        }
      };

      prevBtn.onclick = () => { if (cur > 0) { cur--; renderStep(); } };
      nextBtn.onclick = () => { if (cur < total - 1) { cur++; renderStep(); } };
      fsBtn.onclick = () => {
        const on = card.classList.toggle("fullscreen");
        fsBtn.textContent = on ? "✕ Thu nhỏ" : "⤢ Phóng to";
        if (on) card.focus();
      };
      card.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); nextBtn.click(); }
        else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); prevBtn.click(); }
        else if (e.key === "Escape" && card.classList.contains("fullscreen")) {
          e.preventDefault();
          card.classList.remove("fullscreen");
          fsBtn.textContent = "⤢ Phóng to";
        }
      });

      card.appendChild(head);
      if (introEl) card.appendChild(introEl);
      card.append(body, foot);
      renderStep();
      return card;
    }

window.renderEulerWidgets = function(container, mdFilePath) {
  const LANG_RE = /^(chart|reze-chart|plot3d|chart3d|wave|wavedrom|diagram|reze-diagram|tree|reze-tree|ladder|plc|robot2d|arm2d|bitfield|reg|vecfield|phase|pinout|heatmap|matrix|mermaid|svg|steps|reze-steps)$/i;
  const pres = Array.from(container.querySelectorAll("pre"));
  for (const pre of pres) {
    if (pre.closest(".qp-widget")) continue;
    const code = pre.querySelector("code");
    if (!code) continue;
    const cls = Array.from(code.classList).find((c) => c.startsWith("language-"));
    if (!cls) continue;
    const lang = cls.slice("language-".length).toLowerCase();
    if (!LANG_RE.test(lang)) continue;
    const raw = (code.textContent || "").replace(/\r\n/g, "\n").replace(/\n$/, "");
    let el = null;
    try {
      if (lang === "chart" || lang === "reze-chart") el = buildChartWidget(raw, lang);
      else if (lang === "plot3d" || lang === "chart3d") el = buildPlot3dWidget(raw, lang);
      else if (lang === "wave" || lang === "wavedrom") el = buildWaveWidget(raw, lang);
      else if (lang === "diagram" || lang === "reze-diagram" || lang === "tree" || lang === "reze-tree") el = buildDiagramWidget(raw, lang);
      else if (lang === "ladder" || lang === "plc") el = buildLadderWidget(raw, lang);
      else if (lang === "robot2d" || lang === "arm2d") el = buildRobot2dWidget(raw, lang);
      else if (lang === "bitfield" || lang === "reg") el = buildBitfieldWidget(raw, lang);
      else if (lang === "vecfield" || lang === "phase") el = buildVecfieldWidget(raw, lang);
      else if (lang === "pinout") el = buildPinoutWidget(raw, lang);
      else if (lang === "heatmap" || lang === "matrix") el = buildHeatmapWidget(raw, lang);
      else if (lang === "mermaid") el = buildMermaidWidget(raw, lang);
      else if (lang === "svg") el = buildSvgWidget(raw, lang);
      else if (lang === "steps" || lang === "reze-steps") el = buildStepsWidget(raw, lang, mdFilePath || "");
    } catch (err) {
      console.error("Widget render error:", lang, err);
    }
    if (el) pre.replaceWith(el);
  }
};

window.refreshEulerThemeWidgets = function(root) {
  if (!root) return;
  root.querySelectorAll(".qp-chart-card, .qp-plot3d-card, .qp-robot-card, .qp-vecfield-card").forEach((c) => {
    if (typeof c._redrawChart === "function") c._redrawChart(false);
  });
  root.querySelectorAll(".qp-diagram-card").forEach((c) => {
    if (typeof c._rerenderMermaid === "function") c._rerenderMermaid();
    if (typeof c._rerenderTheme === "function") c._rerenderTheme();
  });
};
