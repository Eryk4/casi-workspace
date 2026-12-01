"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, CreditCard, FileText, ListChecks, MessageSquareText, RefreshCw, UsersRound, WalletCards } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/LoadingState";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Table, type TableColumn } from "@/components/ui/Table";
import { useActiveOrganization } from "@/context/ActiveOrganizationContext";
import { withActiveOrganizationQuery } from "@/context/organizationContextModel";
import { api } from "@/lib/api";
import { readContractors } from "../crm/crmModel";
import { readWorkItems } from "../work-items/workItemsModel";
import { BillingNextStepActionControls } from "./BillingNextStepActionControls";
import {
  BILLING_CANONICAL_ROUTE,
  BILLING_CONTACT_ACTION_OPTIONS,
  BILLING_CONTACT_CENTER_ROUTE,
  BILLING_CONTACT_CHANNEL_OPTIONS,
  BILLING_CONTACT_DRAFT_TEMPLATES,
  BILLING_CONTACT_EVENT_HELP_TEXT,
  BILLING_CONTACT_MESSAGE_MAX_LENGTH,
  BILLING_CONTACT_NOTE_MAX_LENGTH,
  BILLING_CONTACT_NO_SEND_HELP_TEXT,
  BILLING_NEXT_STEP_HELP_TEXT,
  BILLING_NEXT_STEP_NOTE_MAX_LENGTH,
  BILLING_NEXT_STEP_TITLE_MAX_LENGTH,
  BILLING_NEXT_STEP_TYPE_OPTIONS,
  BILLING_PAYER_NOTE_HELP_TEXT,
  BILLING_PAYER_NOTE_MAX_LENGTH,
  BILLING_PAYER_DETAIL_ORGANIZATION_REQUIRED_DESCRIPTION,
  BILLING_PAYER_DETAIL_ORGANIZATION_REQUIRED_TITLE,
  BILLING_READ_ONLY,
  buildBillingContactEventRequest,
  buildBillingNextStepRequest,
  buildBillingNextStepSnoozeRequest,
  buildBillingNextStepRows,
  buildBillingPayerNoteRequest,
  buildBillingPayerDetailView,
  canUseBillingOrganizationScope,
  createBillingContactEventSubmitter,
  createBillingNextStepSubmitter,
  createBillingPayerNoteSubmitter,
  getBillingErrorState,
  readBillingBalances,
  readBillingCharges,
  readBillingContactEvents,
  readBillingInvoices,
  readBillingNextStepEvents,
  readBillingPayerNotes,
  readBillingPayers,
  readBillingStudents,
  suggestBillingNextStepSnoozeDate,
  type BillingContactAction,
  type BillingContactChannel,
  type BillingContactEventErrorState,
  type BillingContactEventRow,
  type BillingBalanceExplanationRow,
  type BillingCenterSnapshot,
  type BillingErrorState,
  type BillingNextStepErrorState,
  type BillingNextStepRow,
  type BillingNextStepType,
  type BillingPayerChargeRow,
  type BillingPayerDetailView,
  type BillingPayerNoteErrorState,
  type BillingPayerNoteRow,
  type BillingPayerPaymentRow,
  type BillingPayerPersonRow,
  type BillingPayerRelatedInvoiceRow,
  type BillingPayerServiceRow,
  type BillingRelatedWorkItemRow,
  type BillingStatus,
} from "./billingModel";

const personColumns: Array<TableColumn<BillingPayerPersonRow>> = [
  {
    key: "person",
    header: "Osoba",
    render: (row) => (
      <span className="module-row-title">
        <UsersRound aria-hidden="true" size={16} />
        {row.personLabel}
      </span>
    ),
  },
  { key: "service", header: "Usługa", render: (row) => row.serviceLabel },
  { key: "group", header: "Grupa / termin", render: (row) => row.groupLabel },
  { key: "status", header: "Status", render: (row) => row.statusLabel },
  { key: "context", header: "Kontekst", render: (row) => row.contextLabel },
];

const serviceColumns: Array<TableColumn<BillingPayerServiceRow>> = [
  { key: "service", header: "Usługa", render: (row) => row.serviceLabel },
  { key: "type", header: "Typ", render: (row) => row.serviceTypeLabel },
  { key: "people", header: "Kogo dotyczy", render: (row) => row.peopleLabel },
  { key: "periods", header: "Okresy", render: (row) => row.periodsLabel },
  { key: "status", header: "Status", render: (row) => row.statusLabel },
  { key: "amount", header: "Naliczenia", align: "right", render: (row) => row.amountLabel },
  {
    key: "source",
    header: "Źródło danych",
    render: (row) => (
      <span className="billing-family-cell">
        <span>{row.chargeCountLabel}</span>
        <span>{row.sourceLabel}</span>
      </span>
    ),
  },
  { key: "context", header: "Kontekst", render: (row) => row.contextLabel },
];

const balanceColumns: Array<TableColumn<BillingBalanceExplanationRow>> = [
  { key: "charged", header: "Naliczono", align: "right", render: (row) => row.chargedLabel },
  { key: "paid", header: "Wpłacono", align: "right", render: (row) => row.paidLabel },
  { key: "result", header: "Wynik", render: (row) => <StatusBadge status={row.statusTone}>{row.balanceMeaningLabel}</StatusBadge> },
  { key: "lastPayment", header: "Ostatnia wpłata", render: (row) => row.lastPaymentLabel },
  {
    key: "explanation",
    header: "Wyjaśnienie",
    render: (row) => (
      <span className="billing-family-cell">
        <span>{row.topItemsLabel}</span>
        <span>{row.explanationLabel}</span>
      </span>
    ),
  },
];

const chargeColumns: Array<TableColumn<BillingPayerChargeRow>> = [
  { key: "period", header: "Okres", render: (row) => row.periodLabel },
  { key: "person", header: "Osoba", render: (row) => row.personLabel },
  { key: "service", header: "Usługa", render: (row) => row.serviceLabel },
  { key: "amount", header: "Kwota", align: "right", render: (row) => row.amountLabel },
  { key: "status", header: "Status", render: (row) => row.statusLabel },
];

const paymentColumns: Array<TableColumn<BillingPayerPaymentRow>> = [
  { key: "date", header: "Data", render: (row) => row.dateLabel },
  { key: "amount", header: "Kwota", align: "right", render: (row) => row.amountLabel },
  { key: "title", header: "Opis", render: (row) => row.titleLabel },
  { key: "context", header: "Kontekst", render: (row) => row.contextLabel },
];

const invoiceColumns: Array<TableColumn<BillingPayerRelatedInvoiceRow>> = [
  {
    key: "invoice",
    header: "Faktura",
    render: (row) => (
      <Link className="module-link" href={row.href}>
        {row.invoiceLabel}
      </Link>
    ),
  },
  { key: "contractor", header: "Kontrahent", render: (row) => row.contractorLabel },
  { key: "amount", header: "Kwota", align: "right", render: (row) => row.amountLabel },
  { key: "status", header: "Status", render: (row) => row.statusLabel },
];

const workItemColumns: Array<TableColumn<BillingRelatedWorkItemRow>> = [
  {
    key: "title",
    header: "Sprawa",
    render: (row) => (
      <Link className="module-link" href={row.href}>
        {row.titleLabel}
      </Link>
    ),
  },
  { key: "status", header: "Status", render: (row) => row.statusLabel },
  { key: "priority", header: "Priorytet", render: (row) => row.priorityLabel },
  { key: "reason", header: "Kontekst", render: (row) => row.reasonLabel },
];

function PayerNextStepList({
  completingId,
  onComplete,
  onSnoozeStart,
  onSnoozeCancel,
  onSnoozeDateChange,
  onSnoozeSubmit,
  rows,
  snoozeDate,
  snoozeError,
  snoozeSubmitting,
  snoozingId,
}: {
  completingId?: string | null;
  onComplete?: (row: BillingNextStepRow) => void;
  onSnoozeStart?: (row: BillingNextStepRow) => void;
  onSnoozeCancel?: () => void;
  onSnoozeDateChange?: (value: string) => void;
  onSnoozeSubmit?: (event: FormEvent<HTMLFormElement>, row: BillingNextStepRow) => void;
  rows: BillingNextStepRow[];
  snoozeDate?: string;
  snoozeError?: string | null;
  snoozeSubmitting?: boolean;
  snoozingId?: string | null;
}) {
  return rows.length ? (
    <div className="module-readiness">
      {rows.map((row) => (
        <div className="module-readiness__item" key={row.id}>
          <ListChecks aria-hidden="true" size={17} />
          <div>
            <strong>{row.title}</strong>
            <span>{row.stepTypeLabel} · {row.eventActionLabel} · {row.dateLabel}</span>
            {row.noteText ? <p>{row.noteText}</p> : null}
            {onComplete && onSnoozeStart && onSnoozeCancel && onSnoozeDateChange && onSnoozeSubmit ? (
              <BillingNextStepActionControls
                busy={Boolean(completingId) || Boolean(snoozeSubmitting)}
                completing={completingId === row.id}
                onCancelSnooze={onSnoozeCancel}
                onComplete={() => onComplete(row)}
                onSnoozeDateChange={onSnoozeDateChange}
                onSnoozeSubmit={(event) => onSnoozeSubmit(event, row)}
                onStartSnooze={() => onSnoozeStart(row)}
                row={row}
                snoozeDate={snoozeDate ?? ""}
                snoozeError={snoozingId === row.id ? snoozeError : null}
                snoozing={snoozingId === row.id}
              />
            ) : null}
          </div>
        </div>
      ))}
    </div>
  ) : (
    <EmptyState title="Brak następnych kroków" description="Nie ma jeszcze aktywnego ręcznego planu pracy dla tego płatnika." />
  );
}

export function BillingPayerDetailPage({ payerId }: { payerId: number }) {
  const { selectedOrganizationId, selectedOrganization, status: organizationStatus, billingReadOnly } = useActiveOrganization();
  const [snapshot, setSnapshot] = useState<BillingCenterSnapshot | null>(null);
  const [status, setStatus] = useState<BillingStatus>("idle");
  const [errorState, setErrorState] = useState<BillingErrorState | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [noteErrorState, setNoteErrorState] = useState<BillingPayerNoteErrorState | null>(null);
  const [noteSuccessMessage, setNoteSuccessMessage] = useState<string | null>(null);
  const [contactChannel, setContactChannel] = useState<BillingContactChannel>("sms");
  const [contactAction, setContactAction] = useState<BillingContactAction>("draft_prepared");
  const [contactMessageText, setContactMessageText] = useState("");
  const [contactNoteText, setContactNoteText] = useState("");
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactErrorState, setContactErrorState] = useState<BillingContactEventErrorState | null>(null);
  const [contactSuccessMessage, setContactSuccessMessage] = useState<string | null>(null);
  const [nextStepType, setNextStepType] = useState<BillingNextStepType>("call");
  const [nextStepTitle, setNextStepTitle] = useState("");
  const [nextStepPlannedFor, setNextStepPlannedFor] = useState("");
  const [nextStepNote, setNextStepNote] = useState("");
  const [nextStepSubmitting, setNextStepSubmitting] = useState(false);
  const [nextStepErrorState, setNextStepErrorState] = useState<BillingNextStepErrorState | null>(null);
  const [nextStepSuccessMessage, setNextStepSuccessMessage] = useState<string | null>(null);
  const [completingNextStepId, setCompletingNextStepId] = useState<string | null>(null);
  const [completeNextStepErrorState, setCompleteNextStepErrorState] = useState<BillingNextStepErrorState | null>(null);
  const [completeNextStepSuccessMessage, setCompleteNextStepSuccessMessage] = useState<string | null>(null);
  const [snoozingNextStepId, setSnoozingNextStepId] = useState<string | null>(null);
  const [snoozeNextStepDate, setSnoozeNextStepDate] = useState("");
  const [snoozeNextStepSubmitting, setSnoozeNextStepSubmitting] = useState(false);
  const [snoozeNextStepError, setSnoozeNextStepError] = useState<string | null>(null);
  const [snoozeNextStepSuccessMessage, setSnoozeNextStepSuccessMessage] = useState<string | null>(null);

  const loadPayer = useCallback(async () => {
    if (organizationStatus === "loading") {
      setStatus("loading");
      setErrorState(null);
      return;
    }

    if (!canUseBillingOrganizationScope(selectedOrganizationId)) {
      setSnapshot(null);
      setErrorState(null);
      setStatus("ready");
      return;
    }

    setStatus("loading");
    setErrorState(null);
    setSnoozingNextStepId(null);
    setSnoozeNextStepDate("");
    setSnoozeNextStepError(null);

    try {
      const query = withActiveOrganizationQuery(selectedOrganizationId);
      const [
        balancesPayload,
        payersPayload,
        studentsPayload,
        chargesPayload,
        payerNotesPayload,
        contactEventsPayload,
        nextStepEventsPayload,
        invoicesPayload,
        contractorsPayload,
        workItemsPayload,
      ] = await Promise.all([
        api.ledgerBalances(query),
        api.billingPayers(query),
        api.billingStudents(query),
        api.billingCharges(withActiveOrganizationQuery(selectedOrganizationId, { limit: 200 })),
        api.billingPayerNotes(payerId, withActiveOrganizationQuery(selectedOrganizationId, { limit: 100 })),
        api.billingContactEvents(withActiveOrganizationQuery(selectedOrganizationId, { payer_id: payerId, limit: 50 })),
        api.billingNextStepEvents(withActiveOrganizationQuery(selectedOrganizationId, { target_type: "payer", target_id: payerId, limit: 100 })),
        billingReadOnly ? [] : api.invoices(query),
        billingReadOnly ? [] : api.contractors(query),
        billingReadOnly ? [] : api.workItems(withActiveOrganizationQuery(selectedOrganizationId, { limit: 100, only_open: 1 })),
      ]);

      setSnapshot({
        balances: readBillingBalances(balancesPayload),
        payers: readBillingPayers(payersPayload),
        students: readBillingStudents(studentsPayload),
        charges: readBillingCharges(chargesPayload),
        payerNotes: readBillingPayerNotes(payerNotesPayload),
        contactEvents: readBillingContactEvents(contactEventsPayload).events,
        nextStepEvents: readBillingNextStepEvents(nextStepEventsPayload).events,
        invoices: readBillingInvoices(invoicesPayload),
        contractors: readContractors(contractorsPayload),
        workItems: readWorkItems(workItemsPayload),
      });
      setStatus("ready");
    } catch (error) {
      const nextErrorState = getBillingErrorState(error);
      setSnapshot(null);
      setErrorState(nextErrorState);
      setStatus(nextErrorState.status);
    }
  }, [billingReadOnly, organizationStatus, payerId, selectedOrganizationId]);

  useEffect(() => {
    void loadPayer();
  }, [loadPayer]);

  const detail = useMemo<BillingPayerDetailView | null>(() => (snapshot ? buildBillingPayerDetailView(snapshot, payerId) : null), [payerId, snapshot]);
  const noteSubmitter = useMemo(
    () =>
      createBillingPayerNoteSubmitter({
        refreshDetail: loadPayer,
        setSubmitting: setNoteSubmitting,
        submitNote: (payload) => api.addBillingPayerNote(payerId, payload.note_text, selectedOrganizationId),
      }),
    [loadPayer, payerId, selectedOrganizationId],
  );
  const contactSubmitter = useMemo(
    () =>
      createBillingContactEventSubmitter({
        refreshDetail: loadPayer,
        setSubmitting: setContactSubmitting,
        submitContact: (payload) => api.addBillingContactEvent(payload, selectedOrganizationId),
      }),
    [loadPayer, selectedOrganizationId],
  );
  const nextStepSubmitter = useMemo(
    () =>
      createBillingNextStepSubmitter({
        refreshDetail: loadPayer,
        setSubmitting: setNextStepSubmitting,
        submitNextStep: (payload) => api.addBillingNextStepEvent(payload, selectedOrganizationId),
      }),
    [loadPayer, selectedOrganizationId],
  );
  const completeNextStepSubmitter = useMemo(
    () =>
      createBillingNextStepSubmitter({
        refreshDetail: loadPayer,
        setSubmitting: (isSubmitting) => {
          if (!isSubmitting) {
            setCompletingNextStepId(null);
          }
        },
        submitNextStep: (payload) => api.addBillingNextStepEvent(payload, selectedOrganizationId),
      }),
    [loadPayer, selectedOrganizationId],
  );
  const snoozeNextStepSubmitter = useMemo(
    () =>
      createBillingNextStepSubmitter({
        refreshDetail: loadPayer,
        setSubmitting: setSnoozeNextStepSubmitting,
        submitNextStep: (payload) => api.addBillingNextStepEvent(payload, selectedOrganizationId),
      }),
    [loadPayer, selectedOrganizationId],
  );
  const nextStepRows = useMemo(
    () => buildBillingNextStepRows(snapshot?.nextStepEvents ?? [], { action: "active", targetType: "payer", targetId: payerId, limit: 6 }),
    [payerId, snapshot?.nextStepEvents],
  );
  const organizationMissing = organizationStatus === "ready" && !canUseBillingOrganizationScope(selectedOrganizationId);
  const notFound = status === "ready" && snapshot && !detail;
  const headerBadgeTone = detail?.statusTone === "ok" ? "success" : detail?.statusTone ?? (status === "error" ? "warning" : "info");

  const handleNoteSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setNoteErrorState(null);
      setNoteSuccessMessage(null);

      const validation = buildBillingPayerNoteRequest(noteText, selectedOrganizationId);
      const result = await noteSubmitter(validation);

      if (result.status === "blocked") {
        setNoteErrorState({
          status: "error",
          title: "Nie można dodać notatki",
          description: result.message,
        });
        return;
      }

      if (result.status === "error") {
        setNoteErrorState(result.errorState);
        return;
      }

      if (result.status === "success") {
        setNoteText("");
        setNoteSuccessMessage("Notatka rozliczeniowa została dodana.");
      }
    },
    [noteSubmitter, noteText, selectedOrganizationId],
  );

  const handleContactSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setContactErrorState(null);
      setContactSuccessMessage(null);

      const validation = buildBillingContactEventRequest({
        payerId,
        channel: contactChannel,
        contactAction,
        messageText: contactMessageText,
        noteText: contactNoteText,
        organizationId: selectedOrganizationId,
      });
      const result = await contactSubmitter(validation);

      if (result.status === "blocked") {
        setContactErrorState({
          status: "error",
          title: "Nie można zapisać kontaktu",
          description: result.message,
        });
        return;
      }

      if (result.status === "error") {
        setContactErrorState(result.errorState);
        return;
      }

      if (result.status === "success") {
        setContactMessageText("");
        setContactNoteText("");
        setContactSuccessMessage("Kontakt rozliczeniowy został zapisany.");
      }
    },
    [contactAction, contactChannel, contactMessageText, contactNoteText, contactSubmitter, payerId, selectedOrganizationId],
  );

  const handleNextStepSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setNextStepErrorState(null);
      setNextStepSuccessMessage(null);
      const validation = buildBillingNextStepRequest({
        targetType: "payer",
        targetId: payerId,
        stepType: nextStepType,
        eventAction: "planned",
        title: nextStepTitle,
        noteText: nextStepNote,
        plannedFor: nextStepPlannedFor,
        organizationId: selectedOrganizationId,
      });
      const result = await nextStepSubmitter(validation);

      if (result.status === "blocked") {
        setNextStepErrorState({ status: "error", title: "Nie zapisano kroku", description: result.message });
        return;
      }
      if (result.status === "error") {
        setNextStepErrorState(result.errorState);
        return;
      }
      if (result.status === "success") {
        setNextStepTitle("");
        setNextStepNote("");
        setNextStepPlannedFor("");
        setNextStepSuccessMessage("Następny krok został zapisany.");
      }
    },
    [nextStepNote, nextStepPlannedFor, nextStepSubmitter, nextStepTitle, nextStepType, payerId, selectedOrganizationId],
  );
  const handleNextStepComplete = useCallback(
    async (row: BillingNextStepRow) => {
      setCompletingNextStepId(row.id);
      setCompleteNextStepErrorState(null);
      setCompleteNextStepSuccessMessage(null);
      const validation = buildBillingNextStepRequest({
        parentEventId: row.eventId,
        targetType: row.targetType,
        targetId: row.targetId,
        relatedIssueKey: row.relatedIssueKey,
        stepType: row.stepType,
        eventAction: "completed",
        title: row.title,
        noteText: "",
        plannedFor: row.plannedFor,
        organizationId: selectedOrganizationId,
      });
      const result = await completeNextStepSubmitter(validation);
      if (result.status === "blocked") {
        setCompletingNextStepId(null);
        setCompleteNextStepErrorState({ status: "error", title: "Nie zakończono kroku", description: result.message });
        return;
      }
      if (result.status === "error") {
        setCompleteNextStepErrorState(result.errorState);
        return;
      }
      if (result.status === "success") {
        setCompleteNextStepSuccessMessage("Krok został oznaczony jako wykonany.");
      }
    },
    [completeNextStepSubmitter, selectedOrganizationId],
  );
  const startNextStepSnooze = useCallback((row: BillingNextStepRow) => {
    setSnoozingNextStepId(row.id);
    setSnoozeNextStepDate(suggestBillingNextStepSnoozeDate(row.plannedFor));
    setSnoozeNextStepError(null);
    setSnoozeNextStepSuccessMessage(null);
  }, []);
  const cancelNextStepSnooze = useCallback(() => {
    setSnoozingNextStepId(null);
    setSnoozeNextStepDate("");
    setSnoozeNextStepError(null);
  }, []);
  const handleNextStepSnooze = useCallback(
    async (event: FormEvent<HTMLFormElement>, row: BillingNextStepRow) => {
      event.preventDefault();
      if (snoozingNextStepId !== row.id) {
        return;
      }
      setSnoozeNextStepError(null);
      setSnoozeNextStepSuccessMessage(null);
      const validation = buildBillingNextStepSnoozeRequest({
        parentEventId: row.eventId,
        currentPlannedFor: row.plannedFor,
        plannedFor: snoozeNextStepDate,
        organizationId: selectedOrganizationId,
      });
      const result = await snoozeNextStepSubmitter(validation);
      if (result.status === "blocked") {
        setSnoozeNextStepError(result.message);
      } else if (result.status === "error") {
        setSnoozeNextStepError(result.errorState.description);
      } else if (result.status === "success") {
        setSnoozingNextStepId(null);
        setSnoozeNextStepDate("");
        setSnoozeNextStepSuccessMessage("Krok został odłożony na nowy termin.");
      }
    },
    [selectedOrganizationId, snoozeNextStepDate, snoozeNextStepSubmitter, snoozingNextStepId],
  );

  return (
    <div className="module-page billing-page billing-payer-detail-page">
      <PageHeader
        badgeTone={headerBadgeTone}
        description="Read-only kontekst płatnika: kto jest objęty rozliczeniem, z czego wynika saldo i jakie sprawy są powiązane."
        eyebrow="Szczegół płatnika"
        title={detail?.title ?? "Płatnik"}
        actions={
          <div className="module-page-actions">
            <Link className="ui-button ui-button--secondary ui-button--sm" href={BILLING_CANONICAL_ROUTE}>
              <span className="ui-button__icon"><ArrowLeft size={15} /></span>
              <span>Wróć do rozliczeń</span>
            </Link>
            <Button disabled={status === "loading"} icon={<RefreshCw size={15} />} onClick={loadPayer} size="sm" variant="secondary">
              Odśwież
            </Button>
          </div>
        }
      />

      {status === "loading" ? <LoadingState /> : null}
      {errorState ? <ErrorState description={errorState.description} title={errorState.title} /> : null}
      {organizationMissing ? (
        <EmptyState description={BILLING_PAYER_DETAIL_ORGANIZATION_REQUIRED_DESCRIPTION} title={BILLING_PAYER_DETAIL_ORGANIZATION_REQUIRED_TITLE} />
      ) : null}
      {notFound ? (
        <EmptyState
          description="Ten płatnik nie istnieje w wybranej organizacji albo nie jest dostępny dla bieżącego użytkownika."
          title="Nie znaleziono płatnika"
        />
      ) : null}

      {status === "ready" && detail ? (
        <>
          <Card
            action={<StatusBadge status={detail.statusTone}>{detail.statusLabel}</StatusBadge>}
            description={`Widok dla organizacji ${selectedOrganization?.name ?? selectedOrganizationId}. Nie wykonuje operacji finansowych.`}
            title="Profil płatnika"
          >
            <div className="billing-center-hero" aria-label="Profil płatnika">
              <div>
                <span>Typ</span>
                <strong>{detail.payerTypeLabel}</strong>
              </div>
              <div>
                <span>Saldo</span>
                <strong>{detail.balanceMeaningLabel}</strong>
              </div>
              <div>
                <span>Ostatnia wpłata</span>
                <strong>{detail.lastPaymentLabel}</strong>
              </div>
            </div>
          </Card>

          <section className="module-kpi-row" aria-label="Podsumowanie płatnika">
            <Card className="module-metric">
              <span className="module-metric__icon"><UsersRound aria-hidden="true" size={18} /></span>
              <span className="module-metric__label">Osoby</span>
              <strong>{detail.peopleRows.length || "Brak"}</strong>
              <span>Osoby objęte tym rozliczeniem.</span>
            </Card>
            <Card className="module-metric">
              <span className="module-metric__icon"><WalletCards aria-hidden="true" size={18} /></span>
              <span className="module-metric__label">Naliczono</span>
              <strong>{detail.chargedLabel}</strong>
              <span>Kwoty widoczne w obecnych danych.</span>
            </Card>
            <Card className="module-metric">
              <span className="module-metric__icon"><CreditCard aria-hidden="true" size={18} /></span>
              <span className="module-metric__label">Wpłacono</span>
              <strong>{detail.paidLabel}</strong>
              <span>Wpłaty widoczne w ledgerze.</span>
            </Card>
            <Card className="module-metric">
              <span className="module-metric__icon"><ListChecks aria-hidden="true" size={18} /></span>
              <span className="module-metric__label">Tryb</span>
              <strong>{BILLING_READ_ONLY ? "Tylko odczyt" : "Akcje włączone"}</strong>
              <span>Bez naliczania, importu i dopasowywania płatności.</span>
            </Card>
          </section>

          <section className="invoice-detail-grid billing-center-grid" aria-label="Szczegół płatnika">
            <div className="invoice-detail-grid__main">
              <Card description="Osoby, za które odpowiada ten płatnik. Rodzina jest tu szczególnym przypadkiem płatnika." title="Osoby objęte rozliczeniem">
                <Table columns={personColumns} data={detail.peopleRows} emptyMessage="Brak osób przypisanych do tego płatnika." getRowKey={(row) => row.id} />
              </Card>

              <Card description="Usługi widoczne przez naliczenia i modele rozliczeń. To nadal read-only fundament, bez pełnego modelu zapisów i cenników." title="Usługi do opłacenia">
                <Table columns={serviceColumns} data={detail.serviceRows} emptyMessage="Brak usług lub naliczeń przypisanych do tego płatnika." getRowKey={(row) => row.id} />
              </Card>

              <Card description="Proste wyjaśnienie salda: naliczenia, wpłaty i różnica. To nie jest pełna księgowość." title="Wyjaśnienie salda">
                <Table columns={balanceColumns} data={detail.balanceExplanationRows} emptyMessage="Brak danych do wyjaśnienia salda tego płatnika." getRowKey={(row) => row.id} />
              </Card>

              <Card description="Najważniejsze naliczenia widoczne dla płatnika. Widok nie tworzy i nie koryguje opłat." title="Naliczenia">
                <Table columns={chargeColumns} data={detail.chargeRows} emptyMessage="Brak naliczeń dla tego płatnika." getRowKey={(row) => row.id} />
              </Card>

              <Card description="Wpłaty widoczne w obecnym read-only modelu. Jeśli brak listy transakcji, pokazujemy ostatnią znaną wpłatę." title="Widoczne wpłaty">
                <Table columns={paymentColumns} data={detail.paymentRows} emptyMessage="Brak widocznych wpłat dla tego płatnika." getRowKey={(row) => row.id} />
              </Card>

              <Card
                action={<Badge tone="success">Append-only</Badge>}
                description="Ręczny plan pracy przy płatniku. Nie wysyła wiadomości i nie tworzy automatycznego przypomnienia."
                title="Następny krok"
              >
                <p className="module-note">{BILLING_NEXT_STEP_HELP_TEXT}</p>
                {!billingReadOnly ? <form className="invoice-comment-form" onSubmit={handleNextStepSubmit}>
                  <div className="module-grid module-grid--two">
                    <label className="invoice-comment-form__label" htmlFor="billing-payer-next-step-type">
                      Typ kroku
                      <select
                        className="module-filter__select"
                        disabled={nextStepSubmitting}
                        id="billing-payer-next-step-type"
                        onChange={(event) => {
                          setNextStepType(event.target.value as BillingNextStepType);
                          setNextStepErrorState(null);
                          setNextStepSuccessMessage(null);
                        }}
                        value={nextStepType}
                      >
                        {BILLING_NEXT_STEP_TYPE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="invoice-comment-form__label" htmlFor="billing-payer-next-step-date">
                      Na kiedy
                      <input
                        className="module-filter__select"
                        disabled={nextStepSubmitting}
                        id="billing-payer-next-step-date"
                        onChange={(event) => {
                          setNextStepPlannedFor(event.target.value);
                          setNextStepErrorState(null);
                          setNextStepSuccessMessage(null);
                        }}
                        type="date"
                        value={nextStepPlannedFor}
                      />
                    </label>
                  </div>
                  <label className="invoice-comment-form__label" htmlFor="billing-payer-next-step-title">
                    Tytuł
                  </label>
                  <input
                    className="module-filter__select"
                    disabled={nextStepSubmitting}
                    id="billing-payer-next-step-title"
                    maxLength={BILLING_NEXT_STEP_TITLE_MAX_LENGTH}
                    onChange={(event) => {
                      setNextStepTitle(event.target.value);
                      setNextStepErrorState(null);
                      setNextStepSuccessMessage(null);
                    }}
                    placeholder="Np. Zadzwonić w sprawie rozliczenia"
                    value={nextStepTitle}
                  />
                  <label className="invoice-comment-form__label" htmlFor="billing-payer-next-step-note">
                    Notatka opcjonalna
                  </label>
                  <textarea
                    className="invoice-comment-form__textarea"
                    disabled={nextStepSubmitting}
                    id="billing-payer-next-step-note"
                    maxLength={BILLING_NEXT_STEP_NOTE_MAX_LENGTH}
                    onChange={(event) => {
                      setNextStepNote(event.target.value);
                      setNextStepErrorState(null);
                      setNextStepSuccessMessage(null);
                    }}
                    placeholder="Krótki kontekst dla osoby, która wróci do tej sprawy."
                    rows={3}
                    value={nextStepNote}
                  />
                  <div className="invoice-comment-form__meta">
                    <span>Nie tworzy kalendarza ani automatycznego przypomnienia.</span>
                    <span>{nextStepNote.trim().length}/{BILLING_NEXT_STEP_NOTE_MAX_LENGTH}</span>
                  </div>
                  {nextStepErrorState ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--error" role="alert">
                      <strong>{nextStepErrorState.title}</strong>
                      <span>{nextStepErrorState.description}</span>
                    </div>
                  ) : null}
                  {nextStepSuccessMessage ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--success" role="status">
                      {nextStepSuccessMessage}
                    </div>
                  ) : null}
                  <Button disabled={nextStepSubmitting || !nextStepTitle.trim()} size="sm" type="submit">
                    {nextStepSubmitting ? "Zapisywanie..." : "Zapisz krok"}
                  </Button>
                </form> : null}
                <PayerNextStepList
                  completingId={completingNextStepId}
                    onComplete={billingReadOnly ? undefined : handleNextStepComplete}
                  onSnoozeCancel={cancelNextStepSnooze}
                  onSnoozeDateChange={(value) => {
                    setSnoozeNextStepDate(value);
                    setSnoozeNextStepError(null);
                  }}
                  onSnoozeStart={startNextStepSnooze}
                  onSnoozeSubmit={handleNextStepSnooze}
                  rows={nextStepRows}
                  snoozeDate={snoozeNextStepDate}
                  snoozeError={snoozeNextStepError}
                  snoozeSubmitting={snoozeNextStepSubmitting}
                  snoozingId={snoozingNextStepId}
                />
                {completeNextStepErrorState ? (
                  <div className="invoice-comment-form__message invoice-comment-form__message--error" role="alert">
                    <strong>{completeNextStepErrorState.title}</strong>
                    <span>{completeNextStepErrorState.description}</span>
                  </div>
                ) : null}
                {completeNextStepSuccessMessage ? (
                  <div className="invoice-comment-form__message invoice-comment-form__message--success" role="status">
                    {completeNextStepSuccessMessage}
                  </div>
                ) : null}
                {snoozeNextStepSuccessMessage ? (
                  <div className="invoice-comment-form__message invoice-comment-form__message--success" role="status">
                    {snoozeNextStepSuccessMessage}
                  </div>
                ) : null}
              </Card>

              <Card
                action={<Badge tone="success">Addytywne</Badge>}
                description="Przygotuj treść kontaktu albo zapisz ślad rozmowy. Ten formularz nie wysyła SMS ani e-maila."
                title="Kontakt rozliczeniowy"
              >
                <div className="billing-inline-links">
                  <Link className="module-link" href={BILLING_CONTACT_CENTER_ROUTE}>Zobacz wszystkie kontakty rozliczeniowe</Link>
                </div>
                {!billingReadOnly ? <form className="invoice-comment-form" onSubmit={handleContactSubmit}>
                  <div className="module-grid module-grid--two">
                    <label className="invoice-comment-form__label" htmlFor="billing-contact-channel">
                      Kanał kontaktu
                      <select
                        className="module-filter__select"
                        disabled={contactSubmitting}
                        id="billing-contact-channel"
                        onChange={(event) => {
                          setContactChannel(event.target.value as BillingContactChannel);
                          setContactErrorState(null);
                          setContactSuccessMessage(null);
                        }}
                        value={contactChannel}
                      >
                        {BILLING_CONTACT_CHANNEL_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="invoice-comment-form__label" htmlFor="billing-contact-action">
                      Typ wpisu
                      <select
                        className="module-filter__select"
                        disabled={contactSubmitting}
                        id="billing-contact-action"
                        onChange={(event) => {
                          setContactAction(event.target.value as BillingContactAction);
                          setContactErrorState(null);
                          setContactSuccessMessage(null);
                        }}
                        value={contactAction}
                      >
                        {BILLING_CONTACT_ACTION_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="billing-inline-links" aria-label="Szablony treści kontaktu">
                    {BILLING_CONTACT_DRAFT_TEMPLATES.map((template) => (
                      <Button
                        key={template.label}
                        disabled={contactSubmitting}
                        onClick={() => {
                          setContactAction("draft_prepared");
                          setContactMessageText(template.value);
                          setContactErrorState(null);
                          setContactSuccessMessage(null);
                        }}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        {template.label}
                      </Button>
                    ))}
                  </div>

                  <label className="invoice-comment-form__label" htmlFor="billing-contact-message">
                    Treść do skopiowania
                  </label>
                  <textarea
                    className="invoice-comment-form__textarea"
                    disabled={contactSubmitting}
                    id="billing-contact-message"
                    maxLength={BILLING_CONTACT_MESSAGE_MAX_LENGTH}
                    onChange={(event) => {
                      setContactMessageText(event.target.value);
                      setContactErrorState(null);
                      setContactSuccessMessage(null);
                    }}
                    placeholder="Przygotuj krótką treść SMS lub e-maila do samodzielnego wysłania."
                    rows={4}
                    value={contactMessageText}
                  />
                  <div className="invoice-comment-form__meta">
                    <span>{BILLING_CONTACT_NO_SEND_HELP_TEXT}</span>
                    <span>{contactMessageText.trim().length}/{BILLING_CONTACT_MESSAGE_MAX_LENGTH}</span>
                  </div>

                  <label className="invoice-comment-form__label" htmlFor="billing-contact-note">
                    Notatka wewnętrzna
                  </label>
                  <textarea
                    className="invoice-comment-form__textarea"
                    disabled={contactSubmitting}
                    id="billing-contact-note"
                    maxLength={BILLING_CONTACT_NOTE_MAX_LENGTH}
                    onChange={(event) => {
                      setContactNoteText(event.target.value);
                      setContactErrorState(null);
                      setContactSuccessMessage(null);
                    }}
                    placeholder="Np. Telefon bez odpowiedzi albo płatnik obiecał wpłatę do piątku."
                    rows={3}
                    value={contactNoteText}
                  />
                  <div className="invoice-comment-form__meta">
                    <span>{BILLING_CONTACT_EVENT_HELP_TEXT}</span>
                    <span>{contactNoteText.trim().length}/{BILLING_CONTACT_NOTE_MAX_LENGTH}</span>
                  </div>

                  {contactErrorState ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--error" role="alert">
                      <strong>{contactErrorState.title}</strong>
                      <span>{contactErrorState.description}</span>
                    </div>
                  ) : null}
                  {contactSuccessMessage ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--success" role="status">
                      {contactSuccessMessage}
                    </div>
                  ) : null}
                  <Button disabled={contactSubmitting || (!contactMessageText.trim() && !contactNoteText.trim())} size="sm" type="submit">
                    {contactSubmitting ? "Zapisywanie..." : "Zapisz kontakt"}
                  </Button>
                </form> : null}

                <div className="module-readiness" aria-label="Historia kontaktu rozliczeniowego">
                  {detail.contactEventRows.length ? (
                    detail.contactEventRows.map((contact: BillingContactEventRow) => (
                      <div className="module-readiness__item" key={contact.id}>
                        <MessageSquareText aria-hidden="true" size={17} />
                        <div>
                          <strong>{contact.actionLabel} · {contact.channelLabel}</strong>
                          <span>{contact.dateLabel} · {contact.authorLabel} · {contact.contextLabel}</span>
                          {contact.messageText ? <p>{contact.messageText}</p> : null}
                          {contact.noteText ? <p>{contact.noteText}</p> : null}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="module-readiness__item">
                      <MessageSquareText aria-hidden="true" size={17} />
                      <div>
                        <strong>Brak zapisanych kontaktów</strong>
                        <span>Możesz przygotować treść lub zapisać ślad kontaktu bez zmiany rozliczeń.</span>
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              <Card
                action={<Badge tone="success">Addytywne</Badge>}
                description="Notatka rozliczeniowa zapisuje kontekst rozmowy lub ustalenia. Nie zmienia salda, naliczeń ani przypisań wpłat."
                title="Notatki rozliczeniowe"
              >
                {!billingReadOnly ? <form className="invoice-comment-form" onSubmit={handleNoteSubmit}>
                  <label className="invoice-comment-form__label" htmlFor="billing-payer-note-text">
                    Treść notatki
                  </label>
                  <textarea
                    className="invoice-comment-form__textarea"
                    disabled={noteSubmitting}
                    id="billing-payer-note-text"
                    maxLength={BILLING_PAYER_NOTE_MAX_LENGTH}
                    onChange={(event) => {
                      setNoteText(event.target.value);
                      if (noteErrorState) {
                        setNoteErrorState(null);
                      }
                      if (noteSuccessMessage) {
                        setNoteSuccessMessage(null);
                      }
                    }}
                    placeholder="Np. Płatnik potwierdził, że prześle potwierdzenie wpłaty do piątku."
                    rows={4}
                    value={noteText}
                  />
                  <div className="invoice-comment-form__meta">
                    <span>{BILLING_PAYER_NOTE_HELP_TEXT}</span>
                    <span>{noteText.trim().length}/{BILLING_PAYER_NOTE_MAX_LENGTH}</span>
                  </div>
                  {noteErrorState ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--error" role="alert">
                      <strong>{noteErrorState.title}</strong>
                      <span>{noteErrorState.description}</span>
                    </div>
                  ) : null}
                  {noteSuccessMessage ? (
                    <div className="invoice-comment-form__message invoice-comment-form__message--success" role="status">
                      {noteSuccessMessage}
                    </div>
                  ) : null}
                  <Button disabled={noteSubmitting || !noteText.trim()} size="sm" type="submit">
                    {noteSubmitting ? "Dodawanie..." : "Dodaj notatkę"}
                  </Button>
                </form> : null}

                <div className="module-readiness" aria-label="Notatki rozliczeniowe płatnika">
                  {detail.noteRows.length ? (
                    detail.noteRows.map((note: BillingPayerNoteRow) => (
                      <div className="module-readiness__item" key={note.id}>
                        <MessageSquareText aria-hidden="true" size={17} />
                        <div>
                          <strong>{note.authorLabel}</strong>
                          <span>{note.dateLabel} · {note.typeLabel}</span>
                          <p>{note.noteText}</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="module-readiness__item">
                      <MessageSquareText aria-hidden="true" size={17} />
                      <div>
                        <strong>Brak notatek rozliczeniowych</strong>
                        <span>Możesz dodać pierwszą notatkę operatora dla tego płatnika.</span>
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              <Card description="Faktury powiązane z płatnikiem, jeśli obecne dane pozwalają je bezpiecznie połączyć." title="Powiązane faktury">
                <Table columns={invoiceColumns} data={detail.invoiceRows} emptyMessage="Brak faktur powiązanych z tym płatnikiem." getRowKey={(row) => row.id} />
              </Card>

              <Card description="Otwarte sprawy, które mogą dotyczyć płatnika, salda albo osób objętych rozliczeniem." title="Powiązane sprawy">
                <Table columns={workItemColumns} data={detail.workItemRows} emptyMessage="Brak otwartych spraw powiązanych z tym płatnikiem." getRowKey={(row) => row.id} />
              </Card>
            </div>

            <aside className="module-activity-panel" aria-label="Kontekst biznesowy płatnika">
              <Card title="Kontekst biznesowy">
                <div className="billing-context-list">
                  {detail.contextItems.map((item) => (
                    <article key={item.label}>
                      <span>{item.label}</span>
                      <strong>{item.value}</strong>
                    </article>
                  ))}
                </div>
              </Card>

              <Card title="Dane kontaktowe">
                <div className="billing-context-list">
                  <article>
                    <span>Kontakt</span>
                    <strong>{detail.contactLabel}</strong>
                  </article>
                  <article>
                    <span>Identyfikator płatności</span>
                    <strong>{detail.paymentIdentifierLabel}</strong>
                  </article>
                  <article>
                    <span>Saldo</span>
                    <strong>{detail.balanceLabel}</strong>
                  </article>
                </div>
              </Card>

              <Card className="module-quick-actions" title="Przejdź dalej">
                <Link className="module-quick-action" href={BILLING_CANONICAL_ROUTE}>
                  <span>Rozliczenia</span>
                  <CreditCard aria-hidden="true" size={15} />
                </Link>
                <Link className="module-quick-action" href="/faktury">
                  <span>Faktury</span>
                  <FileText aria-hidden="true" size={15} />
                </Link>
                <Link className="module-quick-action" href="/work-items">
                  <span>Sprawy</span>
                  <ListChecks aria-hidden="true" size={15} />
                </Link>
              </Card>
            </aside>
          </section>
        </>
      ) : null}
    </div>
  );
}
