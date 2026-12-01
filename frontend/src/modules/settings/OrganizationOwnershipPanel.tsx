"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { api, type OrganizationOwnershipStatus } from "@/lib/api";
import type { SettingsOrganization, SettingsUser } from "./settingsModel";

export function OrganizationOwnershipPanel({ user, organizations, onOrganizationCreated }: {
  user: SettingsUser;
  organizations: SettingsOrganization[];
  onOrganizationCreated: () => Promise<void>;
}) {
  const [organization, setOrganization] = useState("");
  const orgId = user.isGlobalAdmin ? organization : user.organizationId;
  return <>
    {user.isGlobalAdmin && <ProvisionOrganization onCreated={async (id) => {
      setOrganization(id);
      await onOrganizationCreated();
    }} />}
    <Card title="Własność organizacji" description="Właściciel może zaproponować przekazanie. Własność zmienia się dopiero po akceptacji odbiorcy.">
      {user.isGlobalAdmin && <label className="module-field">Organizacja
        <select value={organization} onChange={(event) => setOrganization(event.target.value)}>
          <option value="">Wybierz organizację</option>
          {organizations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {orgId ? <OwnershipActions key={orgId} organizationId={orgId} userId={user.id} />
        : <p>Wybierz organizację, aby sprawdzić własność.</p>}
    </Card>
  </>;
}

function OwnershipActions({ organizationId, userId }: { organizationId: string; userId: string }) {
  const [snapshot, setSnapshot] = useState<OrganizationOwnershipStatus | null>(null);
  const [recipient, setRecipient] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const pendingWrite = useRef(false);
  useEffect(() => {
    let ignore = false;
    api.organizationOwnership(organizationId).then(
      (data) => { if (!ignore) setSnapshot(data); },
      (failure: unknown) => { if (!ignore) setError(message(failure)); },
    );
    return () => { ignore = true; };
  }, [organizationId, revision]);

  async function change(action: "assign" | "offer" | "accept" | "cancel") {
    if (!snapshot || pendingWrite.current) return;
    const body = action === "accept" || action === "cancel"
      ? { transfer_id: snapshot.pending?.transfer_id ?? "" }
      : { recipient_user_id: Number(recipient) };
    pendingWrite.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api.changeOrganizationOwnership(organizationId, action, body);
      setSnapshot(next);
      setRecipient("");
      setNotice({
        assign: "Przypisano właściciela.",
        offer: "Przekazanie oczekuje na akceptację odbiorcy.",
        accept: "Własność przekazana. Masz uprawnienia administratora. Odśwież aplikację, aby zaktualizować nawigację.",
        cancel: "Anulowano propozycję.",
      }[action]);
    } catch (failure) {
      setError(message(failure));
    } finally {
      pendingWrite.current = false;
      setBusy(false);
    }
  }

  async function activate() {
    if (pendingWrite.current) return;
    pendingWrite.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.activateOwnedOrganization(organizationId);
      setSnapshot(await api.organizationOwnership(organizationId));
      setNotice("Organizacja jest aktywna. Odśwież aplikację, aby zaktualizować listę organizacji.");
    } catch (failure) {
      setError(message(failure));
    } finally {
      pendingWrite.current = false;
      setBusy(false);
    }
  }

  return <div className="module-form">
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!snapshot && !error && <p role="status">Ładowanie własności…</p>}
    {snapshot?.assignment_required && <p>Brak przypisanego właściciela. Organizacja wymaga jawnej decyzji administratora systemu.</p>}
    {snapshot?.owner_user_id && (
      <p>{String(snapshot.owner_user_id) === userId ? "Jesteś właścicielem tej organizacji."
        : `Właściciel organizacji: konto #${snapshot.owner_user_id}.`}</p>
    )}
    {snapshot?.can_activate && <Button disabled={busy} onClick={() => void activate()}>Aktywuj organizację</Button>}
    {snapshot?.pending?.can_accept && (
      <div>
        <p>Otrzymano propozycję przejęcia własności organizacji.</p>
        <Button disabled={busy} variant="primary" onClick={() => void change("accept")}>Zaakceptuj własność</Button>
      </div>
    )}
    {snapshot?.pending?.can_cancel && (
      <div>
        <p>Propozycja dla konta #{snapshot.pending.recipient_user_id} oczekuje na akceptację.</p>
        <Button disabled={busy} onClick={() => void change("cancel")}>Anuluj propozycję</Button>
      </div>
    )}
    {snapshot && (snapshot.can_assign || snapshot.can_offer) && (
      snapshot.candidates.length === 0 ? <p>Brak kwalifikujących się aktywnych członków. Najpierw dodaj aktywne konto w tej organizacji.</p>
        : <form className="module-form" onSubmit={(event) => {
          event.preventDefault();
          void change(snapshot.can_assign ? "assign" : "offer");
        }}>
          <label className="module-field">Aktywny członek organizacji
            <select value={recipient} required disabled={busy} onChange={(event) => setRecipient(event.target.value)}>
              <option value="">Wybierz członka</option>
              {snapshot.candidates.map((entry) => <option key={entry.user_id} value={entry.user_id}>
                {entry.display_name} · #{entry.user_id}
              </option>)}
            </select>
          </label>
          <Button disabled={busy || !recipient} type="submit" variant="primary">
            {snapshot.can_assign ? "Przypisz brakującego właściciela"
              : snapshot.pending ? "Zastąp oczekującą propozycję" : "Zaproponuj przekazanie"}
          </Button>
        </form>
    )}
    {!busy && <Button onClick={() => { setError(""); setSnapshot(null); setRevision((value) => value + 1); }}>Sprawdź stan własności</Button>}
  </div>;
}

function ProvisionOrganization({ onCreated }: { onCreated: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingWrite = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingWrite.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    pendingWrite.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api.provisionOrganization({
        name: String(data.get("name") ?? ""),
        initial_admin: {
          login: String(data.get("login") ?? ""),
          display_name: String(data.get("display_name") ?? ""),
          password: String(data.get("password") ?? ""),
        },
      });
      form.reset();
      await onCreated(String(result.organization_id));
    } catch (failure) {
      setError(message(failure));
    } finally {
      pendingWrite.current = false;
      setBusy(false);
    }
  }
  return <Card title="Nowa organizacja" description="Pierwszy administrator od razu otrzymuje własność organizacji.">
    <form className="module-form" onSubmit={(event) => void submit(event)}>
      <fieldset className="module-form module-form-fields" disabled={busy}>
        <label className="module-field">Nazwa organizacji<input name="name" required /></label>
        <label className="module-field">Login pierwszego administratora<input name="login" required autoComplete="off" /></label>
        <label className="module-field">Nazwa wyświetlana administratora<input name="display_name" /></label>
        <label className="module-field">Hasło początkowe<input type="password" name="password" required autoComplete="new-password" /></label>
        <Button type="submit" variant="primary">Utwórz z właścicielem</Button>
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
  </Card>;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Nie udało się wykonać operacji.";
}
