"""One-shot provisioning for an explicitly selected, already migrated database."""

from __future__ import annotations

import argparse
import getpass
import os
from pathlib import Path
import sys
import warnings


class ProvisioningInputError(Exception):
    pass


class ProvisioningParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        # Never echo unexpected arguments, which could contain a credential.
        raise ProvisioningInputError("Nieprawidłowe argumenty. Użyj --help.")


def _validate_database_selection() -> None:
    engine = os.environ.get("INVOICE_DB_ENGINE", "").strip().lower()
    dsn = any(os.environ.get(key, "").strip() for key in ("INVOICE_DATABASE_URL", "DATABASE_URL"))
    if engine in {"postgres", "postgresql"} and dsn:
        return
    if engine == "sqlite" and not dsn:
        path = Path(os.environ.get("INVOICE_SQLITE_PATH", "").strip())
        if path.is_absolute() and path.is_file():
            return
    raise ProvisioningInputError("Jawnie wskaż istniejącą bazę SQLite lub skonfigurowaną bazę PostgreSQL.")


def _read_password() -> str:
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise ProvisioningInputError("Wymagany jest terminal z ukrytym wprowadzaniem hasła.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("Hasło pierwszego właściciela systemu: ")
            confirmation = getpass.getpass("Powtórz hasło: ")
    except (getpass.GetPassWarning, EOFError, KeyboardInterrupt) as error:
        raise ProvisioningInputError("Bezpieczne wprowadzenie hasła przerwane.") from error
    if password != confirmation:
        raise ProvisioningInputError("Hasła nie są identyczne.")
    return password


def main(argv: list[str] | None = None) -> int:
    parser = ProvisioningParser(
        description="Utwórz pierwszego właściciela systemu w pustej bazie CASI.", allow_abbrev=False,
    )
    parser.add_argument("--apply", action="store_true", required=True, help="Jawnie zatwierdź jednorazowe utworzenie konta.")
    parser.add_argument("--login", required=True)
    try:
        args = parser.parse_args(argv)
        if not args.login.strip():
            raise ProvisioningInputError("Login jest wymagany.")
        _validate_database_selection()
        os.environ["INVOICE_LOAD_LOCAL_ENV"] = "0"

        from app.db import database_schema_status_read_only
        from app.repositories.event_repository import EventRepository
        from app.repositories.organization_repository import OrganizationRepository
        from app.repositories.session_repository import SessionRepository
        from app.repositories.user_repository import UserRepository
        from app.services.auth_service import AuthService, FirstSystemOwnerRefused
        from app.services.organization_service import OrganizationService

        if not database_schema_status_read_only()["ready"]:
            raise ProvisioningInputError("Schemat nie jest gotowy. Najpierw wykonaj osobną migrację.")
        events = EventRepository()
        organizations = OrganizationRepository()
        users = UserRepository()
        auth = AuthService(
            users, SessionRepository(), events, organizations, OrganizationService(organizations, events, users),
        )
        password = _read_password()
        try:
            auth.provision_first_system_owner(args.login, password)
        except FirstSystemOwnerRefused as error:
            raise ProvisioningInputError(str(error)) from error
    except ProvisioningInputError as error:
        print(str(error), file=sys.stderr)
        return 1
    except Exception:
        # Configuration, database errors and failures must never expose connection strings or secrets.
        print("Nie udało się utworzyć pierwszego właściciela systemu.", file=sys.stderr)
        return 1
    print("Utworzono pierwszego właściciela systemu.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
