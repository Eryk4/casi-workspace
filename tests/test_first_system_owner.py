from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import os
from pathlib import Path
import tempfile
from threading import Barrier
import unittest
from unittest.mock import patch
import warnings

from app.cli import provision_system_owner as cli
from app.db import get_read_only_connection, initialize_database
from app.repositories.event_repository import EventRepository
from app.repositories.organization_repository import OrganizationRepository
from app.repositories.session_repository import SessionRepository
from app.repositories.user_repository import UserRepository
from app.services.auth_service import AuthError, AuthService, FirstSystemOwnerRefused
from app.services.organization_service import OrganizationService


class FirstSystemOwnerTests(unittest.TestCase):
    PASSWORD = "Synthetic-test-only-123!"
    OTHER_PASSWORD = "Different-test-only-456!"

    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(temporary).resolve() / "isolated.sqlite3"
        self.enterContext(patch.dict(os.environ, {
            "INVOICE_DB_ENGINE": "sqlite", "INVOICE_SQLITE_PATH": str(self.path),
        }, clear=True))
        self.enterContext(patch("app.db.DB_ENGINE", "sqlite"))
        self.enterContext(patch("app.db.SQLITE_DB_PATH", self.path))
        self.enterContext(patch("app.config.DB_ENGINE", "sqlite"))
        self.enterContext(patch("app.config.SQLITE_DB_PATH", self.path))
        events, organizations, users = EventRepository(), OrganizationRepository(), UserRepository()
        self.events = events
        self.auth = AuthService(
            users, SessionRepository(), events, organizations, OrganizationService(organizations, events, users),
        )

    def run_cli(self, args=("--apply", "--login", "first-owner"), password=PASSWORD):
        output = StringIO()
        with (
            redirect_stdout(output), redirect_stderr(output),
            patch.object(cli, "_read_password", return_value=password) as prompt,
        ):
            result = cli.main(list(args))
        self.assertNotIn(password, output.getvalue())
        return result, output.getvalue(), prompt.call_count

    def read_rows(self):
        with get_read_only_connection() as connection:
            return {
                table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY 1")]
                for table in ("users", "event_logs", "user_sessions", "organizations", "organization_memberships")
            }

    def test_create_once_and_never_change_existing_password_or_audit(self):
        initialize_database()
        self.assertEqual(self.run_cli()[0], 0)
        saved = self.read_rows()
        self.assertEqual(len(saved["users"]), 1)
        self.assertEqual(len(saved["event_logs"]), 1)
        self.assertIn("user_created", saved["event_logs"][0])
        self.assertIn("first-system-owner-provisioning", saved["event_logs"][0])
        self.assertFalse(any(saved[table] for table in ("user_sessions", "organizations", "organization_memberships")))
        self.assertNotIn(self.PASSWORD, str(saved))
        self.assertEqual(self.run_cli(password=self.OTHER_PASSWORD)[0], 1)
        self.assertEqual(self.read_rows(), saved)
        with self.assertRaises(AuthError):
            self.auth.login("first-owner", self.OTHER_PASSWORD, None, None)
        user, _ = self.auth.login("first-owner", self.PASSWORD, None, None)
        self.assertEqual(user["role"], "system_owner")
        self.assertIsNone(user["organization_id"])

    def test_concurrent_provisioning_has_one_winner_and_one_audit(self):
        initialize_database()
        barrier = Barrier(2, timeout=5)

        def try_provision(login):
            barrier.wait()
            try:
                self.auth.provision_first_system_owner(login, self.PASSWORD)
            except FirstSystemOwnerRefused:
                return "refused"
            return "created"

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(try_provision, ("owner-a", "owner-b")), ["created", "refused"])
        rows = self.read_rows()
        self.assertEqual((len(rows["users"]), len(rows["event_logs"])), (1, 1))

    def test_audit_failure_rolls_back_creation_and_redacts_error(self):
        initialize_database()
        before = self.read_rows()
        with patch.object(EventRepository, "log", side_effect=RuntimeError(self.PASSWORD)):
            self.assertEqual(self.run_cli()[0], 1)
        self.assertEqual(self.read_rows(), before)

    def test_missing_database_or_schema_does_not_prompt_or_write(self):
        self.assertEqual(self.run_cli()[::2], (1, 0))
        self.assertFalse(self.path.exists())
        self.path.touch()
        self.assertEqual(self.run_cli()[::2], (1, 0))
        self.assertEqual(self.path.stat().st_size, 0)

    def test_explicit_intent_and_valid_configuration_are_required(self):
        initialize_database()
        before = self.read_rows()
        for args in (("--login", "first-owner"), ("--app", "--login", "first-owner"),
                     ("--apply", "--login", "owner", "--password", self.PASSWORD)):
            self.assertEqual(self.run_cli(args)[::2], (1, 0))
        with patch.dict(os.environ, {"INVOICE_DB_ENGINE": "postgres"}):
            self.assertEqual(self.run_cli()[::2], (1, 0))
        with patch.dict(os.environ, {"INVOICE_SQLITE_PATH": "relative.sqlite3"}):
            self.assertEqual(self.run_cli()[::2], (1, 0))
        self.assertEqual(self.run_cli(password="short")[0], 1)
        self.assertEqual(self.read_rows(), before)

    def test_hidden_input_fails_without_tty_or_when_getpass_would_echo(self):
        with patch.object(cli.sys.stdin, "isatty", return_value=False), patch.object(cli.getpass, "getpass") as prompt:
            with self.assertRaises(cli.ProvisioningInputError):
                cli._read_password()
            prompt.assert_not_called()

        def insecure_fallback(*_):
            warnings.warn("unhidden fallback", cli.getpass.GetPassWarning)
            self.fail("Warning must stop execution before unhidden input")

        with (
            patch.object(cli.sys.stdin, "isatty", return_value=True),
            patch.object(cli.sys.stderr, "isatty", return_value=True),
            patch.object(cli.getpass, "getpass", side_effect=insecure_fallback),
        ):
            with self.assertRaises(cli.ProvisioningInputError):
                cli._read_password()


if __name__ == "__main__":
    unittest.main()
