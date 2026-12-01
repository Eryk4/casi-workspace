"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Table } from "@/components/ui/Table";
import { useActiveOrganization } from "@/context/ActiveOrganizationContext";
import { ApiError, api, type ChargeGenerationInput, type ChargeGenerationModel, type ChargeGenerationPreview, type ChargeGenerationResult } from "@/lib/api";
import { BillingModelAdministration } from "./BillingModelAdministration";

const currency = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Nie udało się wykonać operacji.";
export function BillingChargeGenerationPage() {
  const { capabilities, selectedOrganizationId, selectedOrganization } = useActiveOrganization();
  if (!selectedOrganizationId || !selectedOrganization) return null;
  return (
    <div className="module-page billing-page">
      <PageHeader eyebrow="Rozliczenia" title="Generowanie naliczeń"
        description="Wybierz model i okres, sprawdź podgląd i zatwierdź zapis naliczeń." />
      <ChargeGenerationWorkspace organizationId={selectedOrganizationId} organizationName={selectedOrganization.name}
        canManageModels={capabilities.includes("billing.models.manage")} />
    </div>
  );
}

function ChargeGenerationWorkspace({ organizationId, organizationName, canManageModels }: {
  organizationId: string; organizationName: string; canManageModels: boolean;
}) {
  const [revision, setRevision] = useState(0);
  return <>
    <ChargeGenerationForm key={revision} organizationId={organizationId} organizationName={organizationName} />
    {canManageModels && <BillingModelAdministration organizationId={organizationId}
      onSaved={() => setRevision((previous) => previous + 1)} />}
  </>;
}

function ChargeGenerationForm({ organizationId, organizationName }: { organizationId: string; organizationName: string }) {
  const [models, setModels] = useState<ChargeGenerationModel[] | null>(null);
  const [modelsError, setModelsError] = useState("");
  const [modelId, setModelId] = useState("");
  const [periods, setPeriods] = useState<string[]>([]);
  const [period, setPeriod] = useState("");
  const [due, setDue] = useState("");
  const [lessons, setLessons] = useState("1");
  const [preview, setPreview] = useState<{ input: ChargeGenerationInput; view: ChargeGenerationPreview } | null>(null);
  const [result, setResult] = useState<ChargeGenerationResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let ignore = false;
    api.chargeGenerationModels({ organization_id: organizationId }).then(
      (data) => { if (!ignore) setModels(data); },
      (failure) => { if (!ignore) setModelsError(errorMessage(failure)); },
    );
    return () => { ignore = true; };
  }, [organizationId]);

  useEffect(() => {
    if (!modelId) return;
    let ignore = false;
    api.chargeGenerationPeriods({ organization_id: organizationId, billing_model_id: modelId }).then(
      (data) => { if (!ignore) setPeriods(data); },
      () => { /* Suggestions are optional; a period can still be entered directly. */ },
    );
    return () => { ignore = true; };
  }, [organizationId, modelId]);

  function clearReview() {
    setPreview(null);
    setResult(null);
    setError("");
  }

  async function execute(operation: "preview" | "confirm" | "result") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    if (operation !== "confirm") setPreview(null);
    const query = { organization_id: organizationId };
    const input = { billing_model_id: Number(modelId), period_label: period.trim(), due_date: due, lesson_count: Number(lessons) };
    try {
      if (operation === "preview") {
        const view = await api.previewChargeGeneration(input, query);
        setPreview({ input, view });
      } else if (operation === "confirm" && preview) {
        setResult(await api.confirmChargeGeneration({ ...preview.input, preview_token: preview.view.preview_token }, query));
        setPreview(null);
      } else if (operation === "result") {
        setResult(await api.chargeGenerationResult({ ...query, billing_model_id: modelId, period_label: period.trim() }));
      }
    } catch (failure) {
      if (operation === "confirm") setPreview(null);
      setError(operation === "result" && failure instanceof ApiError && failure.status === 404
        ? "Nie znaleziono zapisanych naliczeń dla tego modelu i okresu."
        : errorMessage(failure));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void execute("preview");
  }

  return <>
    <Card title="Model i okres" description={`Organizacja: ${organizationName}`}>
      {modelsError ? <p role="alert">{modelsError}</p> : !models ? <p role="status">Ładowanie modeli…</p>
        : models.length === 0 ? <p>Brak aktywnych modeli rozliczeń.</p> : (
          <form className="module-form" onSubmit={submit}>
            <fieldset disabled={busy} className="module-form billing-generation-fields">
              <label className="module-field">Model rozliczeń
                <select required value={modelId} onChange={(event) => {
                  clearReview(); setPeriods([]); setPeriod(""); setModelId(event.target.value);
                }}>
                  <option value="">Wybierz model</option>
                  {models.map((model) => <option key={model.billing_model_id} value={model.billing_model_id}>
                    {model.name} ({model.school_year})
                  </option>)}
                </select>
              </label>
              <label className="module-field">Okres rozliczeniowy
                <input required maxLength={100} list="billing-generation-periods" value={period}
                  placeholder="Np. Grudzień 2026 lub semestr zimowy"
                  onChange={(event) => { clearReview(); setPeriod(event.target.value); }} />
                <datalist id="billing-generation-periods">{periods.map((item) => <option key={item} value={item} />)}</datalist>
              </label>
              <label className="module-field">Termin płatności
                <input required type="date" value={due} onChange={(event) => { clearReview(); setDue(event.target.value); }} />
              </label>
              <label className="module-field">Liczba zajęć
                <input required type="number" min={1} max={366} value={lessons}
                  onChange={(event) => { clearReview(); setLessons(event.target.value); }} />
              </label>
              <div>
                <Button type="submit" variant="primary" disabled={!modelId || !period.trim()}>Przygotuj podgląd</Button>{" "}
                <Button disabled={!modelId || !period.trim()} onClick={() => void execute("result")}>Odczytaj zapisany wynik</Button>
              </div>
            </fieldset>
          </form>
        )}
      {busy && <p role="status">Przetwarzanie…</p>}
      {error && <p role="alert">{error}</p>}
    </Card>
    {preview && (
      <Card title="Podgląd naliczeń" description="Nic nie zostało jeszcze zapisane. Sprawdź kwoty przed zatwierdzeniem.">
        <ChargeSummary data={preview.view} />
        <Button variant="primary" disabled={busy} onClick={() => void execute("confirm")}>Zatwierdź i wygeneruj naliczenia</Button>
      </Card>
    )}
    {result && <Card title="Zapisany wynik naliczeń"><ChargeSummary data={result} /></Card>}
  </>;
}

function ChargeSummary({ data }: { data: ChargeGenerationResult }) {
  return <>
    <p role="status">{data.period_label} · termin: {data.due_date} · zajęcia: {data.lesson_count} ·
      naliczenia: {data.charge_count} · razem: {currency.format(data.total_amount)}</p>
    <Table data={data.charges} getRowKey={(_, index) => String(index)} columns={[
      { key: "student", header: "Uczeń", render: (row) => row.student_full_name },
      { key: "base", header: "Kwota bazowa", align: "right", render: (row) => currency.format(row.base_amount) },
      { key: "total", header: "Do zapłaty", align: "right", render: (row) => currency.format(row.total_amount) },
    ]} />
  </>;
}
