from __future__ import annotations

import http.client
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from app.api.http_server import create_server
from app.bootstrap import build_services
from app.db import get_connection, reset_database


class BillingChargesServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_database()
        self.services = build_services()
        self.services["auth_service"].ensure_default_admin()
        self.admin = self.services["auth_service"].list_users()[0]
        self.organization = self.services["organization_service"].create_organization(
            {"name": "Rozliczenia Test", "slug": "rozliczenia-test", "is_active": 1},
            actor_user=self.admin,
            actor_login="admin",
        )
        self.operator = self.services["auth_service"].create_user(
            {
                "login": "zosia-charge",
                "display_name": "Zosia Charge",
                "password": "1234",
                "role": "operator",
                "is_active": 1,
                "organization_id": self.organization["organization_id"],
            },
            actor_login="admin",
            actor_user_id=self.admin["user_id"],
            actor_user=self.admin,
        )

    def _create_model(
        self,
        *,
        name: str,
        monthly_rate_amount: str,
        semester_rate_amount: str = "54",
        sibling_discount_amount: str = "100",
        large_family_discount_amount: str = "50",
        intro_free_lessons_count: str = "1",
    ) -> dict:
        return self.services["billing_service"].create_model(
            {
                "name": name,
                "school_year": "2026/2027",
                "lesson_day": "wtorek",
                "settlement_mode": "monthly",
                "monthly_rate_amount": monthly_rate_amount,
                "semester_rate_amount": semester_rate_amount,
                "sibling_discount_amount": sibling_discount_amount,
                "large_family_discount_amount": large_family_discount_amount,
                "intro_free_lessons_count": intro_free_lessons_count,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )

    def _create_payer(self, *, phone: str, has_large_family_card: bool = False) -> dict:
        return self.services["billing_service"].create_payer(
            {
                "display_name": "Rodzina Testowa",
                "contact_phone": phone,
                "has_large_family_card": 1 if has_large_family_card else 0,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )

    def _create_student(
        self,
        *,
        payer_id: int,
        model_id: int,
        full_name: str,
        family_billing_order: int,
    ) -> dict:
        return self.services["billing_service"].create_student(
            {
                "full_name": full_name,
                "billing_payer_id": payer_id,
                "billing_model_id": model_id,
                "family_billing_order": family_billing_order,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )

    def test_generate_charges_applies_intro_sibling_and_large_family_card(self) -> None:
        model = self._create_model(name="26/27 Wtorek", monthly_rate_amount="57")
        payer = self._create_payer(phone="500600700", has_large_family_card=True)
        self._create_student(
            payer_id=payer["billing_payer_id"],
            model_id=model["billing_model_id"],
            full_name="Ala Pierwsza",
            family_billing_order=1,
        )
        self._create_student(
            payer_id=payer["billing_payer_id"],
            model_id=model["billing_model_id"],
            full_name="Beata Druga",
            family_billing_order=2,
        )

        result = self.services["billing_service"].generate_charges_for_model(
            {
                "billing_model_id": model["billing_model_id"],
                "period_label": "Pazdziernik 2026",
                "due_date": "2026-10-10",
                "lesson_count": 4,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )

        self.assertEqual(result["charge_count"], 2)
        charges = {
            item["student_full_name"]: item
            for item in self.services["billing_service"].list_charges(
                organization_id=self.organization["organization_id"],
                billing_model_id=model["billing_model_id"],
                limit=10,
            )
        }

        first = charges["Ala Pierwsza"]
        self.assertEqual(first["base_amount"], 228.0)
        self.assertEqual(first["intro_free_discount_amount"], 57.0)
        self.assertEqual(first["sibling_discount_amount"], 0.0)
        self.assertEqual(first["large_family_discount_amount"], 50.0)
        self.assertEqual(first["total_amount"], 121.0)

        second = charges["Beata Druga"]
        self.assertEqual(second["base_amount"], 228.0)
        self.assertEqual(second["intro_free_discount_amount"], 57.0)
        self.assertEqual(second["sibling_discount_amount"], 100.0)
        self.assertEqual(second["large_family_discount_amount"], 0.0)
        self.assertEqual(second["total_amount"], 71.0)

        logs = self.services["event_repository"].list_logs(organization_id=self.organization["organization_id"])
        self.assertTrue(any(item["event_type"] == "billing_charge_batch_generated" for item in logs))

    def test_generate_charges_carries_sibling_discount_between_periods(self) -> None:
        model = self._create_model(
            name="26/27 Mala rata",
            monthly_rate_amount="25",
            sibling_discount_amount="100",
            large_family_discount_amount="0",
            intro_free_lessons_count="0",
        )
        payer = self._create_payer(phone="501600700", has_large_family_card=False)
        self._create_student(
            payer_id=payer["billing_payer_id"],
            model_id=model["billing_model_id"],
            full_name="Celina Pierwsza",
            family_billing_order=1,
        )
        self._create_student(
            payer_id=payer["billing_payer_id"],
            model_id=model["billing_model_id"],
            full_name="Dawid Drugi",
            family_billing_order=2,
        )

        self.services["billing_service"].generate_charges_for_model(
            {
                "billing_model_id": model["billing_model_id"],
                "period_label": "Wrzesien 2026",
                "due_date": "2026-09-10",
                "lesson_count": 2,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )
        self.services["billing_service"].generate_charges_for_model(
            {
                "billing_model_id": model["billing_model_id"],
                "period_label": "Pazdziernik 2026",
                "due_date": "2026-10-10",
                "lesson_count": 1,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )
        self.services["billing_service"].generate_charges_for_model(
            {
                "billing_model_id": model["billing_model_id"],
                "period_label": "Listopad 2026",
                "due_date": "2026-11-10",
                "lesson_count": 1,
            },
            actor_user=self.operator,
            actor="Zosia Charge",
            organization_id=self.organization["organization_id"],
        )

        charges = self.services["billing_service"].list_charges(
            organization_id=self.organization["organization_id"],
            billing_model_id=model["billing_model_id"],
            limit=20,
        )
        second_child = {
            item["period_label"]: item
            for item in charges
            if item["student_full_name"] == "Dawid Drugi"
        }

        self.assertEqual(second_child["Wrzesien 2026"]["sibling_discount_amount"], 50.0)
        self.assertEqual(second_child["Wrzesien 2026"]["total_amount"], 0.0)
        self.assertEqual(second_child["Pazdziernik 2026"]["sibling_discount_amount"], 25.0)
        self.assertEqual(second_child["Pazdziernik 2026"]["total_amount"], 0.0)
        self.assertEqual(second_child["Listopad 2026"]["sibling_discount_amount"], 25.0)
        self.assertEqual(second_child["Listopad 2026"]["total_amount"], 0.0)


class BillingChargesHttpTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_database()
        self.services = build_services()
        self.services["auth_service"].ensure_default_admin()
        self.admin = self.services["auth_service"].list_users()[0]
        self.organization = self.services["organization_service"].create_organization(
            {"name": "HTTP Rozliczenia", "slug": "http-rozliczenia", "is_active": 1},
            actor_user=self.admin,
            actor_login="admin",
        )
        self.services["auth_service"].create_user(
            {
                "login": "ola-charge",
                "display_name": "Ola Charge",
                "password": "1234",
                "role": "operator",
                "is_active": 1,
                "organization_id": self.organization["organization_id"],
            },
            actor_login="admin",
            actor_user_id=self.admin["user_id"],
            actor_user=self.admin,
        )
        operator = self.services["auth_service"].list_users()[-1]
        self.model = self.services["billing_service"].create_model(
            {
                "name": "26/27 Piatek",
                "school_year": "2026/2027",
                "lesson_day": "piatek",
                "settlement_mode": "monthly",
                "monthly_rate_amount": 57,
                "semester_rate_amount": 54,
            },
            actor_user=operator,
            actor="Ola Charge",
            organization_id=self.organization["organization_id"],
        )
        payer = self.services["billing_service"].create_payer(
            {
                "display_name": "Rodzina HTTP",
                "contact_phone": "502600700",
                "has_large_family_card": 1,
            },
            actor_user=operator,
            actor="Ola Charge",
            organization_id=self.organization["organization_id"],
        )
        self.services["billing_service"].create_student(
            {
                "full_name": "Hania HTTP",
                "billing_payer_id": payer["billing_payer_id"],
                "billing_model_id": self.model["billing_model_id"],
                "family_billing_order": 1,
            },
            actor_user=operator,
            actor="Ola Charge",
            organization_id=self.organization["organization_id"],
        )
        self.services["billing_service"].create_student(
            {
                "full_name": "Igor HTTP",
                "billing_payer_id": payer["billing_payer_id"],
                "billing_model_id": self.model["billing_model_id"],
                "family_billing_order": 2,
            },
            actor_user=operator,
            actor="Ola Charge",
            organization_id=self.organization["organization_id"],
        )
        self.server = create_server("127.0.0.1", 0, self.services)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _request(self, method: str, path: str, body: str | None = None, headers: dict[str, str] | None = None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        payload = response.read()
        connection.close()
        return response, payload

    def _operator_headers(self):
        headers = {"Content-Type": "application/json"}
        response, payload = self._request(
            "POST",
            "/api/session/login",
            body=json.dumps({"login": "ola-charge", "password": "1234"}),
            headers=headers,
        )
        self.assertEqual(response.status, 200)
        cookie = response.getheader("Set-Cookie")
        self.assertTrue(cookie)
        return {"Cookie": cookie, "Content-Type": "application/json"}

    @staticmethod
    def _snapshot():
        tables = (
            "billing_models", "billing_charge_batches", "billing_charges", "billing_student_charge_state",
            "billing_payer_charge_state", "billing_payer_ledger_entries", "event_logs",
        )
        with get_connection() as connection:
            return {
                table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()]
                for table in tables
            }

    def _input(self, model_id=None):
        return {
            "billing_model_id": model_id or self.model["billing_model_id"], "period_label": "Pazdziernik 2026",
            "due_date": "2026-10-10", "lesson_count": 4,
        }

    def test_operator_previews_confirms_and_reads_only_the_selected_batch(self) -> None:
        headers = self._operator_headers()
        base = "/api/billing/charge-generation"
        original = self._snapshot()
        data = self._input()
        response, payload = self._request("GET", f"{base}/models", headers=headers)
        self.assertEqual(response.status, 200, payload)
        self.assertEqual(json.loads(payload), [{key: self.model[key] for key in (
            "billing_model_id", "name", "school_year", "settlement_mode",
        )}])
        for path in ("/api/billing/models", "/api/billing/charges", "/api/billing/ledger/balances", "/api/billing/transactions"):
            response, _ = self._request("GET", path, headers=headers)
            self.assertEqual(response.status, 403, path)
        for path, expected in (("/api/billing/charges/generate", 403), (f"{base}/confirm", 400)):
            response, _ = self._request("POST", path, json.dumps(data), headers=headers)
            self.assertEqual(response.status, expected, path)
        response, payload = self._request("POST", f"{base}/preview", json.dumps(data), headers=headers)
        self.assertEqual(response.status, 200, payload)
        preview = json.loads(payload)
        self.assertEqual(preview["charge_count"], 2)
        self.assertEqual(self._snapshot(), original)
        token = preview.pop("preview_token")
        confirmation = {**data, "preview_token": token}
        response, _ = self._request(
            "POST", f"{base}/confirm", json.dumps({**confirmation, "lesson_count": 5}), headers=headers,
        )
        self.assertEqual(response.status, 409)
        self.assertEqual(self._snapshot(), original)

        response, payload = self._request("POST", f"{base}/confirm", json.dumps(confirmation), headers=headers)
        self.assertEqual(response.status, 201, payload)
        result = json.loads(payload)
        self.assertEqual(set(result), {"period_label", "due_date", "lesson_count", "charge_count", "total_amount", "charges"})
        self.assertEqual(preview["total_amount"], result["total_amount"])
        self.assertCountEqual(preview["charges"], result["charges"])
        self.assertEqual({row["student_full_name"] for row in result["charges"]}, {"Hania HTTP", "Igor HTTP"})
        for row in result["charges"]:
            self.assertEqual(set(row), {"student_full_name", "base_amount", "total_amount"})
        selection = f"billing_model_id={self.model['billing_model_id']}"
        response, payload = self._request("GET", f"{base}/periods?{selection}", headers=headers)
        self.assertEqual(response.status, 200, payload)
        self.assertEqual(json.loads(payload), [data["period_label"]])
        response, payload = self._request("GET", f"{base}/result?{selection}&period_label=Pazdziernik+2026", headers=headers)
        self.assertEqual(response.status, 200, payload)
        self.assertEqual(json.loads(payload), result)
        saved = self._snapshot()
        self.assertEqual(len(saved["billing_charge_batches"]), 1)
        self.assertEqual(len(saved["billing_charges"]), 2)
        self.assertEqual(len(saved["billing_payer_ledger_entries"]), 2)
        response, _ = self._request("POST", f"{base}/confirm", json.dumps(confirmation), headers=headers)
        self.assertEqual(response.status, 409)
        self.assertEqual(self._snapshot(), saved)

    def test_operator_cannot_read_or_generate_charges_for_another_organization(self) -> None:
        service = self.services["billing_service"]
        other = self.services["organization_service"].create_organization(
            {"name": "Other Billing", "slug": "other-billing", "is_active": 1}, actor_user=self.admin, actor_login="admin",
        )["organization_id"]
        scope = {"actor_user": self.admin, "actor": "fixture", "organization_id": other}
        model = service.create_model(
            {"name": "Obcy model", "school_year": "2026/2027", "settlement_mode": "monthly", "monthly_rate_amount": 9},
            **scope,
        )["billing_model_id"]
        payer = service.create_payer({"display_name": "Obcy płatnik", "contact_phone": "500500500"}, **scope)["billing_payer_id"]
        service.create_student({"full_name": "Obcy uczeń", "billing_payer_id": payer, "billing_model_id": model}, **scope)
        foreign_input = self._input(model)
        token = service.preview_charge_generation(foreign_input, organization_id=other)["preview_token"]
        service.confirm_charge_generation({**foreign_input, "preview_token": token}, **scope)

        headers = self._operator_headers()
        original = self._snapshot()
        base = "/api/billing/charge-generation"
        response, payload = self._request("GET", f"{base}/models", headers=headers)
        self.assertEqual(response.status, 200, payload)
        self.assertNotIn(model, {row["billing_model_id"] for row in json.loads(payload)})
        for method, path, body, code in (
            ("GET", f"{base}/models?organization_id={other}", None, 403),
            ("GET", f"{base}/periods?billing_model_id={model}", None, 404),
            ("GET", f"{base}/result?billing_model_id={model}&period_label=Pazdziernik+2026", None, 404),
            ("POST", f"{base}/preview?organization_id={other}", foreign_input, 403),
            ("POST", f"{base}/preview", foreign_input, 400),
            ("POST", f"{base}/confirm?organization_id={other}", {**foreign_input, "preview_token": token}, 403),
            ("POST", f"{base}/confirm", {**foreign_input, "preview_token": token}, 400),
        ):
            with self.subTest(path=path, method=method):
                response, payload = self._request(method, path, json.dumps(body) if body else None, headers)
                self.assertEqual(response.status, code, payload)
                self.assertNotIn("Obcy", payload.decode())
        self.assertEqual(self._snapshot(), original)

    def test_same_session_can_use_distinct_billing_roles_in_two_organizations(self) -> None:
        operator_org = self.organization["organization_id"]
        admin_org = self.services["organization_service"].create_organization(
            {"name": "Admin Billing", "slug": "admin-billing", "is_active": 1},
            actor_user=self.admin, actor_login="admin",
        )["organization_id"]
        service = self.services["billing_service"]
        definition = {"name": "Admin only", "school_year": "2026/2027", "settlement_mode": "monthly", "monthly_rate_amount": 40}
        admin_model = service.create_model(
            definition, organization_id=admin_org, actor_user=self.admin, actor="fixture",
        )["billing_model_id"]
        admin_scope = {"organization_id": admin_org, "actor_user": self.admin, "actor": "fixture"}
        admin_payer = service.create_payer({"display_name": "Tylko nowa organizacja", "contact_phone": "501052004"}, **admin_scope)
        operator_payer = service.list_payers(organization_id=operator_org)[0]
        with get_connection() as conn:
            user_id = conn.execute("SELECT user_id FROM users WHERE login='ola-charge'").fetchone()[0]
            conn.execute(
                """INSERT INTO organization_memberships
                   (user_id, organization_id, role, membership_status, is_primary, granted_at, updated_at)
                   VALUES (?, ?, 'organization_admin', 'active', 0, 'test', 'test')""", (user_id, admin_org),
            )
        headers = self._operator_headers()
        def request(method, path, status, body=None):
            res, payload = self._request(method, f"/api/billing/{path}", json.dumps(body) if body else None, headers)
            self.assertEqual(res.status, status, (path, payload))
            self.assertEqual(res.getheader("Cache-Control"), "no-store")
            return json.loads(payload)

        workspaces = request("GET", "workspace", 200)
        self.assertEqual({org["id"]: org["role"] for org in workspaces}, {operator_org: "operator", admin_org: "organization_admin"})
        self.assertFalse(next(org for org in workspaces if org["id"] == admin_org)["legacy_writes"])
        self.assertEqual(request("GET", f"models?organization_id={admin_org}", 200)[0]["billing_model_id"], admin_model)
        request("PATCH", f"models/{admin_model}?organization_id={admin_org}", 200, {"monthly_rate_amount": 43})
        original = self._snapshot()
        request("GET", f"models?organization_id={operator_org}", 403)
        request("POST", f"models?organization_id={operator_org}", 403, definition)
        request("PATCH", f"models/{self.model['billing_model_id']}?organization_id={admin_org}", 404, {"monthly_rate_amount": 1})
        request("POST", f"charge-generation/preview?organization_id={operator_org}", 400, self._input(admin_model))
        request("GET", "charge-generation/models", 400)
        request("GET", f"charge-generation/models?organization_id={operator_org}&organization_id=", 400)
        self.assertEqual(
            [row["billing_payer_id"] for row in request("GET", f"payers?organization_id={admin_org}", 200)],
            [admin_payer["billing_payer_id"]],
        )
        request("GET", f"payers?organization_id={operator_org}", 403)
        request("GET", f"payers?organization_id={admin_org}&organization_id={operator_org}", 400)
        request("GET", "payers", 400)
        request("GET", f"payers/{operator_payer['billing_payer_id']}/notes?organization_id={admin_org}", 404)
        request("GET", f"payers/{admin_payer['billing_payer_id']}/notes?organization_id={admin_org}", 200)
        request("GET", f"work-queue/events?organization_id={admin_org}", 200)
        request("GET", f"ledger/balances?organization_id={admin_org}", 200)
        request("POST", f"payers/{admin_payer['billing_payer_id']}/notes?organization_id={admin_org}", 403, {"note_text": "Must not save"})
        request("POST", f"payers/{operator_payer['billing_payer_id']}/notes", 400, {"note_text": "Must not fall back"})
        request("POST", f"ledger/matches?organization_id={admin_org}", 403, {"matched_amount": 1})
        self.assertEqual(self._snapshot(), original)
        self.assertEqual(service.list_payer_notes(admin_payer["billing_payer_id"], organization_id=admin_org), [])
        self.assertEqual(service.list_payer_notes(operator_payer["billing_payer_id"], organization_id=operator_org), [])
        operator_path = f"organization_id={operator_org}"
        data = self._input()
        preview = request("POST", f"charge-generation/preview?{operator_path}", 200, data)
        result = request("POST", f"charge-generation/confirm?{operator_path}", 201, {**data, "preview_token": preview["preview_token"]})
        self.assertEqual(result["charge_count"], 2)
        self.assertEqual(request("GET", f"models?organization_id={admin_org}", 200)[0]["monthly_rate_amount"], 43)

        with get_connection() as conn:
            conn.execute("UPDATE organization_memberships SET membership_status='inactive' WHERE user_id=? AND organization_id=?",
                         (user_id, admin_org))
        request("GET", f"models?organization_id={admin_org}", 403)
        request("GET", f"payers?organization_id={admin_org}", 403)
        request("GET", f"charge-generation/models?{operator_path}", 200)

    def test_financial_writes_are_rolled_back_if_ledger_step_fails(self) -> None:
        original = self._snapshot()
        service = self.services["billing_service"]
        organization_id = self.organization["organization_id"]
        data = self._input()
        token = service.preview_charge_generation(data, organization_id=organization_id)["preview_token"]
        ledger = self.services["billing_ledger_service"]
        record = ledger.record_charge_generation

        def fail_after_ledger(*args, **kwargs):
            record(*args, **kwargs)
            raise RuntimeError("synthetic ledger failure")

        with patch.object(ledger, "record_charge_generation", side_effect=fail_after_ledger):
            with self.assertRaisesRegex(RuntimeError, "synthetic ledger failure"):
                service.confirm_charge_generation(
                    {**data, "preview_token": token}, organization_id=organization_id, actor_user=self.admin, actor="test",
                )
        self.assertEqual(self._snapshot(), original)

    def test_stale_preview_and_concurrent_confirmation(self) -> None:
        headers = self._operator_headers()
        service = self.services["billing_service"]
        org_id = self.organization["organization_id"]
        model_id = self.model["billing_model_id"]
        data = self._input()
        stale = service.preview_charge_generation(data, organization_id=org_id)
        service.update_model(
            model_id, {"monthly_rate_amount": 60}, organization_id=org_id, actor_user=self.admin, actor="test",
        )
        before = self._snapshot()
        path = "/api/billing/charge-generation/confirm"
        response, _ = self._request("POST", path, json.dumps({**data, "preview_token": stale["preview_token"]}), headers)
        self.assertEqual(response.status, 409)
        self.assertEqual(self._snapshot(), before)

        fresh = service.preview_charge_generation(data, organization_id=org_id)
        body = json.dumps({**data, "preview_token": fresh["preview_token"]})
        start = threading.Barrier(2)

        def confirm():
            start.wait(timeout=5)
            return self._request("POST", path, body, headers)[0].status

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = [pool.submit(confirm) for _ in range(2)]
            self.assertCountEqual([future.result() for future in outcomes], [201, 409])
        after = self._snapshot()
        self.assertEqual(len(after["billing_charge_batches"]), 1)
        self.assertEqual(len(after["billing_charges"]), fresh["charge_count"])
        self.assertEqual(len(after["billing_payer_ledger_entries"]), fresh["charge_count"])


if __name__ == "__main__":
    unittest.main()
