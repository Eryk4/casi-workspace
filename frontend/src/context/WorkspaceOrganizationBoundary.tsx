"use client";

import Link from "next/link";
import { Fragment, useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { ActiveOrganizationContext } from "@/context/ActiveOrganizationContext";
import { api, ApiError, type WorkspaceOrganization } from "@/lib/api";

const storageKey = "casi.billing.organization.v1";
const roleLabels = new Map([
  ["system_owner", "Właściciel systemu"],
  ["organization_admin", "Administrator"],
  ["coordinator", "Koordynator"],
  ["operator", "Operator"],
]);

const requirements = {
  charges: "billing.charges.generate",
  billing: "billing.read",
  documents: "knowledge.read",
  tasks: "work_items.read",
  invoices: null,
} as const;

export type WorkspaceView = keyof typeof requirements;

export function workspaceViewForPath(path: string): WorkspaceView | null {
  const inSection = (section: string) => path === section || path.startsWith(section + "/");
  if (path === "/rozliczenia/naliczenia") return "charges";
  if (inSection("/rozliczenia")) return "billing";
  if (inSection("/faktury")) return "invoices";
  if (inSection("/dokumenty")) return "documents";
  if (inSection("/work-items") || inSection("/asystent-szefa")) return "tasks";
  return null;
}

export function WorkspaceOrganizationBoundary({ children, view, routeKey }: {
  children: ReactNode;
  view: WorkspaceView;
  routeKey: string;
}) {
  return <WorkspaceOrganizationAccess key={routeKey} view={view}>{children}</WorkspaceOrganizationAccess>;
}

type AccessCheck =
  | { status: "loading" | "error" | "unauthenticated" }
  | { status: "ready"; options: WorkspaceOrganization[] };

function WorkspaceOrganizationAccess({ children, view }: { children: ReactNode; view: WorkspaceView }) {
  const [check, setCheck] = useState<AccessCheck>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api.workspaceOrganizations().then((options) => {
      if (!active) return;
      const saved = window.sessionStorage.getItem(storageKey);
      const selected = saved
        ? (options.some((org) => String(org.id) === saved) ? saved : null)
        : (options[0] ? String(options[0].id) : null);
      // Remember the initial default, too, so a later access check cannot silently switch it.
      if (!saved && selected) window.sessionStorage.setItem(storageKey, selected);
      setSelectedId(selected);
      setCheck({ status: "ready", options });
    }).catch((error: unknown) => {
      if (active) setCheck({ status: error instanceof ApiError && error.status === 401 ? "unauthenticated" : "error" });
    });
    return () => { active = false; };
  }, [attempt]);

  if (check.status === "unauthenticated") {
    return <p role="alert">Aby sprawdzić dostęp do organizacji, <Link href="/login">zaloguj się</Link>.</p>;
  }
  if (check.status === "error") {
    return <>
      <p role="alert">Nie udało się sprawdzić dostępu do organizacji.</p>
      <Button onClick={() => {
        setCheck({ status: "loading" });
        setAttempt((previous) => previous + 1);
      }}>Sprawdź ponownie</Button>
    </>;
  }
  if (check.status !== "ready") return <p role="status">Sprawdzanie dostępu do organizacji…</p>;
  if (!check.options.length) return <p role="alert">Nie masz dostępu do żadnej aktywnej organizacji.</p>;
  const organizations = check.options;

  function selectOrganization(id: string | null) {
    if (!id || !organizations.some((org) => String(org.id) === id)) return;
    window.sessionStorage.setItem(storageKey, id);
    setSelectedId(id);
  }

  const organization = organizations.find((item) => String(item.id) === selectedId);
  const required = requirements[view];
  const allowed = Boolean(organization && (!required || organization.capabilities.includes(required)));
  const readOnly = !organization?.legacy_writes;
  const options = organizations.map((org) => ({ id: String(org.id), name: org.name, isActive: true }));

  return (
    <>
      <div className="module-field">
        <label htmlFor="workspace-active-organization">Organizacja w tej karcie</label>
        <select id="workspace-active-organization" value={organization ? String(organization.id) : ""}
          onChange={(event) => selectOrganization(event.target.value)}>
          {!organization ? <option value="" disabled>Wybierz organizację</option> : null}
          {options.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </div>
      {organization ? <p>Rola w organizacji: {roleLabels.get(organization.role) ?? organization.role}</p> : null}
      {!organization ? <p>Wybierz organizację, aby rozpocząć.</p>
        : !allowed ? <p role="alert">
          Brak uprawnień do tego widoku w wybranej organizacji.
          {view === "billing" && organization?.capabilities.includes("billing.charges.generate")
            ? <> <Link href="/rozliczenia/naliczenia">Przejdź do generowania naliczeń</Link>.</> : null}
        </p> : (
          <ActiveOrganizationContext.Provider value={{
            status: "ready", organizations: options, selectedOrganizationId: selectedId,
            selectedOrganization: options.find((org) => org.id === selectedId) ?? null,
            error: null, selectOrganization,
            capabilities: organization?.capabilities ?? [],
            billingReadOnly: readOnly,
            workspaceReadOnly: readOnly,
          }}>
            {view !== "charges" && readOnly ? <p role="status">Tryb odczytu. Zapis nie jest dostępny w tym widoku dodatkowej organizacji.</p> : null}
            <Fragment key={`${selectedId}:${organization?.role}:${readOnly}`}>{children}</Fragment>
          </ActiveOrganizationContext.Provider>
        )}
    </>
  );
}
