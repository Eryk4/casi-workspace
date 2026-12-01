const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");
const { CookieJar, JSDOM } = require("jsdom");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => module._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      },
      fileName: filename,
    }).outputText, filename,
  );
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolveAlias(request, ...args) {
  if (request.startsWith("@/")) {
    request = path.join(__dirname, "..", "src", request.slice(2));
  }
  return originalResolve.call(this, request, ...args);
};
const originalLoad = Module._load;
Module._load = function loadWithRouter(request, ...args) {
  if (request === "next/navigation") return { usePathname: () => window.location.pathname };
  return originalLoad.call(this, request, ...args);
};

const url = "http://127.0.0.1:3000/rozliczenia/naliczenia";
const cookieJar = new CookieJar();
const createTab = () => new JSDOM('<div id="root"></div>', { url, cookieJar });
function activateTab(tab) {
  globalThis.window = tab.window;
  globalThis.self = tab.window;
  globalThis.document = tab.window.document;
  globalThis.navigator = tab.window.navigator;
  globalThis.CustomEvent = tab.window.CustomEvent;
}
const dom = createTab();
activateTab(dom);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const Page = require("../src/app/rozliczenia/naliczenia/page.tsx").default;
const { WorkspaceOrganizationBoundary } = require("../src/context/WorkspaceOrganizationBoundary.tsx");
const { AppShell } = require("../src/layouts/AppShell.tsx");
const workspaceRoutes = [
  { path: "/rozliczenia/naliczenia", page: Page, endpoint: "/api/billing/charge-generation/models" },
  { path: "/work-items", page: require("../src/app/work-items/page.tsx").default, endpoint: "/api/work-items", marker: "Zadanie" },
  { path: "/faktury", page: require("../src/app/faktury/page.tsx").default, endpoint: "/api/invoices/verification-inbox", marker: "Faktura" },
  { path: "/dokumenty", page: require("../src/app/dokumenty/page.tsx").default, endpoint: "/api/knowledge/documents", marker: "Dokument" },
];
const screen = () => React.createElement(WorkspaceOrganizationBoundary, { view: "charges", routeKey: "/rozliczenia/naliczenia" }, React.createElement(Page));

const calls = [];
let navigationRequests = null;
const organizationOptions = [
  { id: 42, name: "Misja testowa", role: "operator", legacy_writes: false, capabilities: ["billing.charges.generate", "work_items.read", "knowledge.read"] },
  { id: 54, name: "CASI testowe", role: "organization_admin", legacy_writes: true, capabilities: ["billing.charges.generate", "billing.models.manage", "billing.read", "work_items.read", "knowledge.read"] },
];
let loadOrganizations = () => response(organizationOptions);
function response(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}
const result = {
  period_label: "Grudzień 2026", due_date: "2026-12-18", lesson_count: 4, charge_count: 1, total_amount: 57,
  charges: [{ student_full_name: "Uczeń testowy", base_amount: 57, total_amount: 57 }],
};
globalThis.fetch = async (url, options) => {
  const request = new URL(url, window.location.origin);
  const input = options.body ? JSON.parse(options.body) : null;
  const organizationId = request.searchParams.get("organization_id");
  calls.push({ endpoint: request.pathname.split("/").at(-1), organizationId, input });
  navigationRequests?.push({ path: request.pathname, organizationId, method: options.method, credentials: options.credentials });
  switch (request.pathname) {
    case "/api/workspace/organizations":
      return loadOrganizations();
    case "/api/session/current":
      return response({ authenticated: true, user: { user_id: 1, organization_id: 54, capabilities: organizationOptions[1].capabilities } });
    case "/api/organizations":
      return response([organizationOptions[1]]);
    case "/api/internal-notifications/unread-count":
      return response({ unread_count: 0 });
    case "/api/work-items":
      return response([{ work_item_id: Number(organizationId), title: `Zadanie organizacji ${organizationId}`, status: "w_toku" }]);
    case "/api/knowledge/documents":
      return response({ documents: [{ knowledge_document_id: Number(organizationId), title: `Dokument organizacji ${organizationId}` }] });
    case "/api/invoices/verification-inbox":
      return response({
        summary: { total_open_count: 1 },
        sections: { verification: { title: "Do weryfikacji", count: 1, items: [{ invoice_id: Number(organizationId), invoice_number: `Faktura organizacji ${organizationId}` }] } },
      });
    case "/api/billing/models":
      assert.equal(request.searchParams.get("organization_id"), "54");
      return response([]);
    case "/api/billing/charge-generation/models":
      return response(request.searchParams.get("organization_id") === "42" ? [{ billing_model_id: 7, name: "Model testowy", school_year: "2026/2027", settlement_mode: "monthly" }] : []);
    case "/api/billing/charge-generation/periods":
      assert.equal(request.searchParams.get("billing_model_id"), "7");
      return response([result.period_label]);
    case "/api/billing/charge-generation/preview":
      return response({ ...result, preview_token: "synthetic-token" });
    case "/api/billing/charge-generation/confirm":
    case "/api/billing/charge-generation/result":
      return response(result);
    default:
      throw new Error(`Unexpected request: ${url}`);
  }
};
const container = document.getElementById("root");
const root = createRoot(container);
const button = (caption) => [...container.querySelectorAll("button")].find((item) => item.textContent === caption);
function inputValue(input, value) {
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function selectOrganization(tab, id) {
  await act(async () => {
    const select = tab.window.document.querySelector("#workspace-active-organization");
    select.value = id;
    select.dispatchEvent(new tab.window.Event("change", { bubbles: true }));
  });
}

async function testIndependentTabs() {
  const first = createTab();
  const second = createTab();
  // Same origin: cookies and localStorage are shared, sessionStorage is separate.
  Object.defineProperty(second.window, "localStorage", { value: first.window.localStorage });
  first.window.document.cookie = "mock_session=one-account; Path=/";
  let allowedOrganizations = organizationOptions;
  loadOrganizations = () => {
    assert.equal(window.document.cookie, "mock_session=one-account");
    return response(allowedOrganizations);
  };

  async function mount(tab) {
    activateTab(tab);
    const root = createRoot(document.getElementById("root"));
    await act(async () => root.render(screen()));
    return root;
  }

  function assertTab(tab, id, role) {
    assert.equal(tab.window.document.querySelector("#workspace-active-organization").value, id);
    assert.ok(tab.window.document.body.textContent.includes(`Rola w organizacji: ${role}`));
  }

  async function reload(tab, root, id, role) {
    activateTab(tab);
    await act(async () => root.unmount());
    const before = calls.length;
    const reloaded = await mount(tab);
    assertTab(tab, id, role);
    const reads = calls.slice(before);
    assert.equal(reads.filter(({ endpoint }) => endpoint === "organizations").length, 1);
    assert.ok(reads.some(({ endpoint, organizationId }) => endpoint === "models" && organizationId === id));
    assert.ok(reads.every(({ endpoint, organizationId, input }) =>
      input === null && (endpoint === "organizations" || organizationId === id)));
    return reloaded;
  }

  let firstRoot = await mount(first);
  let secondRoot = await mount(second);
  assertTab(first, "42", "Operator");
  assertTab(second, "42", "Operator");
  const before = calls.length;
  activateTab(first);
  await selectOrganization(first, "54");
  assertTab(first, "54", "Administrator");
  assertTab(second, "42", "Operator");
  assert.ok(calls.slice(before).some(({ organizationId }) => organizationId === "54"));
  assert.ok(calls.slice(before).every(({ organizationId }) => organizationId === "54"));

  // Remounts emulate a refresh while retaining each tab's storage.
  secondRoot = await reload(second, secondRoot, "42", "Operator");
  firstRoot = await reload(first, firstRoot, "54", "Administrator");
  assertTab(second, "42", "Operator");

  function isModuleRead({ path }) {
    return path === "/api/billing/models" || workspaceRoutes.some(({ endpoint }) => endpoint === path);
  }

  async function renderRoute(tab, root, route) {
    activateTab(tab);
    navigationRequests = [];
    // Simulate Next committing a route; keep the actual AppShell mounted across transitions.
    tab.window.history.pushState(null, "", route.path);
    await act(async () => root.render(React.createElement(AppShell, null, React.createElement(route.page))));
  }

  async function navigate(tab, root, route, id, role) {
    await renderRoute(tab, root, route);
    assertTab(tab, id, role);
    const scoped = navigationRequests.filter(isModuleRead);
    assert.equal(navigationRequests.filter(({ path }) => path === "/api/workspace/organizations").length, 1);
    assert.ok(scoped.some(({ path }) => path === route.endpoint), `Missing read on ${route.path}`);
    assert.ok(scoped.every(({ organizationId }) => organizationId === id), `Wrong organization on ${route.path}`);
    assert.ok(navigationRequests.every(({ method, credentials }) => method === "GET" && credentials === "include"));
    if (route.marker) {
      const displayed = tab.window.document.querySelector("main").textContent;
      assert.ok(displayed.includes(`${route.marker} organizacji ${id}`), `Missing record on ${route.path}: ${displayed}`);
      assert.ok(!displayed.includes(`${route.marker} organizacji ${id === "54" ? "42" : "54"}`));
    }
    navigationRequests = null;
  }

  const [charges, ...otherRoutes] = workspaceRoutes;
  for (const route of [charges, ...otherRoutes, charges]) {
    await navigate(first, firstRoot, route, "54", "Administrator");
    assertTab(second, "42", "Operator");
    await navigate(second, secondRoot, route, "42", "Operator");
    assertTab(first, "54", "Administrator");
  }

  const [tasks, invoices, documents] = otherRoutes;
  // The second tab has used its automatically selected organization since mount.
  await navigate(second, secondRoot, documents, "42", "Operator");
  const savedChoice = "casi.billing.organization.v1";
  allowedOrganizations = [organizationOptions[1]];
  const respondWithMemberships = loadOrganizations;
  let finishAccessCheck;
  loadOrganizations = () => new Promise((resolve) => {
    const result = respondWithMemberships();
    finishAccessCheck = () => resolve(result);
  });

  await renderRoute(second, secondRoot, invoices);
  const missionView = second.window.document.querySelector("main");
  assert.match(missionView.textContent, /Sprawdzanie dostępu do organizacji/);
  assert.doesNotMatch(missionView.textContent, /Dokument organizacji 42|Faktura organizacji/);
  assert.ok(!navigationRequests.some(isModuleRead));
  await act(async () => finishAccessCheck());
  loadOrganizations = respondWithMemberships;
  assert.match(missionView.textContent, /Wybierz organizację, aby rozpocząć/);
  assert.doesNotMatch(missionView.textContent, /Dokument organizacji 42|Faktura organizacji|zaloguj się/i);
  const selector = missionView.querySelector("#workspace-active-organization");
  assert.equal(selector.value, "");
  assert.deepEqual([...selector.options].map((option) => option.value), ["", "54"]);
  assert.equal(second.window.sessionStorage.getItem(savedChoice), "42");
  assert.equal(navigationRequests.filter(({ path }) => path === "/api/workspace/organizations").length, 1);
  assert.ok(navigationRequests.every((request) => !isModuleRead(request) && request.method === "GET"));

  assertTab(first, "54", "Administrator");
  await navigate(first, firstRoot, tasks, "54", "Administrator");
  assert.equal(first.window.sessionStorage.getItem(savedChoice), "54");
  assert.equal(missionView.querySelector("#workspace-active-organization").value, "");

  activateTab(second);
  await selectOrganization(second, "54");
  assertTab(second, "54", "Administrator");
  assert.match(missionView.textContent, /Faktura organizacji 54/);

  activateTab(first);
  await act(async () => firstRoot.unmount());
  activateTab(second);
  await act(async () => secondRoot.unmount());
  first.window.close();
  second.window.close();
  activateTab(dom);
}

async function run() {
  await act(async () => root.render(screen()));
  assert.match(container.textContent, /Rola w organizacji: Operator/);
  assert.doesNotMatch(container.textContent, /administracja|Utwórz model/);
  assert.equal(button("Zatwierdź i wygeneruj naliczenia"), undefined);
  await act(async () => {
    const select = container.querySelector("form select");
    select.value = "7";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.equal(container.querySelector("datalist option").value, result.period_label);
  await act(async () => {
    inputValue(container.querySelector("input[list]"), result.period_label);
    inputValue(container.querySelector("input[type=date]"), result.due_date);
    inputValue(container.querySelector("input[type=number]"), "4");
  });
  const input = { billing_model_id: 7, period_label: result.period_label, due_date: result.due_date, lesson_count: 4 };
  await act(async () => container.querySelector("form").requestSubmit());
  assert.deepEqual(calls.at(-1), { endpoint: "preview", organizationId: "42", input });
  assert.match(container.textContent, /Nic nie zostało jeszcze zapisane/);
  assert.equal(calls.filter(({ endpoint }) => endpoint === "confirm").length, 0);

  await act(async () => inputValue(container.querySelector("input[type=number]"), "5"));
  assert.equal(button("Zatwierdź i wygeneruj naliczenia"), undefined);
  await act(async () => inputValue(container.querySelector("input[type=number]"), "4"));
  await act(async () => container.querySelector("form").requestSubmit());
  await act(async () => button("Zatwierdź i wygeneruj naliczenia").click());
  assert.deepEqual(calls.at(-1), { endpoint: "confirm", organizationId: "42", input: { ...input, preview_token: "synthetic-token" } });
  assert.match(container.textContent, /Zapisany wynik naliczeń.*Uczeń testowy/);
  await act(async () => button("Odczytaj zapisany wynik").click());
  assert.equal(calls.at(-1).endpoint, "result");
  await selectOrganization(dom, "54");
  assert.ok(calls.slice(-2).every((item) => item.organizationId === "54"));
  assert.match(container.textContent, /Rola w organizacji: Administrator/);
  assert.match(container.textContent, /Utwórz model|Nowy model|Zarządzanie modelami/i);
  assert.match(container.textContent, /Brak aktywnych modeli/);
  assert.doesNotMatch(container.textContent, /Uczeń testowy|Model testowy/);
  await act(async () => root.unmount());
  window.sessionStorage.setItem("casi.billing.organization.v1", "99");
  calls.length = 0;
  const revokedView = createRoot(container);
  await act(async () => revokedView.render(screen()));
  assert.match(container.textContent, /Wybierz organizację, aby rozpocząć/);
  assert.deepEqual(calls.map((item) => item.endpoint), ["organizations"]);
  await act(async () => revokedView.unmount());

  const accessView = createRoot(container);
  const protectedView = (routeKey) => React.createElement(WorkspaceOrganizationBoundary, { view: "charges", routeKey },
    React.createElement("p", null, "Treść dostępna po sprawdzeniu"));
  window.sessionStorage.setItem("casi.billing.organization.v1", "54");
  loadOrganizations = () => response({ error: "Wewnętrzny szczegół API" }, 503);
  await act(async () => accessView.render(protectedView("/a")));
  assert.match(container.querySelector("[role=alert]").textContent, /Nie udało się sprawdzić dostępu/);
  assert.doesNotMatch(container.textContent, /Wewnętrzny szczegół API|Treść dostępna/);
  assert.equal(container.querySelector("select"), null);
  loadOrganizations = () => response(organizationOptions);
  await act(async () => button("Sprawdź ponownie").click());
  assert.equal(container.querySelector("select").value, "54");
  assert.match(container.textContent, /Treść dostępna/);

  let resolveOldRequest;
  loadOrganizations = () => new Promise((resolve) => { resolveOldRequest = resolve; });
  await act(async () => accessView.render(protectedView("/b")));
  assert.doesNotMatch(container.textContent, /Treść dostępna/);
  let resolveNewRequest;
  loadOrganizations = () => new Promise((resolve) => { resolveNewRequest = resolve; });
  await act(async () => accessView.render(protectedView("/a")));
  assert.doesNotMatch(container.textContent, /Treść dostępna/);
  await act(async () => resolveOldRequest(response(organizationOptions)));
  assert.doesNotMatch(container.textContent, /Treść dostępna/);
  await act(async () => resolveNewRequest(response([organizationOptions[0]])));
  assert.match(container.textContent, /Wybierz organizację, aby rozpocząć/);
  assert.doesNotMatch(container.textContent, /Treść dostępna/);

  loadOrganizations = () => response({ error: "Unauthorized" }, 401);
  await act(async () => accessView.render(protectedView("/login-check")));
  assert.equal(container.querySelector("[role=alert] a").getAttribute("href"), "/login");
  assert.equal(button("Sprawdź ponownie"), undefined);
  assert.doesNotMatch(container.textContent, /Treść dostępna/);
  loadOrganizations = () => response([]);
  await act(async () => accessView.render(protectedView("/empty")));
  assert.match(container.textContent, /Nie masz dostępu do żadnej aktywnej organizacji/);
  assert.equal(container.querySelector("select"), null);
  assert.doesNotMatch(container.textContent, /Treść dostępna/);
  await act(async () => accessView.unmount());
  await testIndependentTabs();
  console.log("Billing operator workflow and independent cross-module organization tabs DOM tests passed.");
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
