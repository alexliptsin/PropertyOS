"use strict";

const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const source = resolve(__dirname, "..");
const output = mkdtempSync(join(tmpdir(), "propertyos-tenant-"));
mkdirSync(join(output, "api"));
mkdirSync(join(output, "tenant"));
for (const file of ["portal.js", "portal.css", "styles.css", "api/portal-config.js"]) {
  copyFileSync(join(source, file), join(output, file));
}

const portal = readFileSync(join(source, "portal.html"), "utf8")
  .replace('<body class="portal">', '<body class="portal" data-tenant-only>')
  .replace('<title>PropertyOS account</title>', '<title>PropertyOS tenant portal</title>')
  .replace('href="/portal.html"', 'href="/tenant/portal.html"')
  .replace('id="account-mode" type="button" class="secondary"', 'id="account-mode" type="button" class="secondary" hidden')
  .replace('id="social-sign-in" aria-label="Social sign-in"', 'id="social-sign-in" aria-label="Social sign-in" hidden')
  .replace("Access your portfolio or view your rental records.", "Sign in to view your rental records.");
writeFileSync(join(output, "tenant", "portal.html"), portal);

const vercel = {
  redirects: [{ source: "/", destination: "/tenant/portal.html", permanent: false }],
  headers: [{
    source: "/(.*)",
    headers: [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" }
    ]
  }]
};
writeFileSync(join(output, "vercel.json"), JSON.stringify(vercel, null, 2) + "\n");
console.log(output);
