import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "node:module";

const prod = process.argv[2] === "production";

const context = await esbuild.context({
  banner: { js: "/* Inbox Compass — built with esbuild. Source: src/ */\nvar __icMetaUrl = typeof location !== \"undefined\" ? location.href : \"\";" },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian", "electron",
    "@codemirror/autocomplete", "@codemirror/collab", "@codemirror/commands",
    "@codemirror/language", "@codemirror/lint", "@codemirror/search",
    "@codemirror/state", "@codemirror/view",
    "@lezer/common", "@lezer/highlight", "@lezer/lr",
    ...builtinModules, ...builtinModules.map((m) => `node:${m}`),
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  // 語意搜尋：執行模型的程式直接打包進來（只用 WebAssembly 版，不連網載程式）
  plugins: [{
    // 模型程式會用「有沒有 process」判斷是不是 Node.js；Obsidian 電腦版兩邊都像，這裡固定當成瀏覽器
    name: "web-only",
    setup(build) {
      build.onLoad({ filter: /transformers\.web\.js$/ }, async (args) => {
        const fs = await import("node:fs/promises");
        const src = await fs.readFile(args.path, "utf8");
        const out = src.replace("const IS_NODE_ENV = IS_PROCESS_AVAILABLE && process?.release?.name === 'node';", "const IS_NODE_ENV = false;");
        if (out === src) throw new Error("web-only: pattern not found");
        return { contents: out, loader: "js" };
      });
    },
  }],
  alias: { "onnxruntime-web": "./node_modules/onnxruntime-web/dist/ort.bundle.min.mjs" },
  // 執行環境要知道「自己在哪個網址」才會用內建的那份程式；給它目前頁面的網址（同一個來源）
  define: { "import.meta.url": "__icMetaUrl" },
  outfile: "main.js",
  minify: prod,
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
