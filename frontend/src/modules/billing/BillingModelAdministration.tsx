"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { api, type BillingEditableModel } from "@/lib/api";

export function BillingModelAdministration({ organizationId, onSaved }: {
  organizationId: string; onSaved: () => void;
}) {
  const [models, setModels] = useState<BillingEditableModel[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const model = models?.find((item) => String(item.billing_model_id) === selected);

  useEffect(() => {
    let ignore = false;
    api.billingModelsForAdministration({ organization_id: organizationId }).then(
      (data) => { if (!ignore) setModels(data); },
      (failure) => { if (!ignore) setError(failure instanceof Error ? failure.message : "Nie udało się pobrać modeli."); },
    );
    return () => { ignore = true; };
  }, [organizationId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const amount = (name: string) => text(name) || null;
    inFlight.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await api.saveBillingModel(model?.billing_model_id ?? null, {
        name: text("name"), school_year: text("school_year"), settlement_mode: text("settlement_mode"),
        lesson_day: amount("lesson_day"), notes: amount("notes"), contract_required: form.has("contract_required"),
        monthly_rate_amount: amount("monthly_rate_amount"), semester_rate_amount: amount("semester_rate_amount"),
        sibling_discount_amount: amount("sibling_discount_amount"),
        large_family_discount_amount: amount("large_family_discount_amount"),
        intro_free_lessons_count: text("intro_free_lessons_count"), is_active: form.has("is_active"),
      }, { organization_id: organizationId });
      setModels((items) => [...(items ?? []).filter((item) => item.billing_model_id !== saved.billing_model_id), saved]);
      setSelected(String(saved.billing_model_id));
      setNotice("Zapisano model rozliczeń.");
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Nie udało się zapisać modelu.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <Card title="Modele rozliczeń — administracja">
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {models === null && !error && <p role="status">Ładowanie modeli…</p>}
    {models !== null && <>
      <label className="module-field">Model do edycji
        <select value={selected} disabled={saving} onChange={(event) => {
          setSelected(event.target.value); setError(""); setNotice("");
        }}>
          <option value="">Nowy model</option>
          {models.map((item) => <option key={item.billing_model_id} value={item.billing_model_id}>{item.name}</option>)}
        </select>
      </label>
      <form key={selected} className="module-form" onSubmit={(event) => void save(event)}>
        <fieldset disabled={saving} className="module-form billing-generation-fields">
          <label className="module-field">Nazwa modelu<input name="name" required defaultValue={model?.name} /></label>
          <label className="module-field">Rok szkolny<input name="school_year" required defaultValue={model?.school_year} /></label>
          <label className="module-field">Dzień zajęć<input name="lesson_day" defaultValue={model?.lesson_day ?? ""} /></label>
          <label className="module-field">Tryb rozliczenia
            <select name="settlement_mode" defaultValue={model?.settlement_mode ?? "monthly"}>
              <option value="monthly">Miesięczny</option>
              <option value="semester">Semestralny</option>
              <option value="custom">Własny</option>
            </select>
          </label>
          <label className="module-field">Stawka miesięczna<input name="monthly_rate_amount" type="number" min={0} step="0.01" defaultValue={model?.monthly_rate_amount ?? ""} /></label>
          <label className="module-field">Stawka semestralna<input name="semester_rate_amount" type="number" min={0} step="0.01" defaultValue={model?.semester_rate_amount ?? ""} /></label>
          <label className="module-field">Rabat na rodzeństwo<input name="sibling_discount_amount" type="number" min={0} step="0.01" required defaultValue={model?.sibling_discount_amount ?? 100} /></label>
          <label className="module-field">Rabat dużej rodziny<input name="large_family_discount_amount" type="number" min={0} step="0.01" required defaultValue={model?.large_family_discount_amount ?? 50} /></label>
          <label className="module-field">Darmowe zajęcia na start<input name="intro_free_lessons_count" type="number" min={0} required defaultValue={model?.intro_free_lessons_count ?? 1} /></label>
          <label className="module-field">Notatki<textarea name="notes" defaultValue={model?.notes ?? ""} /></label>
          <label><input name="contract_required" type="checkbox" defaultChecked={Boolean(model?.contract_required)} /> Umowa wymagana</label>
          <label><input name="is_active" type="checkbox" defaultChecked={model ? Boolean(model.is_active) : true} /> Aktywny</label>
          <Button type="submit" variant="primary">{model ? "Zapisz zmiany modelu" : "Utwórz model"}</Button>
        </fieldset>
      </form>
    </>}
  </Card>;
}
