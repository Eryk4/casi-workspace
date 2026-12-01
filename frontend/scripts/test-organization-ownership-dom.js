const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");
const { JSDOM } = require("jsdom");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => module._compile(ts.transpileModule(
    fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText, filename);
}
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith("@/") ? path.join(__dirname, "../src", request.slice(2)) : request, ...args);
};

const dom = new JSDOM('<div id="root"></div>', { url: "http://127.0.0.1:3000/ustawienia" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.navigator = dom.window.navigator;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const { OrganizationOwnershipPanel } = require("../src/modules/settings/OrganizationOwnershipPanel.tsx");
const calls = [];
let actor = "1";
let current = 1;
let transfer = null;
const members = [
  { user_id: 1, display_name: "Pierwszy administrator", role: "organization_admin" },
  { user_id: 2, display_name: "Odbiorca testowy", role: "operator" },
];
globalThis.fetch = async (pathname, options) => {
  assert.match(pathname, /^\/api\/organizations\/42\/ownership(?:\/(offer|accept))?$/);
  const body = options.body ? JSON.parse(options.body) : null;
  calls.push({ pathname, method: options.method, body });
  if (pathname.endsWith("/offer")) transfer = { transfer_id: "offer-1", recipient_user_id: body.recipient_user_id };
  if (pathname.endsWith("/accept")) {
    assert.equal(body.transfer_id, transfer.transfer_id);
    current = transfer.recipient_user_id;
    transfer = null;
  }
  const isOwner = Number(actor) === current;
  return new Response(JSON.stringify({
    owner_user_id: current, organization_active: true, assignment_required: false, can_assign: false,
    can_offer: isOwner, candidates: isOwner ? members.filter((member) => member.user_id !== current) : [],
    pending: transfer && (isOwner || Number(actor) === transfer.recipient_user_id)
      ? { ...transfer, can_accept: !isOwner, can_cancel: isOwner } : null,
  }), { headers: { "Content-Type": "application/json" } });
};

const container = document.getElementById("root");
const root = createRoot(container);
const button = (caption) => [...container.querySelectorAll("button")].find((element) => element.textContent === caption);
function render(id) {
  actor = id;
  const user = { id, organizationId: "42", isGlobalAdmin: false };
  root.render(React.createElement(OrganizationOwnershipPanel, { key: id, user, organizations: [], onOrganizationCreated: async () => {} }));
}

async function run() {
  await act(async () => render("1"));
  assert.match(container.textContent, /Jesteś właścicielem/);
  assert.equal(button("Zaakceptuj własność"), undefined);
  await act(async () => {
    const select = container.querySelector("select");
    select.value = "2";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await act(async () => container.querySelector("form").requestSubmit());
  assert.deepEqual(calls.at(-1).body, { recipient_user_id: 2 });
  assert.match(container.textContent, /oczekuje na akceptację/);
  assert.equal(current, 1);
  await act(async () => render("3"));
  assert.equal(button("Zaakceptuj własność"), undefined);
  assert.equal(button("Zaproponuj przekazanie"), undefined);
  await act(async () => render("2"));
  await act(async () => button("Zaakceptuj własność").click());
  assert.deepEqual(calls.at(-1).body, { transfer_id: "offer-1" });
  assert.match(container.textContent, /Własność przekazana/);
  assert.equal(current, 2);
  await act(async () => root.unmount());
  console.log("Organization ownership DOM tests passed.");
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
