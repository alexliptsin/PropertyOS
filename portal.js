"use strict";

const form = document.querySelector("#sign-in");
const submit = form.querySelector('[type="submit"]');
const status = document.querySelector("#portal-status");
const records = document.querySelector("#portal-records");
const subtitle = document.querySelector("#portal-subtitle");
const signOut = document.querySelector("#sign-out");
const mode = document.querySelector("#account-mode");
const description = document.querySelector("#auth-description");
const portfolioForm = document.querySelector("#create-portfolio");
const social = document.querySelector("#social-sign-in");
const providerButtons = [...social.querySelectorAll("[data-provider]")];
const password = form.elements.password;
const passwordToggle = document.querySelector("#toggle-password");
const callback = location.origin + location.pathname;
const verifierKey = "propertyos.preview.pkce";
let creating = false;
let config;
let accessToken;

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("apikey", config.key);
  if (accessToken) headers.set("Authorization", "Bearer " + accessToken);
  return fetch(config.url + path, { ...options, headers, cache: "no-store" });
}

async function rows(table, columns) {
  const result = [];
  while (true) {
    const query = new URLSearchParams({ select: columns, order: "portfolio_id,id", limit: "500", offset: String(result.length) });
    const response = await request("/rest/v1/" + table + "?" + query);
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw Object.assign(new Error("Records could not be loaded. Try signing in again."), { code: detail.code });
    }
    const page = await response.json();
    result.push(...page);
    if (page.length < 500) return result;
  }
}

async function invoiceRows() {
  const columns = "portfolio_id,id,lease_id,reference,amount_cents,currency,due_date,voided_on";
  try {
    return await rows("invoices", columns + ",remaining_cents,refunded_cents,settlement_events");
  } catch (error) {
    if (error.code !== "42703") throw error;
    return rows("invoices", columns);
  }
}

function section(title, lines) {
  const card = document.createElement("section");
  card.className = "card";
  card.style.padding = "1.25rem";
  const heading = document.createElement("h2");
  heading.textContent = title;
  card.append(heading);
  const list = document.createElement("ul");
  for (const line of lines.length ? lines : ["No records available."]) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
  card.append(list);
  return card;
}

function managerDashboard(properties, spaces, leases, invoices, composite, money, asOf) {
  const element = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  const number = new Intl.NumberFormat("en-CA");
  const percent = (occupied, total) => total ? Math.round(100 * occupied / total) + "%" : "—";
  const performance = new Map(properties.map(property =>
    [composite(property), { property, spaces: 0, occupied: 0, billed: 0, outstanding: 0, unknown: false }]));
  const spaceIndex = new Map(spaces.map(space => [composite(space), space]));
  const leaseIndex = new Map(leases.map(lease => [composite(lease), lease]));
  const occupied = new Set(leases.filter(lease => {
    const end = lease.confirmed_end_date || lease.fixed_end_date;
    return lease.start_date <= asOf && (!end || end >= asOf);
  }).map(lease => composite(lease, lease.space_id)));
  let totalSpaces = 0;
  let totalOccupied = 0;
  for (const space of spaces) {
    const row = performance.get(composite(space, space.property_id));
    if (!row) continue;
    row.spaces++;
    totalSpaces++;
    if (occupied.has(composite(space))) {
      row.occupied++;
      totalOccupied++;
    }
  }
  for (const invoice of invoices) {
    if (invoice.voided_on || invoice.due_date > asOf) continue;
    const lease = leaseIndex.get(composite(invoice, invoice.lease_id));
    const space = lease && spaceIndex.get(composite(lease, lease.space_id));
    const row = space && performance.get(composite(space, space.property_id));
    if (!row) continue;
    row.billed += Number(invoice.amount_cents);
    if (invoice.remaining_cents == null) row.unknown = true;
    else {
      const paid = (invoice.settlement_events || []).reduce((total, event) =>
        event.date && event.date <= asOf && !event.refund ? total + Number(event.cents) : total, 0);
      row.outstanding += Math.max(0, Number(invoice.amount_cents) - paid);
    }
  }
  const overview = element("section", undefined, "portal-summary");
  overview.append(element("h2", "Occupancy overview"));
  const cards = element("div", undefined, "portal-metrics");
  for (const [title, value, detail] of [
    ["Properties", number.format(properties.length), number.format(totalSpaces) + " rental spaces"],
    ["Total occupancy", percent(totalOccupied, totalSpaces), number.format(totalOccupied) + " occupied"],
    ["Vacant rentals", number.format(totalSpaces - totalOccupied), "Units and rooms"]
  ]) {
    const card = element("div", undefined, "portal-metric");
    card.append(element("span", title), element("strong", value), element("small", detail));
    cards.append(card);
  }
  overview.append(cards);
  const section = element("section", undefined, "portal-summary");
  section.append(element("h2", "Portfolio performance"));
  if (!properties.length) {
    section.append(element("p", "Add a property in the manager workspace to see its performance."));
    return [overview, section];
  }
  section.append(element("p", "Invoices due through today, including deposits.", "portal-summary-note"));
  const scroll = element("div", undefined, "portal-table-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label", "Portfolio performance table");
  const table = element("table", undefined, "portal-performance");
  const heading = table.createTHead().insertRow();
  for (const label of ["Property", "Spaces", "Occupied", "Vacant", "Occupancy", "Invoiced", "Outstanding"]) {
    const cell = element("th", label);
    cell.scope = "col";
    heading.append(cell);
  }
  const body = table.createTBody();
  const sorted = [...performance.values()].sort((a, b) => a.property.name.localeCompare(b.property.name, undefined, { numeric: true }));
  const pager = element("nav", undefined, "portal-pager");
  pager.setAttribute("aria-label", "Portfolio performance pages");
  const previous = element("button", "Previous", "secondary");
  const next = element("button", "Next", "secondary");
  previous.type = next.type = "button";
  const pageLabel = element("span");
  pageLabel.setAttribute("aria-live", "polite");
  pager.append(previous, pageLabel, next);
  const pageSize = 10;
  let page = 0;
  function renderPage() {
    const start = page * pageSize;
    body.replaceChildren();
    for (const row of sorted.slice(start, start + pageSize)) {
      const line = body.insertRow();
      const title = element("th", row.property.name);
      title.scope = "row";
      line.append(title);
      const currency = row.property.currency;
      for (const value of [number.format(row.spaces), number.format(row.occupied), number.format(row.spaces - row.occupied),
        percent(row.occupied, row.spaces), money(row.billed, currency), row.unknown ? "—" : money(row.outstanding, currency)]) {
        line.insertCell().textContent = value;
      }
    }
    pageLabel.textContent = (start + 1) + "–" + Math.min(start + pageSize, sorted.length) + " of " + sorted.length;
    previous.disabled = page === 0;
    next.disabled = start + pageSize >= sorted.length;
  }
  previous.addEventListener("click", () => { page--; renderPage(); });
  next.addEventListener("click", () => { page++; renderPage(); });
  renderPage();
  scroll.append(table);
  section.append(scroll);
  if (sorted.length > pageSize) section.append(pager);
  return [overview, section];
}

async function showWorkspace() {
  const [properties, spaces, leases, invoices, tenants] = await Promise.all([
    rows("properties", "portfolio_id,id,name,address,currency"),
    rows("spaces", "portfolio_id,id,property_id,name,kind"),
    rows("leases", "portfolio_id,id,space_id,start_date,fixed_end_date,confirmed_end_date,rent_cents,billing_frequency"),
    invoiceRows(),
    rows("tenants", "portfolio_id,id")
  ]);
  const portfolioResponse = await request("/rest/v1/portfolios?select=id&order=id&limit=1");
  if (!portfolioResponse.ok) throw new Error("Workspace access could not be checked.");
  const portfolios = await portfolioResponse.json();
  const manager = portfolios.length > 0;
  const needsPortfolio = !manager && tenants.length === 0;
  const composite = (row, id = row.id) => row.portfolio_id + ":" + id;
  const propertyIndex = new Map(properties.map(property => [composite(property), property]));
  const spaceIndex = new Map(spaces.map(space => [composite(space), space]));
  const money = (cents, currency) => new Intl.NumberFormat("en-CA", { style: "currency", currency, currencyDisplay: "code" }).format(cents / 100);
  const asOf = new Date().toLocaleDateString("sv-SE");
  function invoiceLine(invoice) {
    let paid = 0;
    let refunded = 0;
    for (const event of invoice.settlement_events || []) {
      if (!event.date || event.date > asOf) continue;
      if (event.refund) refunded += Number(event.cents);
      else paid += Number(event.cents);
    }
    return [invoice.reference, "Due " + invoice.due_date, money(invoice.amount_cents, invoice.currency),
      invoice.voided_on ? "Void" : invoice.remaining_cents != null &&
        "Balance " + money(Number(invoice.amount_cents) - paid, invoice.currency),
      refunded > 0 && "Refunded " + money(refunded, invoice.currency)].filter(Boolean).join(" · ");
  }
  const label = { monthly: "Monthly", weekly: "Weekly", every_two_weeks: "Every two weeks" };
  if (manager) records.replaceChildren(...managerDashboard(properties, spaces, leases, invoices, composite, money, asOf));
  else records.replaceChildren(
    section("My rental", spaces.map(space => {
      const property = propertyIndex.get(composite(space, space.property_id));
      return [property?.name, property?.address, space.name].filter(Boolean).join(" · ");
    })),
    section("My leases", leases.map(lease => {
      const space = spaceIndex.get(composite(lease, lease.space_id));
      const property = space && propertyIndex.get(composite(space, space.property_id));
      return [space?.name, "Starts " + lease.start_date, lease.confirmed_end_date && "Ends " + lease.confirmed_end_date,
        lease.fixed_end_date && "Fixed term ends " + lease.fixed_end_date,
        money(lease.rent_cents, property?.currency || "CAD"), label[lease.billing_frequency]].filter(Boolean).join(" · ");
    })),
    section("My invoices", invoices.map(invoiceLine))
  );
  subtitle.textContent = manager ? "Manager preview" : needsPortfolio ? "Set up your portfolio" : "Tenant portal";
  description.hidden = mode.hidden = social.hidden = true;
  portfolioForm.hidden = !needsPortfolio;
  if (needsPortfolio) records.replaceChildren();
  if (manager) {
    document.querySelector(".portal-layout").hidden = true;
    const openWorkspace = document.createElement("button");
    openWorkspace.type = "button";
    openWorkspace.textContent = "Open manager workspace";
    openWorkspace.addEventListener("click", () => {
      sessionStorage.setItem("propertyos.preview.manager", JSON.stringify({ token: accessToken, portfolio: portfolios[0].id }));
      location.assign("/index.html?workspace=shared#overview");
    });
    const header = document.createElement("div");
    header.className = "portal-dashboard-header";
    const title = document.createElement("h1");
    title.textContent = "Portfolio dashboard";
    header.append(title, openWorkspace);
    records.prepend(header);
  }
  form.hidden = true;
  signOut.hidden = false;
  status.textContent = needsPortfolio || properties.length || leases.length || invoices.length ? "" : "No rental records have been assigned to this account.";
}

function accountMode(create) {
  creating = create;
  subtitle.textContent = create ? "Create your account" : "Sign in";
  description.textContent = create ? "For landlords and property managers setting up a new portfolio." :
    "Use the email and password for your PropertyOS account.";
  mode.textContent = create ? "Back to sign in" : "Create account";
  submit.textContent = create ? "Create account" : "Sign in";
  password.autocomplete = create ? "new-password" : "current-password";
  password.minLength = create ? 8 : 0;
  password.value = "";
  password.type = "password";
  passwordToggle.textContent = "Show";
  passwordToggle.setAttribute("aria-pressed", "false");
}

mode.addEventListener("click", () => {
  if (config && submit.disabled) return;
  accountMode(!creating);
  status.textContent = config ? "" : "Sign-in is unavailable until the Preview connection loads.";
  form.elements.email.focus();
});

passwordToggle.addEventListener("click", () => {
  const show = password.type === "password";
  password.type = show ? "text" : "password";
  passwordToggle.textContent = show ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-pressed", String(show));
});

function post(path, body) {
  return request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

async function connectSession(response) {
  const session = await response.json();
  if (!session.access_token) throw new Error("Sign-in could not be completed.");
  accessToken = session.access_token;
  await showWorkspace();
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!config || submit.disabled) return;
  submit.disabled = true;
  status.textContent = creating ? "Creating account…" : "Signing in…";
  const fields = new FormData(form);
  try {
    const path = creating ? "/auth/v1/signup?redirect_to=" + encodeURIComponent(callback) : "/auth/v1/token?grant_type=password";
    const response = await post(path, { email: String(fields.get("email")).trim(), password: fields.get("password") });
    if (!response.ok) throw new Error(response.status === 429 ? "Too many attempts. Try again in a few minutes." :
      creating ? "Account creation failed. Check your email and password and try again." : "Sign-in failed. Check your email and password.");
    if (creating) {
      accountMode(false);
      status.textContent = "Already confirmed your account? Sign in with your existing password. If you are still confirming your email, check your inbox for a confirmation link.";
    } else {
      await connectSession(response);
    }
  } catch (error) {
    accessToken = undefined;
    status.textContent = error.message;
  } finally {
    form.elements.password.value = "";
    submit.disabled = false;
  }
});

portfolioForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!accessToken) return;
  const button = portfolioForm.querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const response = await post("/rest/v1/rpc/create_my_portfolio", { portfolio_name: portfolioForm.elements.portfolioName.value.trim() });
    if (!response.ok) throw new Error(response.status === 404 ? "Portfolio setup is waiting for the Preview database update." :
      "Portfolio setup was unavailable. Confirm your email and try again.");
    portfolioForm.reset();
    await showWorkspace();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  sessionStorage.removeItem("propertyos.preview.manager");
  const token = accessToken;
  accessToken = undefined;
  records.replaceChildren();
  document.querySelector(".portal-layout").hidden = false;
  form.reset();
  form.hidden = false;
  signOut.hidden = true;
  portfolioForm.hidden = true;
  portfolioForm.reset();
  mode.hidden = social.hidden = description.hidden = false;
  accountMode(false);
  status.textContent = "Signed out.";
  try {
    await request("/auth/v1/logout?scope=local", { method: "POST", headers: { Authorization: "Bearer " + token } });
  } catch {
    status.textContent = "Signed out of this page. The session will expire automatically.";
  }
});

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

for (const button of providerButtons) {
  button.addEventListener("click", async () => {
    if (!config?.providers.includes(button.dataset.provider)) return;
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      sessionStorage.setItem(verifierKey, verifier);
      const query = new URLSearchParams({
        provider: button.dataset.provider, redirect_to: callback,
        code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: "s256"
      });
      location.assign(config.url + "/auth/v1/authorize?" + query);
    } catch {
      status.textContent = "Social sign-in could not start. Try again or use email.";
    }
  });
}

const incoming = new URL(location.href);
const code = incoming.searchParams.get("code");
const callbackError = incoming.searchParams.has("error") || new URLSearchParams(incoming.hash.slice(1)).has("error");
const confirmation = new URLSearchParams(incoming.hash.slice(1)).get("type") === "signup";
if (code || callbackError || incoming.hash) history.replaceState(null, "", callback);

fetch("/api/portal-config", { cache: "no-store" })
  .then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    config = data;
    for (const button of providerButtons) button.disabled = !config.providers.includes(button.dataset.provider);
    document.querySelector("#provider-status").textContent = config.providers.length < providerButtons.length ?
      "Disabled providers are still being set up." : "";
    try {
      const verifier = sessionStorage.getItem(verifierKey);
      if (code || callbackError) sessionStorage.removeItem(verifierKey);
      if (callbackError) throw new Error("The sign-in link could not be used. Please try again.");
      if (code) {
        if (!verifier) throw new Error("Start social sign-in again from this tab.");
        const result = await post("/auth/v1/token?grant_type=pkce", { auth_code: code, code_verifier: verifier });
        if (!result.ok) throw new Error("Social sign-in expired or could not be completed. Please try again.");
        await connectSession(result);
      } else if (confirmation) {
        status.textContent = "Email confirmed. Sign in to continue.";
      }
    } catch (error) {
      accessToken = undefined;
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  })
  .catch(error => {
    document.querySelector("#provider-status").textContent = "";
    status.textContent = error.message || "Sign-in is unavailable.";
  });
