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
const tenantOnly = document.body.hasAttribute("data-tenant-only");
const managerSessionKey = "propertyos.preview.manager";
const tenantSessionKey = "propertyos.tenant.session";
let creating = false;
let config;
let accessToken;
let tenantInvite;
let tenantNavigation;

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
  const columns = "portfolio_id,id,lease_id,reference,amount_cents,currency,issue_date,due_date,voided_on";
  const settlement = columns + ",remaining_cents,refunded_cents,settlement_events";
  try {
    return await rows("invoices", settlement + ",category,description,payment_method");
  } catch (error) {
    if (error.code !== "42703") throw error;
  }
  try {
    return await rows("invoices", settlement);
  } catch (error) {
    if (error.code !== "42703") throw error;
    return rows("invoices", columns);
  }
}

function invoiceElement(tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function invoiceTable(headers, label) {
  const table = invoiceElement("table", null, "transaction-table");
  const head = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = invoiceElement("th", label);
    cell.scope = "col";
    head.append(cell);
  }
  const frame = invoiceElement("div", null, "table");
  frame.tabIndex = 0;
  frame.setAttribute("role", "region");
  frame.setAttribute("aria-label", label);
  frame.append(table);
  return { frame, body: table.createTBody() };
}

function paginate(container, target, entries, label, render) {
  const pageSize = 25;
  const update = page => {
    const start = page * pageSize;
    target.replaceChildren();
    render(entries.slice(start, start + pageSize));
    return start;
  };
  update(0);
  if (entries.length <= pageSize) return;
  const nav = invoiceElement("nav", null, "transaction-statuses");
  nav.setAttribute("aria-label", label + " pages");
  const previous = invoiceElement("button", "Previous", "secondary");
  const next = invoiceElement("button", "Next", "secondary");
  previous.type = next.type = "button";
  const range = invoiceElement("span");
  range.setAttribute("role", "status");
  let page = 0;
  const show = start => {
    const end = Math.min(start + pageSize, entries.length);
    range.textContent = (start + 1) + "–" + end + " of " + entries.length;
    previous.disabled = start === 0;
    next.disabled = end === entries.length;
  };
  const move = (offset, button, fallback) => {
    page += offset;
    show(update(page));
    (button.disabled ? fallback : button).focus();
  };
  previous.addEventListener("click", () => move(-1, previous, next));
  next.addEventListener("click", () => move(1, next, previous));
  nav.append(previous, range, next);
  container.append(nav);
  show(0);
}

function invoiceFields(fields, className) {
  const list = invoiceElement("dl", null, className);
  for (const [label, value] of fields) {
    const field = invoiceElement("div");
    field.append(invoiceElement("dt", label), invoiceElement("dd", value ?? "—"));
    list.append(field);
  }
  return list;
}

function maintenancePage(tenants, rentals, spaceName) {
  const page = invoiceElement("section");
  const actions = invoiceElement("div", null, "tenant-contact-actions");
  const add = invoiceElement("button", "Add request");
  const refresh = invoiceElement("button", "Refresh", "secondary");
  add.type = refresh.type = "button";
  add.disabled = !rentals.length;
  actions.append(add, refresh);
  const feedback = invoiceElement("p");
  feedback.setAttribute("role", "status");
  const results = invoiceElement("div");
  const dialog = invoiceElement("dialog");
  dialog.setAttribute("aria-label", "Add maintenance request");
  const filters = invoiceElement("div", null, "portfolio-filters compact-filters");
  const statusLabel = invoiceElement("label", "Status");
  const status = invoiceElement("select");
  status.add(new Option("All statuses", ""));
  for (const value of ["Open", "Assigned", "In progress", "Awaiting parts", "Completed", "Closed"]) {
    status.add(new Option(value, value));
  }
  status.disabled = true;
  statusLabel.append(status);
  filters.append(statusLabel);
  page.append(actions, filters, feedback, results, dialog);
  let requests = [];
  const renderRequests = () => {
    const visible = requests.filter(item => !status.value || (item.status || "Open") === status.value);
    const { frame, body } = invoiceTable(["Issue", "Unit or room", "Category", "Priority", "Status"], "Maintenance requests");
    const table = invoiceElement("div");
    table.append(frame);
    paginate(table, body, visible, "Maintenance requests", items => items.forEach(item => {
      const row = body.insertRow();
      const issue = row.insertCell();
      issue.append(invoiceElement("strong", item.name));
      if (item.description) issue.append(invoiceElement("small", item.description));
      for (const value of [spaceName(item.portfolio_id, item.space), item.category, item.priority]) {
        row.insertCell().textContent = value || "—";
      }
      row.insertCell().append(invoiceElement("span", item.status || "Open", "transaction-status"));
    }));
    frame.classList.add("card");
    results.replaceChildren(visible.length ? table : invoiceElement("p",
    requests.length ? "No maintenance requests match the selected status." : "No maintenance requests yet.", "card muted"));
  };
  status.addEventListener("change", renderRequests);
  async function load(message = "") {
    refresh.disabled = true;
    feedback.textContent = "Loading maintenance requests…";
    try {
      const entries = await Promise.all(tenants.map(async ({ portfolio_id }) => {
        const response = await post("/rest/v1/rpc/my_maintenance_requests", { target: portfolio_id });
        if (!response.ok) throw new Error();
        return (await response.json()).map(item => ({ ...item, portfolio_id }));
      }));
      requests = entries.flat();
      status.disabled = false;
      renderRequests();
      feedback.textContent = message || (!rentals.length ? "A current or scheduled lease is needed to add a request." : "");
    } catch {
      feedback.textContent = "Maintenance requests could not be loaded. Try Refresh.";
    } finally {
      refresh.disabled = false;
    }
  }
  add.addEventListener("click", () => {
    const requestId = crypto.randomUUID();
    const editor = invoiceElement("form", null, "tenant-invoice-fields");
    editor.innerHTML = '<label>Issue<input name="issue" required maxlength="200"></label>' +
      '<label>Unit or room<select name="rental" required></select></label>' +
      '<label>Category<select name="category"><option>General</option><option>Plumbing</option><option>Electrical</option><option>HVAC</option><option>Appliance</option></select></label>' +
      '<label>Priority<select name="priority"><option>Medium</option><option>Low</option><option>High</option><option>Emergency</option></select></label>' +
      '<label class="tenant-contact-actions">Description<textarea name="description" maxlength="4000" rows="4"></textarea></label>' +
      '<div class="tenant-contact-actions"><button type="button" class="secondary">Cancel</button><button type="submit">Save request</button></div>';
    rentals.forEach((rental, index) => editor.elements.rental.add(new Option(spaceName(rental.portfolio_id, rental.id), index)));
    const [cancel, save] = editor.querySelectorAll("button");
    const error = invoiceElement("p");
    error.setAttribute("role", "status");
    cancel.addEventListener("click", () => dialog.close());
    dialog.oncancel = event => { if (save.disabled) event.preventDefault(); };
    editor.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      const { rental, ...details } = Object.fromEntries(new FormData(editor));
      const space = rentals[Number(rental)];
      save.disabled = cancel.disabled = true;
      error.textContent = "Saving request…";
      try {
        const response = await post("/rest/v1/rpc/create_my_maintenance_request", {
          target: space.portfolio_id, request_id: requestId, rental_space: space.id, ...details
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          error.textContent = result.code === "42501" ? "This rental is no longer available for requests. Reopen Maintenance requests to refresh your rentals." :
            result.code === "22023" ? "Enter an issue and valid request details." : "The request could not be saved. Try again.";
          return;
        }
        dialog.close();
        await load("Request submitted.");
      } catch {
        error.textContent = "The request could not be confirmed. Try again.";
      } finally {
        save.disabled = cancel.disabled = false;
      }
    });
    dialog.replaceChildren(invoiceElement("h2", "Add maintenance request"), editor, error);
    dialog.showModal();
  });
  refresh.addEventListener("click", () => load());
  load();
  return page;
}

function tenantContactCard(tenant) {
  const fields = [
    ["name", "Full name", "text"], ["email", "Email", "email"], ["phone", "Phone", "tel"],
    ["alternateEmail", "Alternate email", "email"], ["alternatePhone", "Alternate phone", "tel"],
    ["emergency", "Emergency contact", "text"], ["forwardingAddress", "Forwarding address", "text"]
  ];
  const card = invoiceElement("section", null, "card");
  const content = invoiceElement("div");
  const feedback = invoiceElement("p", "Loading contact details…");
  feedback.setAttribute("role", "status");
  card.append(invoiceElement("h2", "Contact details"), content, feedback);
  let current;
  const display = () => {
    const edit = invoiceElement("button", "Edit contact details", "secondary");
    edit.type = "button";
    edit.addEventListener("click", openEditor);
    const actions = invoiceElement("div", null, "tenant-contact-actions");
    actions.append(edit);
    content.replaceChildren(invoiceFields(fields.map(([key, label]) => [label, current[key] || "—"]), "tenant-contact"), actions);
  };
  async function load() {
    try {
      const response = await post("/rest/v1/rpc/my_tenant_contact", { target: tenant.portfolio_id });
      if (!response.ok || !(current = await response.json())) throw new Error();
      display();
      feedback.textContent = "";
    } catch {
      feedback.textContent = "Contact details could not be loaded.";
      const retry = invoiceElement("button", "Retry", "secondary");
      retry.type = "button";
      retry.addEventListener("click", load);
      content.replaceChildren(retry);
    }
  }
  function openEditor() {
    const editor = invoiceElement("form", null, "tenant-invoice-fields");
    for (const [key, label, type] of fields) {
      const field = invoiceElement("label", label);
      const input = invoiceElement("input");
      Object.assign(input, { name: key, type, value: current[key], maxLength: 500, required: key === "name" });
      if (key === "email") field.append(invoiceElement("small", "This is your contact email. Your sign-in email stays the same."));
      field.append(input);
      editor.append(field);
    }
    const actions = invoiceElement("div", null, "tenant-contact-actions");
    const cancel = invoiceElement("button", "Cancel", "secondary");
    cancel.type = "button";
    const save = invoiceElement("button", "Save contact details");
    save.type = "submit";
    actions.append(cancel, save);
    editor.append(actions);
    cancel.addEventListener("click", () => { feedback.textContent = ""; display(); });
    editor.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      const details = Object.fromEntries(new FormData(editor));
      save.disabled = cancel.disabled = true;
      feedback.textContent = "Saving contact details…";
      try {
        const response = await post("/rest/v1/rpc/save_my_tenant_contact", { target: tenant.portfolio_id, expected: current, details });
        const result = await response.json();
        if (!response.ok) throw new Error(result.code === "40001" ? "Contact details changed. Reopen My profile to load the latest details." :
          result.code === "22023" ? "Enter a name and valid contact details." : "Contact details could not be saved.");
        current = result;
        display();
        feedback.textContent = "Contact details saved.";
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        save.disabled = cancel.disabled = false;
      }
    });
    content.replaceChildren(editor);
    editor.elements.name.focus();
  }
  load();
  return card;
}

function section(id, title, lines, emptyMessage = "No records available.", paged = false) {
  const card = document.createElement("section");
  card.id = id;
  card.className = "card";
  card.style.padding = "1.25rem";
  const heading = document.createElement("h2");
  heading.textContent = title;
  card.append(heading);
  if (!lines.length) {
    const empty = document.createElement("p");
    empty.textContent = emptyMessage;
    card.append(empty);
    return card;
  }
  const list = document.createElement("ul");
  card.append(list);
  const render = items => items.forEach(line => list.append(invoiceElement("li", line)));
  if (paged) paginate(card, list, lines, title, render);
  else render(lines);
  return card;
}

function monthlyPerformance(properties, workspaces, asOf) {
  const totals = new Map([...new Set(properties.map(property => property.currency))].sort()
    .map(currency => [currency, Array.from({ length: 12 }, () => ({ income: 0, expenses: 0 }))]));
  for (const workspace of workspaces) {
    const currencyByProperty = new Map(workspace.properties.map(property => [property.id, property.currency]));
    const currencyBySpace = new Map(workspace.spaces.map(space => [space.id, currencyByProperty.get(space.property)]));
    const currencyByLease = new Map(workspace.leases.map(lease => [lease.id, currencyBySpace.get(lease.space)]));
    const depositInvoices = new Set(workspace.ledger.filter(entry => entry.invoice &&
      (entry.category || entry.note?.trim())?.toLowerCase() === "deposit").map(entry => entry.id));
    for (const entry of workspace.ledger) {
      if (!["Payment", "Refund", "Deposit applied", "Expense"].includes(entry.type) || entry.voidedOn ||
        !entry.date?.startsWith(asOf.slice(0, 4) + "-") || entry.date > asOf ||
        depositInvoices.has(entry.invoiceId)) continue;
      const currency = entry.type === "Expense" ? currencyByProperty.get(entry.property) : currencyByLease.get(entry.lease);
      const months = totals.get(currency);
      const month = Number(entry.date.slice(5, 7)) - 1;
      if (!months || month < 0 || month > 11 || !Number.isFinite(Number(entry.amount))) continue;
      const cents = Math.round(Number(entry.amount) * 100);
      if (entry.type === "Expense") months[month].expenses += cents;
      else months[month].income += entry.type === "Refund" ? -cents : cents;
    }
  }
  return totals;
}

function managerDashboard(properties, spaces, leases, workspaces, composite, money, asOf, selectedCurrency) {
  const element = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  const number = new Intl.NumberFormat("en-CA");
  const percent = (occupied, total) => total ? Math.round(100 * occupied / total) + "%" : "—";
  const managedProperties = new Set(properties.map(property => composite(property)));
  const occupied = new Set(leases.filter(lease => {
    const end = lease.confirmed_end_date || lease.fixed_end_date;
    return lease.start_date <= asOf && (!end || end >= asOf);
  }).map(lease => composite(lease, lease.space_id)));
  let totalSpaces = 0;
  let totalOccupied = 0;
  for (const space of spaces) {
    if (!managedProperties.has(composite(space, space.property_id))) continue;
    totalSpaces++;
    if (occupied.has(composite(space))) {
      totalOccupied++;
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
  if (!workspaces) {
    section.append(element("p", "Income records could not be loaded. Sign in again to retry."));
    return [overview, section];
  }
  const totals = monthlyPerformance(properties, workspaces, asOf);
  if (!totals.size) {
    section.append(element("p", "Add a property to track monthly income."));
    return [overview, section];
  }
  const year = Number(asOf.slice(0, 4));
  const monthFormat = new Intl.DateTimeFormat("en-CA", { month: "short", timeZone: "UTC" });
  section.append(element("p", year + " · Income less expenses, after refunds and excluding deposits held. Amounts are in their original currencies.", "portal-summary-note"));
  const series = (selectedCurrency ? [selectedCurrency] : ["CAD", "USD"]).map(currency => {
    const breakdown = totals.get(currency) ?? Array.from({ length: 12 }, () => ({ income: 0, expenses: 0 }));
    return { currency, breakdown, months: breakdown.map(({ income, expenses }) => income - expenses) };
  });
  const legend = element("ul", undefined, "portal-income-legend");
  for (const { currency, months } of series) {
    const item = element("li", money(months.reduce((sum, amount) => sum + amount, 0), currency) + " net year to date");
    item.dataset.currency = currency;
    legend.append(item);
  }
  section.append(legend);
  const scroll = element("div", undefined, "portal-table-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Monthly income less expenses");
  const chart = element("ol", undefined, "portal-income-chart");
  const amounts = series.flatMap(({ months }) => months);
  const minimum = Math.min(0, ...amounts);
  const maximum = Math.max(0, ...amounts);
  const roughStep = Math.max(1, (maximum - minimum || 100) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].find(value => value * magnitude >= roughStep) * magnitude;
  const low = Math.floor(minimum / step) * step;
  const high = Math.max(low + step, Math.ceil(maximum / step) * step);
  const span = high - low;
  const zero = -100 * low / span;
  const graph = element("div", undefined, "portal-income-graph");
  const axis = element("div", undefined, "portal-income-axis");
  axis.setAttribute("aria-hidden", "true");
  const axisFormat = new Intl.NumberFormat("en-CA", { notation: "compact", maximumFractionDigits: 2 });
  for (let value = low; value <= high; value += step) {
    const tick = element("span", axisFormat.format(value / 100));
    tick.style.bottom = (100 * (value - low) / span) + "%";
    axis.append(tick);
  }
  for (let month = 0; month < 12; month++) {
    const column = element("li");
    const plot = element("div", undefined, "portal-income-plot");
    plot.setAttribute("aria-hidden", "true");
    if (selectedCurrency) plot.classList.add("portal-income-single");
    plot.style.setProperty("--zero", zero + "%");
    plot.style.setProperty("--grid-step", (100 * step / span) + "%");
    const name = monthFormat.format(Date.UTC(year, month, 1));
    const label = element("span", name);
    const detail = element("small", undefined, "portal-income-detail");
    for (const { currency, months, breakdown } of series) {
      const { income, expenses } = breakdown[month];
      detail.append(element("strong", money(months[month], currency) + " net"),
        element("span", money(income, currency) + " income · " + money(expenses, currency) + " expenses"));
    }
    column.tabIndex = 0;
    column.append(plot, label, detail);
    for (const { currency, months } of series) {
      const amount = months[month];
      const bar = element("span", undefined, amount < 0 ? "portal-income-negative" : "");
      bar.dataset.currency = currency;
      bar.style.bottom = (zero + Math.min(0, 100 * amount / span)) + "%";
      bar.style.height = Math.abs(100 * amount / span) + "%";
      plot.append(bar);
    }
    chart.append(column);
  }
  graph.append(axis, chart);
  scroll.append(graph);
  section.append(scroll);
  return [overview, section];
}

async function showWorkspace(welcome = false) {
  const portfolioResponse = await request("/rest/v1/portfolios?select=id&order=id");
  if (!portfolioResponse.ok) throw new Error("Workspace access could not be checked.");
  const portfolios = await portfolioResponse.json();
  const manager = portfolios.length > 0;
  if (tenantOnly && manager) throw new Error("Use the property manager login for this account.");
  const [properties, spaces, leases, invoices, tenants, workspaces] = await Promise.all([
    rows("properties", "portfolio_id,id,name,address,currency"),
    rows("spaces", "portfolio_id,id,property_id,name,kind"),
    rows("leases", "portfolio_id,id,space_id,start_date,fixed_end_date,confirmed_end_date,rent_cents,billing_frequency"),
    manager ? [] : invoiceRows(),
    manager ? [] : rows("tenants", "portfolio_id,id,name,email"),
    manager ? Promise.all(portfolios.map(async portfolio => {
      const response = await post("/rest/v1/rpc/load_manager_workspace", { target: portfolio.id });
      if (!response.ok) throw new Error("Income records could not be loaded.");
      return { ...((await response.json()).workspace), portfolioId: portfolio.id };
    })).catch(() => null) : null
  ]);
  const needsPortfolio = !manager && tenants.length === 0;
  if (tenantOnly && needsPortfolio) throw new Error("Use your invitation to activate your tenant account.");
  const composite = (row, id = row.id) => row.portfolio_id + ":" + id;
  const propertyIndex = new Map(properties.map(property => [composite(property), property]));
  const spaceIndex = new Map(spaces.map(space => [composite(space), space]));
  const leaseIndex = new Map(leases.map(lease => [composite(lease), lease]));
  const money = (cents, currency) => new Intl.NumberFormat("en-CA", { style: "currency", currency, currencyDisplay: "code" }).format(cents / 100);
  const asOf = new Date().toLocaleDateString("sv-SE");
  const label = { monthly: "Monthly", weekly: "Weekly", every_two_weeks: "Every two weeks" };
  if (manager) {
    const filters = document.createElement("div");
    filters.className = "portfolio-filters";
    filters.innerHTML = '<label>Location<select name="country"><option value="">All locations</option><option value="CA">Canada</option><option value="US">United States</option></select></label>' +
      '<label>Currency<select name="currency"><option value="">Both</option><option>CAD</option><option>USD</option></select></label>';
    const country = filters.querySelector('[name="country"]');
    const currency = filters.querySelector('[name="currency"]');
    country.disabled = !workspaces;
    const dashboard = document.createElement("div");
    dashboard.className = "portal-filtered-dashboard";
    const renderDashboard = () => {
      const scopedWorkspaces = country.value ? workspaces.map(workspace => ({
        ...workspace, properties: workspace.properties.filter(property =>
          /^(CA|US)(?:-|$)/i.exec(property.jurisdiction?.trim() ?? "")?.[1].toUpperCase() === country.value)
      })) : workspaces;
      const propertyKeys = new Set(scopedWorkspaces?.flatMap(workspace =>
        workspace.properties.map(property => composite({ portfolio_id: workspace.portfolioId }, property.id))));
      const scopedProperties = properties.filter(property => (!country.value || propertyKeys.has(composite(property))) &&
        (!currency.value || property.currency === currency.value));
      dashboard.replaceChildren(...managerDashboard(scopedProperties, spaces, leases, scopedWorkspaces, composite, money, asOf, currency.value));
    };
    filters.addEventListener("change", renderDashboard);
    renderDashboard();
    records.replaceChildren(filters, dashboard);
  } else if (!needsPortfolio) {
    tenantNavigation?.abort();
    tenantNavigation = new AbortController();
    document.querySelector("#tenant-sidebar")?.remove();
    const title = document.createElement("h1");
    title.id = "tenant-portal-heading";
    const sidebar = document.createElement("aside");
    sidebar.id = "tenant-sidebar";
    sidebar.innerHTML = '<div class="brand"><span aria-hidden="true">PO</span> PropertyOS</div>';
    const navigation = document.createElement("nav");
    navigation.className = "tenant-portal-nav";
    navigation.setAttribute("aria-label", "Tenant portal");
    sidebar.append(navigation);
    const rental = document.createElement("div");
    rental.className = "portal-filtered-dashboard";
    const dialog = invoiceElement("dialog", null, "tenant-invoice-dialog");
    dialog.setAttribute("aria-labelledby", "tenant-invoice-title");
    let currentView = "overview";
    const statuses = ["All", "Open", "Partially paid", "Overdue", "Paid", "Partially refunded", "Refunded", "Void"];
    let selectedStatus = "All";
    const paymentEvents = invoice => (invoice.settlement_events || []).filter(event => event.date && event.date <= asOf);
    const invoiceBalances = invoices.map(invoice => {
      const events = paymentEvents(invoice);
      const paid = events.reduce((sum, event) => sum + (event.refund ? 0 : Number(event.cents)), 0);
      const refunded = events.reduce((sum, event) => sum + (event.refund ? Number(event.cents) : 0), 0);
      const total = Number(invoice.amount_cents);
      const remaining = invoice.voided_on ? 0 : invoice.settlement_events ? total - paid : invoice.remaining_cents;
      const overdue = remaining > 0 && invoice.due_date < asOf;
      const status = invoice.voided_on ? "Void" : remaining == null ? "—" :
        remaining <= 0 ? (refunded ? (refunded >= paid ? "Refunded" : "Partially refunded") : "Paid") :
        paid ? "Partially paid" : "Open";
      return { invoice, events, paid, refunded, total, remaining, overdue, status };
    }).sort((a, b) => b.invoice.due_date.localeCompare(a.invoice.due_date) || a.invoice.reference.localeCompare(b.invoice.reference));
    const renderInvoices = () => {
      const financials = currentView === "financials";
      const visible = invoiceBalances.filter(({ remaining, status, overdue }) => financials ?
        selectedStatus === "All" || selectedStatus === status || (selectedStatus === "Overdue" && overdue) :
        remaining > 0);
      const heading = financials ? "Invoices" : "Open invoices";
      if (!visible.length) return section("my-invoices", heading, [],
        !financials ? "No open invoices." : selectedStatus === "All" ? "No invoices yet." : "No invoices match the selected status.");
      const card = invoiceElement("section", null, "card tenant-invoice-card");
      card.id = "my-invoices";
      card.append(invoiceElement("h2", heading));
      const { frame, body } = invoiceTable(["Status", "Due date", "Category", "Rental space", "Total", "Balance"], "Invoices");
      card.append(frame);
      paginate(card, body, visible, heading, entries => {
        let month;
        for (const { invoice, events, paid, refunded, total, remaining, overdue, status } of entries) {
          const period = invoice.due_date.slice(0, 7);
          if (period !== month) {
            month = period;
            const group = body.insertRow();
            group.className = "transaction-month";
            const label = new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });
            const cell = invoiceElement("th", label.format(new Date(month + "-01")));
            cell.colSpan = 6;
            group.append(cell);
          }
          const state = overdue ? (status === "Partially paid" ? "Partially paid · Overdue" : "Overdue") : status;
          const amount = cents => cents == null ? "—" : money(cents, invoice.currency);
          const lease = leaseIndex.get(composite(invoice, invoice.lease_id));
          const space = lease && spaceIndex.get(composite(lease, lease.space_id));
          const property = space && propertyIndex.get(composite(space, space.property_id));
          const rentalSpace = [property?.name, space?.name].filter(Boolean).join(" · ") || "—";
          const row = body.insertRow();
          row.insertCell().append(invoiceElement("span", state, "transaction-status" + (overdue ? " overdue" : state === "Paid" ? " paid" : "")));
          row.insertCell().textContent = invoice.due_date;
          const category = row.insertCell();
          category.append(invoiceElement("div", invoice.category || "—"));
          const reference = invoiceElement("button", invoice.reference, "tenant-invoice-link");
          reference.type = "button";
          category.append(reference);
          if (invoice.description) category.append(document.createTextNode(" · " + invoice.description));
          row.insertCell().textContent = rentalSpace;
          const totalCell = row.insertCell();
          totalCell.className = "transaction-money";
          totalCell.textContent = amount(total);
          const balanceCell = row.insertCell();
          balanceCell.className = "transaction-money";
          balanceCell.append(invoiceElement("strong", amount(remaining)));
          reference.addEventListener("click", () => {
            const title = invoiceElement("h2", invoice.reference);
            title.id = "tenant-invoice-title";
            const close = invoiceElement("button", "Close", "secondary");
            close.type = "button";
            close.addEventListener("click", () => dialog.close());
            const header = invoiceElement("header", null, "portal-dashboard-header");
            header.append(title, close);
            const balance = invoiceFields([["Status", state], ["Paid", invoice.settlement_events ? amount(invoice.voided_on ? 0 : paid) : "—"],
              ["Remaining", amount(remaining)], ...(refunded && !invoice.voided_on ? [["Refunded", amount(refunded)]] : [])], "property-stats");
            const details = invoiceFields([["Rental space", rentalSpace], ["Lease start", lease?.start_date], ["Entry type", "Invoice"],
              ["Category", invoice.category], ["Amount", amount(total)], ["Issued", invoice.issue_date], ["Due date", invoice.due_date],
              ["Payment method", invoice.payment_method], ["Reference", invoice.reference], ["Description", invoice.description],
              ...(invoice.voided_on ? [["Voided on", invoice.voided_on]] : [])], "tenant-invoice-fields");
            const history = invoiceTable(["Date", "Method", "Amount"], "Payment history");
            const historySection = invoiceElement("div");
            historySection.append(history.frame);
            const sorted = [...events].sort((a, b) => b.date.localeCompare(a.date));
            paginate(historySection, history.body, sorted, "Payment history", items => items.forEach(event => {
              const payment = history.body.insertRow();
              payment.insertCell().textContent = event.date;
              payment.insertCell().textContent = event.type === "Deposit applied" ? event.type :
                [event.refund ? "Refund" : "", event.method].filter(Boolean).join(" · ") || "Payment";
              payment.insertCell().textContent = amount(event.cents);
            }));
            dialog.replaceChildren(header, invoiceElement("h3", "Invoice balance"), balance,
              invoiceElement("h3", "Payment history"), events.length ? historySection :
                invoiceElement("p", invoice.settlement_events ? "No payments applied to this invoice." : "Payment history is unavailable."),
              invoiceElement("h3", "Details"), details);
            dialog.showModal();
          });
        }
      });
      return card;
    };
    const renderTransactions = () => {
      const entries = invoices
        .flatMap(invoice => paymentEvents(invoice).map(event => ({ invoice, event })))
        .sort((a, b) => b.event.date.localeCompare(a.event.date));
      if (!entries.length) return section("tenant-transactions", "Payments and refunds", [], "No payments or refunds yet.");
      const card = invoiceElement("section", null, "card tenant-invoice-card");
      card.append(invoiceElement("h2", "Payments and refunds"));
      const { frame, body } = invoiceTable(["Date", "Invoice", "Type", "Method", "Amount"], "Payments and refunds");
      card.append(frame);
      paginate(card, body, entries, "Payments and refunds", items => items.forEach(({ invoice, event }) => {
        const row = body.insertRow();
        for (const value of [event.date, invoice.reference, event.type || (event.refund ? "Refund" : "Payment"),
          event.method || "—", money(event.cents, invoice.currency)]) {
          row.insertCell().textContent = value;
        }
      }));
      return card;
    };
    const renderLeases = () => {
      if (!leases.length) return section("my-leases", "Lease history", [], "No leases are available for this account.");
      const { frame, body } = invoiceTable(["Status", "Rental space", "Starts", "Fixed term ends", "Tenancy ends", "Rent"], "Leases");
      const table = invoiceElement("div");
      table.append(frame);
      paginate(table, body, leases, "Leases", items => items.forEach(lease => {
        const space = spaceIndex.get(composite(lease, lease.space_id));
        const property = space && propertyIndex.get(composite(space, space.property_id));
        const state = lease.start_date > asOf ? "Scheduled" : lease.confirmed_end_date && lease.confirmed_end_date < asOf ? "Ended" : "Active";
        const row = body.insertRow();
        row.insertCell().append(invoiceElement("span", state, "transaction-status"));
        for (const value of [[property?.name, space?.name].filter(Boolean).join(" · "), lease.start_date,
          lease.fixed_end_date, lease.confirmed_end_date,
          [money(lease.rent_cents, property?.currency || "CAD"), label[lease.billing_frequency]].filter(Boolean).join(" · ")]) {
          row.insertCell().textContent = value || "—";
        }
      }));
      return table;
    };
    const renderFinancials = () => {
      const filters = invoiceElement("div", null, "transaction-statuses");
      filters.setAttribute("role", "group");
      filters.setAttribute("aria-label", "Invoice status");
      const results = invoiceElement("div");
      results.append(renderInvoices());
      for (const status of statuses) {
        const button = invoiceElement("button", status, "secondary");
        button.type = "button";
        button.setAttribute("aria-pressed", String(status === selectedStatus));
        button.addEventListener("click", () => {
          selectedStatus = status;
          for (const option of filters.children) {
            option.setAttribute("aria-pressed", String(option === button));
          }
          results.replaceChildren(renderInvoices());
        });
        filters.append(button);
      }
      return [filters, results, renderTransactions()];
    };
    const renderProfiles = () => {
      const profiles = invoiceElement("div");
      const cards = invoiceElement("div", null, "portal-filtered-dashboard");
      profiles.append(cards);
      paginate(profiles, cards, tenants, "Tenant profiles", items => cards.append(...items.map(tenantContactCard)));
      return profiles;
    };
    const pages = new Map([
      ["overview", ["Overview", () => [
        section("my-rental", "My rental", spaces.map(space => {
          const property = propertyIndex.get(composite(space, space.property_id));
          return [property?.name, property?.address, space.name].filter(Boolean).join(" · ");
        }), "No rentals available.", true),
        renderInvoices()
      ]]],
      ["leases", ["Leases", () => [renderLeases()]]],
      ["financials", ["Financials", renderFinancials]],
      ["maintenance", ["Maintenance requests", () => {
        const eligible = new Set(leases.filter(lease => !lease.confirmed_end_date || lease.confirmed_end_date >= asOf)
          .map(lease => composite(lease, lease.space_id)));
        return [maintenancePage(tenants, spaces.filter(space => eligible.has(composite(space))), (portfolio_id, id) => {
          const space = spaceIndex.get(composite({ portfolio_id }, id));
          const property = space && propertyIndex.get(composite(space, space.property_id));
          return [property?.name, space?.name].filter(Boolean).join(" · ") || "—";
        })];
      }]],
      ["profile", ["My profile", () => [renderProfiles()]]]
    ]);
    const renderView = () => {
      const [heading, render] = pages.get(currentView);
      title.textContent = currentView === "overview" && welcome ? "Welcome to your tenant portal" : heading;
      for (const link of navigation.querySelectorAll("a")) {
        if (link.hash === "#" + currentView) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
      rental.replaceChildren(...render());
    };
    for (const [key, [heading]] of pages) {
      const link = invoiceElement("a", heading);
      link.href = "#" + key;
      navigation.append(link);
    }
    const updateRoute = () => {
      if (!sidebar.isConnected) return;
      const key = location.hash.slice(1);
      currentView = pages.has(key) ? key : "overview";
      renderView();
    };
    window.addEventListener("hashchange", updateRoute, { signal: tenantNavigation.signal });
    records.replaceChildren(title, rental, dialog);
    document.querySelector(".portal-header").before(sidebar);
    document.body.classList.add("tenant-workspace");
    updateRoute();
  }
  subtitle.textContent = manager ? "Manager preview" : needsPortfolio ? "Set up your portfolio" : "Tenant portal";
  description.hidden = mode.hidden = social.hidden = true;
  portfolioForm.hidden = !needsPortfolio;
  document.querySelector(".portal-layout").hidden = !needsPortfolio;
  if (needsPortfolio) records.replaceChildren();
  if (manager) {
    const openWorkspace = document.createElement("button");
    openWorkspace.type = "button";
    openWorkspace.textContent = "Open manager workspace";
    openWorkspace.addEventListener("click", () => {
      sessionStorage.setItem(managerSessionKey, JSON.stringify({ token: accessToken, portfolio: portfolios[0].id }));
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

function saveTenantSession(session) {
  if (!tenantOnly) return;
  const { access_token, refresh_token, expires_at, expires_in } = session;
  const expiresAt = Number(expires_at) || Math.floor(Date.now() / 1000) + Number(expires_in || 0);
  sessionStorage.setItem(tenantSessionKey, JSON.stringify({ access_token, refresh_token, expires_at: expiresAt }));
}

async function restoreTenantSession() {
  const raw = sessionStorage.getItem(tenantSessionKey);
  if (!raw) return;
  let session;
  try {
    session = JSON.parse(raw);
  } catch {
    sessionStorage.removeItem(tenantSessionKey);
    return;
  }
  if (!session?.access_token) {
    sessionStorage.removeItem(tenantSessionKey);
    return;
  }
  if (session.expires_at > Math.floor(Date.now() / 1000) + 30) {
    accessToken = session.access_token;
    const result = await request("/auth/v1/user");
    if (result.ok) {
      await showWorkspace();
      return;
    }
    accessToken = undefined;
    if (result.status !== 401 && result.status !== 403) throw new Error("Your session could not be checked. Refresh to try again.");
  }
  if (session.refresh_token) {
    const result = await post("/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    if (result.ok) {
      await connectSession(result, true);
      return;
    }
    if (![400, 401, 403].includes(result.status)) throw new Error("Your session could not be renewed. Refresh to try again.");
  }
  sessionStorage.removeItem(tenantSessionKey);
  throw new Error("Your session expired. Sign in to continue.");
}

async function connectSession(response, restoring = false) {
  const session = await response.json();
  if (!session.access_token) throw new Error("Sign-in could not be completed.");
  accessToken = session.access_token;
  if (restoring) saveTenantSession(session);
  await showWorkspace();
  if (!restoring) saveTenantSession(session);
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!config || submit.disabled) return;
  submit.disabled = true;
  status.textContent = tenantInvite ? "Setting up your account…" : creating ? "Creating account…" : "Signing in…";
  const fields = new FormData(form);
  try {
    if (tenantInvite) {
      const update = await request("/auth/v1/user", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: fields.get("password") })
      });
      if (!update.ok) throw new Error("Could not save your password. Try a different password or reopen the invitation.");
      const claim = await post("/rest/v1/rpc/accept_tenant_portal_invite", tenantInvite);
      if (!claim.ok) throw new Error("Your password was saved, but the invitation could not be accepted. Ask your property manager for a new link.");
      tenantInvite = undefined;
      form.elements.email.readOnly = false;
      accountMode(false);
      try {
        await showWorkspace(true);
        saveTenantSession({ access_token: accessToken, refresh_token: authFragment.get("refresh_token"),
          expires_at: authFragment.get("expires_at"), expires_in: authFragment.get("expires_in") });
      } catch {
        mode.hidden = social.hidden = tenantOnly;
        throw new Error("Your account is ready. Sign in to open your tenant portal.");
      }
      return;
    }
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
    if (!tenantInvite) accessToken = undefined;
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
  tenantNavigation?.abort();
  document.querySelector("#tenant-sidebar")?.remove();
  document.body.classList.remove("tenant-workspace");
  sessionStorage.removeItem(managerSessionKey);
  sessionStorage.removeItem(tenantSessionKey);
  const token = accessToken;
  accessToken = undefined;
  records.replaceChildren();
  document.querySelector(".portal-layout").hidden = false;
  form.reset();
  form.hidden = false;
  signOut.hidden = true;
  portfolioForm.hidden = true;
  portfolioForm.reset();
  mode.hidden = social.hidden = tenantOnly;
  description.hidden = false;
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
const authFragment = new URLSearchParams(incoming.hash.slice(1));
const confirmation = authFragment.get("type") === "signup";
const invitationToken = (authFragment.get("type") === "invite" || (tenantOnly && authFragment.get("type") === "recovery"))
  ? authFragment.get("access_token") : null;
if (code || callbackError || authFragment.has("access_token")) history.replaceState(null, "", callback);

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
      if (invitationToken) {
        sessionStorage.removeItem(tenantSessionKey);
        accessToken = invitationToken;
        const result = await request("/auth/v1/user");
        if (!result.ok) throw new Error("This invitation is invalid or expired.");
        const user = await result.json();
        const invite = user.user_metadata?.portal_invite;
        if (!invite?.target || !invite.tenant || !user.email) throw new Error("This invitation is invalid.");
        tenantInvite = { target: invite.target, tenant: invite.tenant };
        sessionStorage.removeItem(managerSessionKey);
        subtitle.textContent = "Set up your tenant portal";
        description.textContent = "Use your invited email to sign in. Choose a password for your account.";
        form.elements.email.value = user.email;
        form.elements.email.readOnly = true;
        password.autocomplete = "new-password";
        password.minLength = 8;
        submit.textContent = "Save password";
        mode.hidden = social.hidden = true;
        password.focus();
      } else if (code) {
        if (!verifier) throw new Error("Start social sign-in again from this tab.");
        const result = await post("/auth/v1/token?grant_type=pkce", { auth_code: code, code_verifier: verifier });
        if (!result.ok) throw new Error("Social sign-in expired or could not be completed. Please try again.");
        await connectSession(result);
      } else if (confirmation) {
        status.textContent = "Email confirmed. Sign in to continue.";
      } else if (tenantOnly) {
        await restoreTenantSession();
      } else {
        const session = JSON.parse(sessionStorage.getItem(managerSessionKey) || "null");
        if (session?.token && session.portfolio) {
          accessToken = session.token;
          try {
            await showWorkspace();
          } catch {
            sessionStorage.removeItem(managerSessionKey);
            throw new Error("Your dashboard session could not be restored. Sign in to continue.");
          }
        }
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
