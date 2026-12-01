import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Bell,
  Bot,
  Building2,
  ClipboardList,
  CreditCard,
  FileArchive,
  FileText,
  LayoutDashboard,
  ReceiptText,
  Settings,
  SunMedium,
  Workflow,
} from "lucide-react";

export type NavigationGroup = "core" | "operations" | "management";
export type NavigationReadiness = "live" | "foundation" | "planned";

export type NavigationItem = {
  id:
    | "dashboard"
    | "daily-brief"
    | "assistant-ceo"
    | "assistant-company"
    | "documents"
    | "invoices"
    | "billing"
    | "billing-charge-generation"
    | "crm"
    | "work-items"
    | "reports"
    | "settings"
    | "notifications"
    | "automations";
  label: string;
  path: string;
  icon: LucideIcon;
  group: NavigationGroup;
  component: string;
  description: string;
  actionLabel: string;
  readiness: NavigationReadiness;
  readinessLabel: string;
  primaryEndpoint?: string;
  requiredCapabilities?: string[];
  featureFlag?: string;
  children?: NavigationItem[];
};

export const navigationItems: NavigationItem[] = [
  {
    id: "daily-brief",
    label: "Dzisiaj",
    path: "/pulpit-dnia",
    icon: SunMedium,
    group: "core",
    component: "DailyBriefPage",
    description: "Najważniejsze sprawy na dziś w aktywnej organizacji.",
    actionLabel: "Odśwież",
    readiness: "live",
    readinessLabel: "Produkt v1",
  },
  {
    id: "dashboard",
    label: "Pulpit",
    path: "/pulpit",
    icon: LayoutDashboard,
    group: "core",
    component: "DashboardPage",
    description: "Centralny widok operacyjny i najwazniejsze sygnaly.",
    actionLabel: "Odswiez pulpit",
    readiness: "live",
    readinessLabel: "Dane live",
    primaryEndpoint: "/api/dashboard",
  },
  {
    id: "notifications",
    label: "Powiadomienia",
    path: "/powiadomienia",
    icon: Bell,
    group: "core",
    component: "InternalNotificationsPage",
    description: "Trwała skrzynka wewnętrznych sygnałów wymagających uwagi.",
    actionLabel: "Sprawdź nowe powiadomienia",
    readiness: "live",
    readinessLabel: "Produkt v1",
    primaryEndpoint: "/api/internal-notifications",
  },
  {
    id: "automations",
    label: "Automatyzacje",
    path: "/automatyzacje",
    icon: Workflow,
    group: "operations",
    component: "AutomationOperationsPage",
    description: "Stan operacyjny automatyzacji dostępnych w bieżącej organizacji.",
    actionLabel: "Odśwież stan",
    readiness: "live",
    readinessLabel: "Produkt v1",
    primaryEndpoint: "/api/automations/operations",
    requiredCapabilities: ["automation.read"],
  },
  {
    id: "assistant-ceo",
    label: "Asystent Szefa",
    path: "/asystent-szefa",
    icon: Bot,
    group: "core",
    component: "AssistantCeoPage",
    description: "Zadania, terminy, priorytety i organizacja pracy.",
    actionLabel: "Dodaj zadanie",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/tasks/focus",
  },
  {
    id: "assistant-company",
    label: "Asystent Firmowy",
    path: "/asystent-firmowy",
    icon: Building2,
    group: "core",
    component: "AssistantCompanyPage",
    description: "Wiedza organizacji, dokumenty i odpowiedzi kontekstowe.",
    actionLabel: "Dodaj dokument",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/knowledge/documents",
  },
  {
    id: "documents",
    label: "Dokumenty",
    path: "/dokumenty",
    icon: FileArchive,
    group: "operations",
    component: "DocumentsPage",
    description: "Biblioteka dokumentow, importy i statusy przetwarzania.",
    actionLabel: "Dodaj dokument",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/knowledge/documents",
  },
  {
    id: "invoices",
    label: "Faktury",
    path: "/faktury",
    icon: ReceiptText,
    group: "operations",
    component: "InvoicesPage",
    description: "Inbox faktur, weryfikacja, duplikaty i przekazania.",
    actionLabel: "Dodaj fakture",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/invoices",
  },
  {
    id: "billing",
    label: "Rozliczenia",
    path: "/rozliczenia",
    icon: CreditCard,
    group: "operations",
    component: "BillingPage",
    description: "Pieniądze, płatności, zaległości i kontrahenci w jednym widoku.",
    actionLabel: "Tylko odczyt",
    readiness: "foundation",
    readinessLabel: "Produkt v1",
    primaryEndpoint: "/api/billing/ledger/balances",
    requiredCapabilities: ["billing.read"],
  },
  {
    id: "billing-charge-generation",
    label: "Generowanie naliczeń",
    path: "/rozliczenia/naliczenia",
    icon: ClipboardList,
    group: "operations",
    component: "BillingChargeGenerationPage",
    description: "Podgląd, zatwierdzenie i wynik naliczeń dla modelu i okresu.",
    actionLabel: "Przygotuj podgląd",
    readiness: "live",
    readinessLabel: "Produkt v1",
    primaryEndpoint: "/api/billing/charge-generation/models",
    requiredCapabilities: ["billing.charges.generate"],
  },
  {
    id: "crm",
    label: "CRM",
    path: "/crm",
    icon: FileText,
    group: "management",
    component: "CrmPage",
    description: "Kontrahenci, relacje i historia wspolpracy.",
    actionLabel: "Dodaj kontakt",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/contractors",
  },
  {
    id: "work-items",
    label: "Work Items",
    path: "/work-items",
    icon: ClipboardList,
    group: "management",
    component: "WorkItemsPage",
    description: "Triage spraw, priorytety, SLA i obciazenie zespolu.",
    actionLabel: "Dodaj sprawe",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/work-items",
    requiredCapabilities: ["work_items.read"],
  },
  {
    id: "reports",
    label: "Raporty",
    path: "/raporty",
    icon: BarChart3,
    group: "management",
    component: "ReportsPage",
    description: "Raporty, widoki zarzadcze i metryki pracy.",
    actionLabel: "Nowy raport",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/dashboard/views",
  },
  {
    id: "settings",
    label: "Ustawienia",
    path: "/ustawienia",
    icon: Settings,
    group: "management",
    component: "SettingsPage",
    description: "Organizacje, uzytkownicy, integracje i konfiguracja.",
    actionLabel: "Dodaj uzytkownika",
    readiness: "foundation",
    readinessLabel: "Fundament modulu",
    primaryEndpoint: "/api/organizations",
  },
];

export const defaultNavigationItem = navigationItems[0];

export function filterNavigationItemsByCapabilities(
  items: NavigationItem[],
  capabilities: readonly string[],
): NavigationItem[] {
  const available = new Set(capabilities);
  return items.filter((item) =>
    (item.requiredCapabilities ?? []).every((capability) => available.has(capability)),
  );
}

export const navigationGroups: Array<{ id: NavigationGroup; label: string }> = [
  { id: "core", label: "Glowny obszar" },
  { id: "operations", label: "Operacje" },
  { id: "management", label: "Zarzadzanie" },
];

export function findNavigationItem(pathname: string): NavigationItem {
  return [...navigationItems]
    .sort((first, second) => second.path.length - first.path.length)
    .find((item) => isNavigationItemActive(pathname, item)) ?? defaultNavigationItem;
}

export function isNavigationItemActive(pathname: string, item: NavigationItem): boolean {
  const normalizedPath = normalizePath(pathname);
  return normalizedPath === item.path || normalizedPath.startsWith(`${item.path}/`);
}

export function normalizePath(pathname: string): string {
  if (!pathname) {
    return "/";
  }

  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}
