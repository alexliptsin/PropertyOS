"use strict";

const form = document.querySelector("#sign-in");
const submit = form.querySelector('[type="submit"]');
const status = document.querySelector("#portal-status");
const records = document.querySelector("#portal-records");
const subtitle = document.querySelector("#portal-subtitle");
const signOut = document.querySelector("#sign-out");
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
    if (!response.ok) throw new Error("Records could not be loaded. Try signing in again.");
    const page = await response.json();
    result.push(...page);
    if (page.length < 500) return result;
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

async function showWorkspace() {
  const [properties, spaces, leases, invoices] = await Promise.all([
    rows("properties", "portfolio_id,id,name,address,currency"),
    rows("spaces", "portfolio_id,id,property_id,name,kind"),
    rows("leases", "portfolio_id,id,space_id,start_date,fixed_end_date,confirmed_end_date,rent_cents,billing_frequency"),
    rows("invoices", "portfolio_id,id,reference,amount_cents,currency,due_date,voided_on")
  ]);
  const portfolioResponse = await request("/rest/v1/portfolios?select=id&limit=1");
  if (!portfolioResponse.ok) throw new Error("Workspace access could not be checked.");
  const manager = (await portfolioResponse.json()).length > 0;
  const composite = (row, id = row.id) => row.portfolio_id + ":" + id;
  const propertyIndex = new Map(properties.map(property => [composite(property), property]));
  const spaceIndex = new Map(spaces.map(space => [composite(space), space]));
  const money = (cents, currency) => new Intl.NumberFormat("en-CA", { style: "currency", currency, currencyDisplay: "code" }).format(cents / 100);
  const label = { monthly: "Monthly", weekly: "Weekly", every_two_weeks: "Every two weeks" };
  records.replaceChildren(
    section(manager ? "Rental spaces" : "My rental", spaces.map(space => {
      const property = propertyIndex.get(composite(space, space.property_id));
      return [property?.name, property?.address, space.name].filter(Boolean).join(" · ");
    })),
    section(manager ? "Leases" : "My leases", leases.map(lease => {
      const space = spaceIndex.get(composite(lease, lease.space_id));
      const property = space && propertyIndex.get(composite(space, space.property_id));
      return [space?.name, "Starts " + lease.start_date, lease.confirmed_end_date && "Ends " + lease.confirmed_end_date,
        lease.fixed_end_date && "Fixed term ends " + lease.fixed_end_date,
        money(lease.rent_cents, property?.currency || "CAD"), label[lease.billing_frequency]].filter(Boolean).join(" · ");
    })),
    section(manager ? "Invoices" : "My invoices", invoices.map(invoice => [
      invoice.reference, "Due " + invoice.due_date, money(invoice.amount_cents, invoice.currency), invoice.voided_on && "Void"
    ].filter(Boolean).join(" · ")))
  );
  subtitle.textContent = manager ? "Manager preview" : "Tenant portal";
  form.hidden = true;
  signOut.hidden = false;
  status.textContent = properties.length || leases.length || invoices.length ? "" : "No rental records have been assigned to this account.";
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!config || submit.disabled) return;
  submit.disabled = true;
  status.textContent = "Signing in…";
  const fields = new FormData(form);
  try {
    const response = await request("/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: String(fields.get("email")).trim(), password: fields.get("password") })
    });
    if (!response.ok) throw new Error(response.status === 429 ? "Too many attempts. Try again in a few minutes." : "Sign-in failed. Check your email and password.");
    const session = await response.json();
    if (!session.access_token) throw new Error("Sign-in could not be completed.");
    accessToken = session.access_token;
    await showWorkspace();
  } catch (error) {
    accessToken = undefined;
    status.textContent = error.message;
  } finally {
    form.elements.password.value = "";
    submit.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  const token = accessToken;
  accessToken = undefined;
  records.replaceChildren();
  form.reset();
  form.hidden = false;
  signOut.hidden = true;
  subtitle.textContent = "Sign in to your workspace";
  status.textContent = "Signed out.";
  try {
    await request("/auth/v1/logout?scope=local", { method: "POST", headers: { Authorization: "Bearer " + token } });
  } catch {
    status.textContent = "Signed out of this page. The session will expire automatically.";
  }
});

fetch("/api/portal-config", { cache: "no-store" })
  .then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    config = data;
    submit.disabled = false;
  })
  .catch(error => { status.textContent = error.message || "Sign-in is unavailable."; });
