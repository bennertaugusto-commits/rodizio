// Bundles src/main.js for the browser (iPad/desktop). Usage: node build.mjs [--watch]
import * as esbuild from "esbuild";
import path from "node:path";
import fs from "node:fs";

const tg = path.resolve("node_modules/telegram");
const empty = path.resolve("src/shims/empty.js");
const browserShims = {
  name: "gramjs-browser",
  setup(b) {
    b.onResolve({ filter: /^(fs|net|node-localstorage|socks|graceful-fs|tls|child_process|constants)$/ }, () => ({ path: empty }));
    b.onResolve({ filter: /^os$/ }, () => ({ path: path.resolve("node_modules/os-browserify/browser.js") }));
    b.onResolve({ filter: /^path$/ }, () => ({ path: path.resolve("node_modules/path-browserify/index.js") }));
    b.onResolve({ filter: /CryptoFile$/ }, (a) => a.resolveDir.startsWith(tg) ? { path: path.resolve("src/shims/cryptofile.cjs") } : undefined);
    b.onResolve({ filter: /^crypto$/ }, (a) => a.resolveDir.startsWith(tg) ? { path: path.join(tg, "crypto/crypto.js") } : { path: empty });
  },
};
const opts = {
  entryPoints: ["src/main.js"], bundle: true, format: "iife", platform: "browser", target: ["safari15", "chrome100"],
  outfile: "public/app.js", inject: ["src/shims/node-globals.js"], plugins: [browserShims], minify: !process.argv.includes("--dev"),
  define: { "process.env.NODE_DEBUG": "false", __DEV__: String(process.argv.includes("--dev")) }, logLevel: "warning", sourcemap: false,
};
fs.writeFileSync("public/style.css", fs.readFileSync("src/style-base.css", "utf8") + fs.readFileSync("src/style-v2.css", "utf8"));
if (process.argv.includes("--watch")) { (await esbuild.context(opts)).watch(); } else { await esbuild.build(opts); console.log("built", fs.statSync(opts.outfile).size, "bytes"); }
