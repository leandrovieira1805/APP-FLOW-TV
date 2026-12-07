import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = join(fileURLToPath(import.meta.url), "..");
const serverPath = join(__dirname, "dist", "server", "server.js");
const clientDir = join(__dirname, "dist", "client");
const assetsDir = join(clientDir, "assets");

if (existsSync(serverPath)) {
  let content = readFileSync(serverPath, "utf8");
  const oldBaseDir = `let baseDir = join(__filename$1, "..", "..")`;
  const newBaseDir = `let baseDir = join(__filename$1, "..", "..", "..")`;

  if (content.includes(oldBaseDir)) {
    content = content.replace(oldBaseDir, newBaseDir);
    writeFileSync(serverPath, content, "utf8");
    console.log("[postbuild] Fixed Nitro SSR baseDir path");
  } else {
    console.log("[postbuild] baseDir pattern not found, may already be fixed");
  }
}

try {
  const srcFunctions = join(__dirname, "functions");
  const destFunctions = join(__dirname, "dist", "client", "functions");
  if (existsSync(srcFunctions)) {
    import("node:fs").then(fs => {
      fs.cpSync(srcFunctions, destFunctions, { recursive: true, force: true });
      console.log("[postbuild] Copied functions/ to dist/client/functions/");
    }).catch(() => {});
  }
} catch (e) {
  console.error("[postbuild] Failed to copy functions:", e);
}
try {
  if (existsSync(assetsDir)) {
    const files = readdirSync(assetsDir);
    const cssFile = files.find(f => f.startsWith("styles-") && f.endsWith(".css")) || "";
    const mainJsFile = files.find(f => f.startsWith("index-") && f.endsWith(".js") && readFileSync(join(assetsDir, f), "utf8").includes("hydrateRoot")) 
                    || files.find(f => f.startsWith("index-") && f.endsWith(".js")) || "";

    const htmlContent = `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
  <head>
    <meta charset="UTF-8" />
    <base href="/" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <title>FLOW TV</title>
    <link rel="manifest" href="./manifest.json" />
    <link rel="icon" type="image/png" href="./favicon.png" />
    <style>html,body{background-color:#070C1E;color:#fff;margin:0;}</style>
    ${cssFile ? `<link rel="stylesheet" href="./assets/${cssFile}" />` : ""}
    <script>
      window.$_TSR = {
        buffer: [],
        initialized: true,
        router: {
          matches: [],
          manifest: undefined,
          dehydratedData: undefined,
          lastMatchId: undefined
        },
        h: function() {}
      };
    </script>
  </head>
  <body class="bg-background text-foreground antialiased overflow-x-hidden">
    <div id="root"></div>
    ${mainJsFile ? `<script type="module" src="./assets/${mainJsFile}"></script>` : ""}
  </body>
</html>`;

    writeFileSync(join(clientDir, "index.html"), htmlContent, "utf8");
    console.log(`[postbuild] Successfully generated dist/client/index.html for Capacitor (JS: ${mainJsFile}, CSS: ${cssFile})`);
  }
} catch (err) {
  console.error("[postbuild] Failed to generate Capacitor index.html:", err);
}

// Native Node.js CSS compatibility for Android TV WebViews (color-mix, oklch fallback)
const colorMap = {
  'var(--foreground)': [255, 255, 255],
  'var(--sidebar-foreground)': [255, 255, 255],
  'var(--sidebar-accent-foreground)': [255, 255, 255],
  'var(--card-foreground)': [255, 255, 255],
  'var(--popover-foreground)': [255, 255, 255],
  'var(--secondary-foreground)': [255, 255, 255],
  'var(--destructive-foreground)': [255, 255, 255],
  'var(--muted-foreground)': [148, 163, 184],
  'var(--background)': [7, 12, 30],
  'var(--card)': [18, 26, 51],
  'var(--sidebar)': [9, 14, 35],
  'var(--sidebar-accent)': [23, 34, 66],
  'var(--sidebar-border)': [32, 45, 79],
  'var(--primary)': [0, 229, 255],
  'var(--primary-foreground)': [4, 8, 24],
  'var(--secondary)': [26, 36, 61],
  'var(--muted)': [26, 36, 61],
  'var(--border)': [36, 48, 79],
  'var(--input)': [36, 48, 79],
  'var(--ring)': [0, 229, 255],
  'var(--color-white)': [255, 255, 255],
  'var(--color-black)': [0, 0, 0],
  'var(--color-cyan-500)': [6, 182, 212],
  'var(--color-cyan-400)': [34, 211, 238],
  'var(--color-cyan-300)': [103, 232, 249],
  'var(--color-blue-500)': [59, 130, 246],
  'var(--color-purple-500)': [168, 85, 247],
  'var(--color-green-500)': [34, 197, 94],
  'var(--color-red-500)': [239, 68, 68],
  'var(--color-red-950)': [69, 10, 10],
  'var(--color-emerald-500)': [16, 185, 129],
  'var(--color-emerald-950)': [2, 44, 34],
  'var(--color-orange-500)': [249, 115, 22],
  'var(--color-yellow-500)': [234, 179, 8],
  'var(--color-amber-500)': [245, 158, 11],
  'var(--destructive)': [239, 68, 68]
};

const oklchFallbacks = [
  [/--color-red-100:oklch\([^)]+\)/g, '--color-red-100:#fee2e2'],
  [/--color-red-400:oklch\([^)]+\)/g, '--color-red-400:#f87171'],
  [/--color-red-500:oklch\([^)]+\)/g, '--color-red-500:#ef4444'],
  [/--color-red-600:oklch\([^)]+\)/g, '--color-red-600:#dc2626'],
  [/--color-red-700:oklch\([^)]+\)/g, '--color-red-700:#b91c1c'],
  [/--color-red-900:oklch\([^)]+\)/g, '--color-red-900:#7f1d1d'],
  [/--color-red-950:oklch\([^)]+\)/g, '--color-red-950:#450a0a'],
  [/--color-orange-500:oklch\([^)]+\)/g, '--color-orange-500:#f97316'],
  [/--color-amber-500:oklch\([^)]+\)/g, '--color-amber-500:#f59e0b'],
  [/--color-amber-950:oklch\([^)]+\)/g, '--color-amber-950:#451a03'],
  [/--color-yellow-400:oklch\([^)]+\)/g, '--color-yellow-400:#facc15'],
  [/--color-yellow-500:oklch\([^)]+\)/g, '--color-yellow-500:#eab308'],
  [/--color-yellow-950:oklch\([^)]+\)/g, '--color-yellow-950:#422006'],
  [/--color-green-200:oklch\([^)]+\)/g, '--color-green-200:#bbf7d0'],
  [/--color-green-300:oklch\([^)]+\)/g, '--color-green-300:#86efac'],
  [/--color-green-400:oklch\([^)]+\)/g, '--color-green-400:#4ade80'],
  [/--color-green-500:oklch\([^)]+\)/g, '--color-green-500:#22c55e'],
  [/--color-emerald-300:oklch\([^)]+\)/g, '--color-emerald-300:#6ee7b7'],
  [/--color-emerald-400:oklch\([^)]+\)/g, '--color-emerald-400:#34d399'],
  [/--color-emerald-500:oklch\([^)]+\)/g, '--color-emerald-500:#10b981'],
  [/--color-cyan-200:oklch\([^)]+\)/g, '--color-cyan-200:#a5f3fc'],
  [/--color-cyan-300:oklch\([^)]+\)/g, '--color-cyan-300:#67e8f9'],
  [/--color-cyan-400:oklch\([^)]+\)/g, '--color-cyan-400:#22d3ee'],
  [/--color-cyan-500:oklch\([^)]+\)/g, '--color-cyan-500:#06b6d4'],
  [/--color-cyan-900:oklch\([^)]+\)/g, '--color-cyan-900:#164e63'],
  [/--color-cyan-950:oklch\([^)]+\)/g, '--color-cyan-950:#083344'],
  [/--color-sky-300:oklch\([^)]+\)/g, '--color-sky-300:#7dd3fc'],
  [/--color-sky-400:oklch\([^)]+\)/g, '--color-sky-400:#38bdf8'],
  [/--color-sky-500:oklch\([^)]+\)/g, '--color-sky-500:#0ea5e9'],
  [/--color-blue-500:oklch\([^)]+\)/g, '--color-blue-500:#3b82f6'],
  [/--color-purple-400:oklch\([^)]+\)/g, '--color-purple-400:#c084fc'],
  [/--color-purple-500:oklch\([^)]+\)/g, '--color-purple-500:#a855f7'],
  [/--color-purple-600:oklch\([^)]+\)/g, '--color-purple-600:#9333ea'],
  [/--color-purple-950:oklch\([^)]+\)/g, '--color-purple-950:#3b0764'],
  [/--color-slate-100:oklch\([^)]+\)/g, '--color-slate-100:#f1f5f9'],
  [/--color-slate-200:oklch\([^)]+\)/g, '--color-slate-200:#e2e8f0'],
  [/--color-slate-300:oklch\([^)]+\)/g, '--color-slate-300:#cbd5e1'],
  [/--color-slate-400:oklch\([^)]+\)/g, '--color-slate-400:#94a3b8'],
  [/--color-slate-500:oklch\([^)]+\)/g, '--color-slate-500:#64748b'],
  [/--color-slate-700:oklch\([^)]+\)/g, '--color-slate-700:#334155'],
  [/--color-slate-800:oklch\([^)]+\)/g, '--color-slate-800:#1e293b'],
  [/--color-slate-900:oklch\([^)]+\)/g, '--color-slate-900:#0f172a'],
  [/--color-slate-950:oklch\([^)]+\)/g, '--color-slate-950:#020617'],
  [/oklch\([^)]+\)/g, '#00E5FF']
];

function replaceColorMix(match, varName, pctStr) {
  const pct = (parseFloat(pctStr) || 100) / 100.0;
  varName = varName.trim();
  let rgb = colorMap[varName];
  if (!rgb) {
    if (varName.includes('white') || varName.includes('foreground')) rgb = [255, 255, 255];
    else if (varName.includes('black')) rgb = [0, 0, 0];
    else if (varName.includes('background')) rgb = [7, 12, 30];
    else if (varName.includes('primary')) rgb = [0, 229, 255];
    else rgb = [18, 26, 51];
  }
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${pct.toFixed(3)})`;
}

function unwrapAtLayer(css) {
  let result = css;
  let guard = 0;
  while (result.includes("@layer") && guard < 20) {
    guard++;
    let out = "";
    let i = 0;
    let changed = false;
    while (i < result.length) {
      const idx = result.indexOf("@layer", i);
      if (idx === -1) {
        out += result.slice(i);
        break;
      }
      out += result.slice(i, idx);
      let j = idx + 6;
      while (j < result.length && result[j] !== "{" && result[j] !== ";") {
        j++;
      }
      if (j >= result.length) {
        out += result.slice(idx);
        break;
      }
      if (result[j] === ";") {
        // Empty @layer statement like `@layer components;`
        i = j + 1;
        changed = true;
        continue;
      }
      // Found `@layer ... {` -> find matching `}`
      let depth = 1;
      let k = j + 1;
      let inStr = null;
      while (k < result.length && depth > 0) {
        const ch = result[k];
        if (inStr) {
          if (ch === "\\") {
            k += 2;
            continue;
          }
          if (ch === inStr) inStr = null;
        } else {
          if (ch === "'" || ch === '"') inStr = ch;
          else if (ch === "{") depth++;
          else if (ch === "}") depth--;
        }
        k++;
      }
      out += result.slice(j + 1, k - 1);
      i = k;
      changed = true;
    }
    result = out;
    if (!changed) break;
  }
  return result;
}

function unwrapWhereSimple(css) {
  // Replace `[hidden]:where(:not([hidden=until-found]))` with `[hidden]`
  css = css.replace(/\[hidden\]:where\(:not\(\[hidden=until-found\]\)\)/g, "[hidden]");
  // Unwrap `:where(.foo...)` -> `.foo...` for WebView < Chrome 88
  let out = "";
  let i = 0;
  while (i < css.length) {
    const idx = css.indexOf(":where(", i);
    if (idx === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, idx);
    let depth = 1;
    let k = idx + 7;
    while (k < css.length && depth > 0) {
      if (css[k] === "(") depth++;
      else if (css[k] === ")") depth--;
      k++;
    }
    const inner = css.slice(idx + 7, k - 1);
    if (inner.includes(":not([hidden=until-found])") || inner.includes("select:is")) {
      out += `:where(${inner})`;
    } else {
      out += inner;
    }
    i = k;
  }
  return out;
}

function processCss(content) {
  // 1. Unwrap @layer blocks so Android TV WebViews (< Chrome 99) parse all Tailwind v4 utilities
  content = unwrapAtLayer(content);
  // 2. Unwrap :where(...) for Android WebView (< Chrome 88)
  content = unwrapWhereSimple(content);
  // 3. Logical properties & modern unit fallbacks for older Android TV WebViews
  content = content
    .replace(/border-radius:3\.40282e38px/g, "border-radius:9999px")
    .replace(/(^|[;{])inset:0(?=[;}])/g, "$1top:0;right:0;bottom:0;left:0")
    .replace(/(^|[;{])inset-inline:0(?=[;}])/g, "$1left:0;right:0")
    .replace(/(^|[;{])inset-block:0(?=[;}])/g, "$1top:0;bottom:0")
    .replace(/(^|[;{])margin-inline:([^;{}]+)(?=[;}])/g, "$1margin-left:$2;margin-right:$2")
    .replace(/(^|[;{])margin-block:([^;{}]+)(?=[;}])/g, "$1margin-top:$2;margin-bottom:$2")
    .replace(/(^|[;{])padding-inline:([^;{}]+)(?=[;}])/g, "$1padding-left:$2;padding-right:$2")
    .replace(/(^|[;{])padding-block:([^;{}]+)(?=[;}])/g, "$1padding-top:$2;padding-bottom:$2")
    .replace(/(^|[;{])border-block-width:([^;{}]+)(?=[;}])/g, "$1border-top-width:$2;border-bottom-width:$2")
    .replace(/(^|[;{])border-block-style:([^;{}]+)(?=[;}])/g, "$1border-top-style:$2;border-bottom-style:$2")
    .replace(/translate:var\(--tw-translate-x\)\s+var\(--tw-translate-y\)/g, "transform:translate3d(var(--tw-translate-x,0),var(--tw-translate-y,0),0);translate:var(--tw-translate-x) var(--tw-translate-y)");
  // 4. color-mix(in oklab, <color> <pct>%, transparent)
  content = content.replace(/color-mix\(in oklab,\s*([^,]+?)\s+(\d+(?:\.\d+)?)%,\s*transparent\)/g, replaceColorMix);
  // 5. color-mix(in oklab, transparent, <color> <pct>%)
  content = content.replace(/color-mix\(in oklab,\s*transparent,\s*([^,]+?)\s+(\d+(?:\.\d+)?)%\)/g, replaceColorMix);
  // 6. oklch fallbacks
  for (const [pattern, replacement] of oklchFallbacks) {
    content = content.replace(pattern, replacement);
  }
  return content;
}

try {
  const cssDirs = [
    join(__dirname, "dist", "client", "assets"),
    join(__dirname, "android", "app", "src", "main", "assets", "public", "assets")
  ];
  for (const dir of cssDirs) {
    if (existsSync(dir)) {
      const files = readdirSync(dir).filter(f => f.startsWith("styles-") && f.endsWith(".css"));
      for (const f of files) {
        const filePath = join(dir, f);
        const orig = readFileSync(filePath, "utf8");
        const transformed = processCss(orig);
        writeFileSync(filePath, transformed, "utf8");
        console.log(`[postbuild] CSS compatibility applied to: ${filePath}`);
      }
    }
  }
} catch (e) {
  console.error("[postbuild] Error applying CSS compatibility:", e);
}
