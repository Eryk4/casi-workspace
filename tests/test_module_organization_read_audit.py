from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import quote

from app.db import get_connection
from tests.http_server_support import HttpServerTestCase


class ModuleOrganizationReadAuditTests(HttpServerTestCase):
    def test_primary_organization_lists_and_details_do_not_disclose_other_organization(self):
        auth = self.services["auth_service"]
        system = next(user for user in auth.list_users() if user["is_global_admin"] and user["login"] == "admin")
        organizations = self.services["organization_service"]
        fixtures = []
        for label in ("audit-a", "audit-b"):
            org = organizations.create_organization(
                {"name": label, "slug": label, "is_active": True, "enabled_modules": ["manager_assistant"]},
                actor_user=system, actor_login="fixture",
            )["organization_id"]
            user = auth.create_user(
                {"login": label, "password": "SyntheticAudit123!", "role": "organization_admin", "organization_id": org},
                "fixture", system["user_id"], system,
            )
            markers = {kind: f"{label}-{kind}-marker" for kind in ("invoice", "document", "task", "work")}
            invoice_id = self.services["invoice_repository"].create({
                "organization_id": org, "incoming_date": "2026-11-20", "source": "manual",
                "file_name": f"{markers['invoice']}.pdf", "status": "nowa", "invoice_hash": markers["invoice"],
            })
            file_bytes = markers["document"].encode()
            artifact = self.services["storage_service"].save_binary(
                "knowledge", Path(label, f"{markers['document']}.txt"), file_bytes,
            )
            document_id = self.services["knowledge_repository"].create({
                "organization_id": org, "title": markers["document"], "file_name": "Zażółć plik.txt",
                "mime_type": "text/plain", "file_link": artifact.public_link, "file_storage_key": artifact.storage_key,
                "content_hash": markers["document"], "processing_status": "ready", "created_by_user_id": user["user_id"],
            })
            task_id = self.services["task_service"].create_task(
                {"title": markers["task"], "visibility_scope": "organizacja"},
                actor_user=user, actor=label, organization_id=org,
            )["task_id"]
            private_task_id = self.services["task_service"].create_task(
                {"title": f"{label}-private-task-marker"}, actor_user=user, actor=label, organization_id=org,
            )["task_id"]
            work_id = self.services["work_item_service"].create_work_item(
                {"title": markers["work"]}, actor_user=user, actor=label, organization_id=org,
            )["work_item_id"]
            fixtures.append({"organization": org, "user_id": user["user_id"],
                             "ids": {"invoice": invoice_id, "document": document_id, "task": task_id, "work": work_id},
                             "private_task_id": private_task_id, "markers": markers,
                             "cookie": self._login(label, "SyntheticAudit123!")})

        a, b = fixtures
        snapshot_before = self._counts()
        routes = (("invoice", "/api/invoices"), ("document", "/api/knowledge/documents"),
                  ("task", "/api/tasks"), ("work", "/api/work-items"))
        for own, other in ((a, b), (b, a)):
            headers = {"Cookie": own["cookie"]}
            for kind, route in routes:
                scope = own["organization"]
                own_id, other_id = own["ids"][kind], other["ids"][kind]
                own_marker, other_marker = own["markers"][kind].encode(), other["markers"][kind].encode()
                with self.subTest(kind=kind, own=own["organization"]):
                    response, body = self._request("GET", f"{route}?organization_id={other['organization']}", headers=headers)
                    self.assertEqual(response.status, 403, body)
                    self.assertNotIn(other_marker, body)
                    for path in (route, f"{route}/{own_id}"):
                        response, body = self._request("GET", f"{path}?organization_id={scope}", headers=headers)
                        self.assertEqual(response.status, 200, body)
                        self.assertIn(own_marker, body)
                        self.assertNotIn(other_marker, body)
                    response, body = self._request("GET", f"{route}/{other_id}?organization_id={scope}", headers=headers)
                    self.assertEqual(response.status, 404, body)
                    self.assertNotIn(other_marker, body)
                    suffix = {"invoice": "/preview", "document": "/preview-file"}.get(kind)
                    if suffix:
                        res, body = self._request("GET", f"{route}/{own_id}{suffix}", headers=headers)
                        self.assertEqual(res.status, 200, body)
                        res, body = self._request("GET", f"{route}/{other_id}{suffix}?organization_id={scope}", headers=headers)
                        self.assertEqual(res.status, 404, body)
                        self.assertNotIn(other_marker, body)
        self.assertEqual(self._counts(), snapshot_before)

        with get_connection() as connection:
            connection.execute(
                """INSERT INTO organization_memberships
                   (user_id,organization_id,role,membership_status,is_primary,granted_at,updated_at)
                   VALUES (?,?,'operator','active',0,'test','test')""", (a["user_id"], b["organization"]),
            )
        headers = {"Cookie": a["cookie"], "Content-Type": "application/json"}
        scope_a, scope_b = a["organization"], b["organization"]
        response, payload = self._request("GET", "/api/workspace/organizations", headers=headers)
        self.assertEqual(response.status, 200, payload)
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        memberships = {org["id"]: org for org in json.loads(payload)}
        self.assertEqual(memberships[scope_a]["role"], "organization_admin")
        self.assertEqual(memberships[scope_b]["role"], "operator")
        self.assertFalse(memberships[scope_b]["legacy_writes"])
        self.assertNotIn("knowledge.manage", memberships[scope_b]["capabilities"])

        snapshot_before = self._counts()
        for kind, route in routes:
            with self.subTest(secondary=kind):
                response, body = self._request("GET", route, headers=headers)
                self.assertEqual(response.status, 400, body)
                for own, other in ((a, b), (b, a)):
                    scope = own["organization"]
                    response, body = self._request("GET", f"{route}?organization_id={scope}", headers=headers)
                    self.assertEqual(response.status, 200, body)
                    self.assertIn(own["markers"][kind].encode(), body)
                    self.assertNotIn(other["markers"][kind].encode(), body)
                    response, body = self._request("GET", f"{route}/{other['ids'][kind]}?organization_id={scope}", headers=headers)
                    self.assertEqual(response.status, 404, body)
        response, body = self._request("GET", f"/api/tasks/{b['private_task_id']}?organization_id={scope_b}", headers=headers)
        self.assertEqual(response.status, 404, body)
        for path in (f"/api/invoices/{b['ids']['invoice']}/comments", "/api/tasks", "/api/knowledge/documents",
                     f"/api/work-items/{b['ids']['work']}/close"):
            for query, code in ((f"?organization_id={scope_b}", 403), ("", 400)):
                response, body = self._request("POST", path + query, body="{}", headers=headers)
                self.assertEqual(response.status, code, body)
        self.assertEqual(self._counts(), snapshot_before)

        doc_path = f"/api/knowledge/documents/{b['ids']['document']}"
        for suffix in ("preview-file", "download"):
            response, body = self._request("GET", f"{doc_path}/{suffix}?organization_id={scope_a}", headers=headers)
            self.assertEqual(response.status, 404, body)
            response, body = self._request("GET", f"{doc_path}/{suffix}?organization_id={scope_b}", headers=headers)
            self.assertEqual(response.status, 200, body)
            self.assertEqual(body, b["markers"]["document"].encode())
            self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")
            if suffix == "download":
                self.assertIn("filename*=UTF-8''" + quote("Zażółć plik.txt", safe=""), response.getheader("Content-Disposition"))

        with get_connection() as connection:
            connection.execute(
                "UPDATE organization_memberships SET membership_status='inactive' WHERE user_id=? AND organization_id=?",
                (a["user_id"], scope_b),
            )
        for _, route in routes:
            response, body = self._request("GET", f"{route}?organization_id={scope_b}", headers=headers)
            self.assertEqual(response.status, 403, body)

    @staticmethod
    def _counts():
        with get_connection() as connection:
            return tuple(connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                         for table in ("invoices", "knowledge_documents", "tasks", "work_items", "event_logs"))
