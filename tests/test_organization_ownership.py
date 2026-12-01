from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import threading
import unittest
from unittest.mock import patch

from app.api.http_server import create_server
from app.bootstrap import build_services
from app.db import database_schema_status_read_only, get_connection, initialize_database, reset_database


class OrganizationOwnershipMigrationTests(unittest.TestCase):
    def setUp(self):
        reset_database()
        self.services = build_services()
        self.auth = self.services["auth_service"]
        self.system = self.auth.ensure_default_admin()

    def member(self, org, login, role="operator", active=True):
        user = self.auth.create_user(
            {"organization_id": org, "login": login, "password": "Synthetic123!", "role": role, "is_active": active},
            self.system["login"], self.system["user_id"], self.system,
        )
        return user["user_id"]

    @staticmethod
    def snapshot(*tables):
        with get_connection() as connection:
            return {
                table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()]
                for table in tables
            }

    def test_v1_to_v2_preserves_existing_memberships_and_backfills_missing_membership(self):
        legacy = self.services["organization_service"].create_organization(
            {"name": "Legacy memberships", "is_active": True}, self.system, self.system["login"],
        )["organization_id"]
        existing = self.member(legacy, "existing-member", "organization_admin")
        inactive = self.member(legacy, "inactive-member", active=False)
        missing = self.member(legacy, "missing-member", active=False)
        with get_connection() as connection:
            connection.execute(
                "UPDATE organization_memberships SET granted_at = ?, updated_at = ? WHERE user_id IN (?, ?)",
                ("2020-01-02T03:04:05", "2021-06-07T08:09:10", existing, inactive),
            )
            connection.execute("DELETE FROM organization_memberships WHERE user_id = ?", (missing,))
            connection.execute("DROP TABLE organization_ownership")
            connection.execute("UPDATE casi_schema_metadata SET schema_value='1' WHERE schema_key='schema_version'")
        before = self.snapshot("organization_memberships")["organization_memberships"]

        initialize_database()
        self.assertEqual(database_schema_status_read_only()["actual_version"], "2")
        with get_connection() as connection:
            backfilled, = connection.execute(
                "SELECT * FROM organization_memberships WHERE user_id = ?", (missing,),
            ).fetchall()
        self.assertEqual((backfilled["organization_id"], backfilled["role"], backfilled["membership_status"],
                          backfilled["is_primary"]), (legacy, "operator", "inactive", 1))
        after = self.snapshot("organization_memberships", "organization_ownership")
        self.assertEqual(after["organization_memberships"], sorted([*before, tuple(backfilled)]))
        self.assertEqual(after["organization_ownership"], [])

        initialize_database()
        self.assertEqual(self.snapshot("organization_memberships", "organization_ownership"), after)



class OrganizationOwnershipTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_database()
        self.services = build_services()
        self.auth = self.services["auth_service"]
        self.system = self.auth.ensure_default_admin()
        self.server = create_server("127.0.0.1", 0, self.services)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.thread.join, 5)
        self.addCleanup(self.server.shutdown)
        self.system_cookie = self.login(self.system["login"], "Admin1234")

    def request(self, method, path, cookie=None, payload=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=8)
        try:
            headers = {"Content-Type": "application/json"}
            if cookie:
                headers["Cookie"] = cookie
            connection.request(method, path, None if payload is None else json.dumps(payload), headers)
            response = connection.getresponse()
            data = json.loads(response.read())
            return response.status, data, response.getheader("Set-Cookie")
        finally:
            connection.close()

    def login(self, login, password="Synthetic123!"):
        status, body, cookie = self.request("POST", "/api/session/login", payload={"login": login, "password": password})
        self.assertEqual(status, 200, body)
        return cookie.split(";", 1)[0]

    def provision(self, slug):
        status, body, _ = self.request("POST", "/api/organizations", self.system_cookie, {
            "name": slug, "initial_admin": {"login": f"{slug}-owner", "password": "Synthetic123!"},
        })
        self.assertEqual(status, 201, body)
        return body["organization_id"], body["owner_user_id"], self.login(f"{slug}-owner")

    def member(self, org, login, role="operator", active=True):
        status, body, _ = self.request("POST", "/api/users", self.system_cookie, {
            "organization_id": org, "login": login, "password": "Synthetic123!", "role": role, "is_active": active,
        })
        self.assertEqual(status, 201, body)
        return body["user_id"], self.login(login) if active else None

    @staticmethod
    def snapshot():
        with get_connection() as connection:
            return {
                table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()]
                for table in ("organizations", "users", "organization_memberships", "organization_ownership", "event_logs")
            }

    @staticmethod
    def path(org, action=None):
        return f"/api/organizations/{org}/ownership" + (f"/{action}" if action else "")

    def test_provisioning_requires_first_admin_and_is_atomic(self):
        before = self.snapshot()
        denied, _, _ = self.request("POST", "/api/organizations", self.system_cookie, {"name": "No owner"})
        self.assertEqual(denied, 400)
        invalid, _, _ = self.request("POST", "/api/organizations", self.system_cookie, {
            "name": "Duplicate login", "initial_admin": {"login": self.system["login"], "password": "Synthetic123!"},
        })
        self.assertEqual(invalid, 400)
        self.assertEqual(self.snapshot(), before)

        org, owner, cookie = self.provision("First")
        status, state, _ = self.request("GET", self.path(org), cookie)
        self.assertEqual(status, 200)
        self.assertEqual(state["owner_user_id"], owner)
        self.assertTrue(state["can_offer"])
        account = self.auth.user_repository.get_by_id(owner)
        self.assertEqual((account["role"], account["organization_id"], account["is_active"]), ("organization_admin", org, 1))
        membership, = self.auth.user_repository.list_memberships(owner)
        self.assertEqual((membership["organization_id"], membership["role"], membership["membership_status"]),
                         (org, "organization_admin", "active"))
        self.assertNotEqual(owner, self.system["user_id"])
        extra, _ = self.member(org, "extra-admin", "organization_admin")
        self.assertNotEqual(extra, owner)
        self.assertEqual(self.request("GET", self.path(org), cookie)[1]["owner_user_id"], owner)

    def test_owners_cannot_be_demoted_deactivated_moved_or_impersonated(self):
        org, owner, owner_cookie = self.provision("Protected")
        _, admin_cookie = self.member(org, "additional", "organization_admin")
        other, _, _ = self.provision("Other")
        before = self.snapshot()
        for actor in (owner_cookie, admin_cookie, self.system_cookie):
            for body in ({"role": "operator"}, {"is_active": False}, {"organization_id": other}, {"organization_id": None}):
                # Non-global callers cannot move/remove an account by changing organization_id.
                code, _, _ = self.request("PATCH", f"/api/users/{owner}", actor, body)
                self.assertEqual(code, 403, (actor == owner_cookie, body))
        for body in ({"password": "Replacement123!"}, {"telegram_user_id": "123456"}, {"role": "organization_admin"}):
            code, _, _ = self.request("PATCH", f"/api/users/{owner}", admin_cookie, body)
            self.assertEqual(code, 403)
        code, _, _ = self.request("POST", self.path(org, "offer"), admin_cookie, {"recipient_user_id": owner})
        self.assertEqual(code, 403)
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.request("GET", "/api/session/current", owner_cookie)[0], 200)
        self.assertEqual(self.request("DELETE", f"/api/users/{owner}", admin_cookie)[0], 404)

    def test_transfer_requires_recipient_consent_and_serializes_acceptance(self):
        org, old_owner, owner_cookie = self.provision("Transfer")
        recipient, recipient_cookie = self.member(org, "incoming")
        outsider, outsider_cookie = self.member(org, "unrelated", "organization_admin")
        path = self.path(org)
        offered, preview, _ = self.request("POST", f"{path}/offer", owner_cookie, {"recipient_user_id": recipient})
        self.assertEqual(offered, 200, preview)
        self.assertEqual(preview["owner_user_id"], old_owner)
        self.assertEqual(self.auth.user_repository.get_by_id(recipient)["role"], "operator")
        incoming = self.request("GET", path, recipient_cookie)[1]
        self.assertTrue(incoming["pending"]["can_accept"])
        self.assertIsNone(self.request("GET", path, outsider_cookie)[1]["pending"])
        accept_body = {"transfer_id": incoming["pending"]["transfer_id"]}
        self.assertEqual(self.request("POST", f"{path}/accept", outsider_cookie, accept_body)[0], 403)
        self.assertEqual(self.request("PATCH", f"/api/users/{old_owner}", owner_cookie, {"role": "operator"})[0], 403)
        gate = threading.Barrier(2)

        def attempt():
            gate.wait(timeout=5)
            return self.request("POST", f"{path}/accept", recipient_cookie, accept_body)[0]

        with ThreadPoolExecutor(max_workers=2) as executor:
            attempts = [executor.submit(attempt) for _ in range(2)]
            self.assertCountEqual([future.result() for future in attempts], [200, 409])
        status = self.request("GET", path, recipient_cookie)[1]
        self.assertEqual(status["owner_user_id"], recipient)
        self.assertIsNone(status["pending"])
        session = self.request("GET", "/api/session/current", recipient_cookie)[1]
        self.assertEqual(session["role"], "organization_admin")
        self.assertIn("billing.models.manage", session["capabilities"])
        self.assertEqual(self.auth.user_repository.list_memberships(recipient)[0]["role"], "organization_admin")
        self.assertEqual(self.request("PATCH", f"/api/users/{old_owner}", owner_cookie, {"role": "operator"})[0], 200)
        audit = self.services["event_repository"].list_logs(organization_id=org)
        self.assertEqual(sum(row["event_type"] == "organization_ownership_transferred" for row in audit), 1)

    def test_cross_org_and_inactive_recipient_do_not_change_ownership(self):
        org, owner, cookie = self.provision("Origin")
        other, other_owner, other_cookie = self.provision("Outside")
        inactive, _ = self.member(org, "inactive", active=False)
        recipient, recipient_cookie = self.member(org, "recipient")
        self.assertEqual(self.request("GET", self.path(org), other_cookie)[0], 404)
        for target in (other_owner, inactive):
            self.assertEqual(self.request("POST", self.path(org, "offer"), cookie, {"recipient_user_id": target})[0], 404)
        offer = self.request("POST", self.path(org, "offer"), cookie, {"recipient_user_id": recipient})[1]["pending"]
        self.assertEqual(
            self.request("POST", self.path(org, "accept"), other_cookie, {"transfer_id": offer["transfer_id"]})[0], 404,
        )
        self.assertEqual(self.request("PATCH", f"/api/users/{recipient}", self.system_cookie, {"organization_id": other})[0], 200)
        self.assertEqual(
            self.request("POST", self.path(org, "accept"), recipient_cookie, {"transfer_id": offer["transfer_id"]})[0], 404,
        )
        self.assertEqual(self.request("GET", self.path(org), cookie)[1]["owner_user_id"], owner)
        self.assertEqual(self.request("GET", self.path(other), other_cookie)[1]["owner_user_id"], other_owner)
        self.assertEqual(self.auth.user_repository.get_by_id(recipient)["role"], "operator")

    def test_bootstrap_default_requires_assignment_before_activation_and_recipient_reset_cancels_offer(self):
        default = self.services["organization_repository"].ensure_default_organization()
        org = default["organization_id"]
        self.assertFalse(default["is_active"])
        self.assertEqual(self.request("PATCH", f"/api/organizations/{org}", self.system_cookie, {"is_active": True})[0], 400)
        first, first_cookie = self.member(org, "staged-owner")
        self.assertTrue(self.request("GET", self.path(org), self.system_cookie)[1]["assignment_required"])
        self.assertEqual(self.request("POST", self.path(org, "assign"), self.system_cookie, {"recipient_user_id": first})[0], 200)
        self.assertEqual(self.request("PATCH", f"/api/organizations/{org}", self.system_cookie, {"is_active": True})[0], 200)
        target, _ = self.member(org, "reset-recipient")
        _, admin_cookie = self.member(org, "reset-admin", "organization_admin")
        offered = self.request("POST", self.path(org, "offer"), first_cookie, {"recipient_user_id": target})[1]["pending"]
        self.assertEqual(self.request("PATCH", f"/api/users/{target}", admin_cookie, {"password": "ResetSynthetic123!"})[0], 200)
        target_cookie = self.login("reset-recipient", "ResetSynthetic123!")
        self.assertIsNone(self.request("GET", self.path(org), target_cookie)[1]["pending"])
        self.assertEqual(self.request("POST", self.path(org, "accept"), target_cookie, {"transfer_id": offered["transfer_id"]})[0], 409)
        self.assertEqual(self.request("GET", self.path(org), first_cookie)[1]["owner_user_id"], first)

    def test_additive_migration_leaves_legacy_owner_unknown_then_explicit_assignment_persists(self):
        legacy = self.services["organization_service"].create_organization(
            {"name": "Legacy", "is_active": True}, self.system, self.system["login"],
        )["organization_id"]
        first, _ = self.member(legacy, "legacy-first", "organization_admin")
        second, _ = self.member(legacy, "legacy-choice", "organization_admin")
        with get_connection() as connection:
            connection.execute("DROP TABLE organization_ownership")
            connection.execute("UPDATE casi_schema_metadata SET schema_value='1' WHERE schema_key='schema_version'")
        self.assertFalse(database_schema_status_read_only()["ready"])
        initialize_database()
        self.assertTrue(database_schema_status_read_only()["ready"])
        state = self.request("GET", self.path(legacy), self.system_cookie)[1]
        self.assertTrue(state["assignment_required"])
        self.assertTrue(state["organization_active"])
        self.assertEqual({entry["user_id"] for entry in state["candidates"]}, {first, second})
        self.assertEqual(self.request("POST", self.path(legacy, "assign"), self.system_cookie, {"recipient_user_id": second})[0], 200)
        initialize_database()
        self.assertEqual(self.request("GET", self.path(legacy), self.system_cookie)[1]["owner_user_id"], second)
        self.assertEqual(self.request("POST", self.path(legacy, "assign"), self.system_cookie, {"recipient_user_id": first})[0], 409)
        with get_connection() as connection:
            self.assertEqual(connection.execute("PRAGMA quick_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_failed_transfer_audit_rolls_back_promotion_membership_and_owner(self):
        org, owner, owner_cookie = self.provision("Atomic")
        recipient, _ = self.member(org, "atomic-recipient")
        offered = self.request("POST", self.path(org, "offer"), owner_cookie, {"recipient_user_id": recipient})[1]
        before = self.snapshot()
        with patch.object(self.services["event_repository"], "log", side_effect=RuntimeError("synthetic audit failure")):
            with self.assertRaisesRegex(RuntimeError, "synthetic audit failure"):
                self.auth.organization_ownership.change(
                    org, {"user_id": recipient}, "accept", {"transfer_id": offered["pending"]["transfer_id"]},
                )
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.request("GET", self.path(org), owner_cookie)[1]["owner_user_id"], owner)

    def test_billing_owner_manages_models_operator_keeps_generation_only(self):
        org, owner, owner_cookie = self.provision("Billing")
        _, operator_cookie = self.member(org, "billing-operator")
        definition = {"name": "Model", "school_year": "2026/2027", "settlement_mode": "monthly", "monthly_rate_amount": 30}
        status, model, _ = self.request("POST", "/api/billing/models", owner_cookie, definition)
        self.assertEqual(status, 201, model)
        model_id = model["billing_model_id"]
        self.assertEqual(self.request("PATCH", f"/api/billing/models/{model_id}", owner_cookie, {"monthly_rate_amount": 35})[0], 200)
        self.assertEqual(self.request("POST", "/api/billing/models", operator_cookie, definition)[0], 403)
        self.assertEqual(self.request("PATCH", f"/api/billing/models/{model_id}", operator_cookie, {"monthly_rate_amount": 1})[0], 403)
        service = self.services["billing_service"]
        owner_row = self.auth.user_repository.get_by_id(owner)
        scope = {"actor_user": owner_row, "actor": "fixture", "organization_id": org}
        payer = service.create_payer({"display_name": "Płatnik testowy", "contact_phone": "500500500"}, **scope)
        service.create_student({"full_name": "Uczeń testowy", "billing_model_id": model_id,
                                "billing_payer_id": payer["billing_payer_id"]}, **scope)
        self.assertEqual(self.request("GET", "/api/billing/models", operator_cookie)[0], 403)
        self.assertEqual(self.request("GET", "/api/billing/charge-generation/models", operator_cookie)[0], 200)
        payload = {"billing_model_id": model_id, "period_label": "2026-12", "due_date": "2026-12-31", "lesson_count": 4}
        status, preview, _ = self.request("POST", "/api/billing/charge-generation/preview", operator_cookie, payload)
        self.assertEqual(status, 200, preview)
        result_code, result, _ = self.request(
            "POST", "/api/billing/charge-generation/confirm", operator_cookie,
            {**payload, "preview_token": preview["preview_token"]},
        )
        self.assertEqual(result_code, 201, result)
        self.assertEqual(result["charge_count"], 1)
        self.assertEqual(self.request("GET", f"/api/billing/charge-generation/result?billing_model_id={model_id}&period_label=2026-12",
                                      operator_cookie)[1], result)
