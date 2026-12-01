from __future__ import annotations

from typing import Any
from uuid import uuid4

from app.db import get_connection, organization_identity_write
from app.domain.constants import (
    KNOWLEDGE_SYNC_CAPABILITY,
    KNOWLEDGE_UPLOAD_CAPABILITY,
    ORGANIZATION_ADMIN_ROLE,
    SYSTEM_OWNER_ROLE,
    default_capabilities_for_role,
)
from app.repositories.event_repository import EventRepository
from app.repositories.user_repository import UserRepository


class OwnershipError(ValueError):
    pass


class OwnershipForbidden(OwnershipError):
    pass


class OwnershipConflict(OwnershipError):
    pass


class OwnershipNotFound(OwnershipError):
    pass


def _ownership(organization_id: int) -> dict[str, Any] | None:
    with get_connection() as connection:
        row = connection.execute(
            "SELECT * FROM organization_ownership WHERE organization_id = ?", (organization_id,),
        ).fetchone()
    return dict(row) if row else None


def has_organization_owner(organization_id: int) -> bool:
    owner = _ownership(organization_id)
    if owner is None:
        return False
    members = OrganizationOwnershipService._members(organization_id, user_id=owner["owner_user_id"])
    return bool(members and members[0]["role"] == ORGANIZATION_ADMIN_ROLE)


def protect_owner_account(
    user_id: int, *, actor: dict | None, next_role: str, next_organization_id: int | None, active: bool,
) -> None:
    with get_connection() as connection:
        row = connection.execute(
            "SELECT organization_id FROM organization_ownership WHERE owner_user_id = ?", (user_id,),
        ).fetchone()
    if not row:
        return
    # Editing credentials or recovery identifiers could otherwise bypass ownership consent.
    if actor is not None and int(actor["user_id"]) != user_id:
        raise OwnershipForbidden("Tylko właściciel może zmieniać własne konto.")
    if next_role != ORGANIZATION_ADMIN_ROLE or not active or next_organization_id != row["organization_id"]:
        raise OwnershipForbidden("Najpierw zakończ przekazanie własności organizacji.")


class OrganizationOwnershipService:
    def __init__(self, users: UserRepository, events: EventRepository) -> None:
        self.users = users
        self.events = events

    def _actor(self, actor_user: dict) -> dict:
        actor = self.users.get_by_id(int(actor_user["user_id"]))
        if not actor or not actor["is_active"]:
            raise OwnershipForbidden("Wymagane aktywne konto.")
        return actor

    @staticmethod
    def _is_global(actor: dict) -> bool:
        return actor["role"] == SYSTEM_OWNER_ROLE and actor["organization_id"] is None

    @staticmethod
    def _organization(organization_id: int) -> dict:
        with get_connection() as connection:
            row = connection.execute(
                "SELECT organization_id, is_active FROM organizations WHERE organization_id = ?",
                (organization_id,),
            ).fetchone()
        if not row:
            raise OwnershipNotFound("Nie znaleziono organizacji.")
        return dict(row)

    @staticmethod
    def _members(organization_id: int, *, user_id: int | None = None) -> list[dict]:
        # Current organization access uses the primary membership and the matching users row.
        query = """
            SELECT u.user_id, u.display_name, u.role
            FROM users u JOIN organization_memberships m ON m.user_id = u.user_id
            WHERE u.organization_id = ? AND m.organization_id = u.organization_id
              AND u.is_active = 1 AND m.is_primary = 1 AND m.membership_status = 'active'
              AND u.role <> ? AND m.role = u.role
        """
        values: list[Any] = [organization_id, SYSTEM_OWNER_ROLE]
        if user_id is not None:
            query += " AND u.user_id = ?"
            values.append(user_id)
        query += " ORDER BY u.display_name, u.user_id"
        with get_connection() as connection:
            rows = connection.execute(query, values).fetchall()
        return [dict(row) for row in rows]

    def _member(self, organization_id: int, user_id: int) -> dict:
        members = self._members(organization_id, user_id=user_id)
        if members:
            return members[0]
        raise OwnershipNotFound("Nie znaleziono aktywnego członka tej organizacji.")

    def _audit(self, event: str, organization_id: int, actor: dict, **details: Any) -> None:
        self.events.log(
            event_type=event, organization_id=organization_id, invoice_id=None,
            source=None, status_before=None, status_after=None, decision_reason=None,
            actor=actor["login"], details={"actor_user_id": actor["user_id"], **details},
        )

    def invalidate_pending_recipient(self, user_id: int) -> None:
        with get_connection() as connection:
            connection.execute(
                """
                UPDATE organization_ownership SET pending_recipient_user_id = NULL, pending_transfer_id = NULL
                WHERE pending_recipient_user_id = ?
                """, (user_id,),
            )

    def _status(self, organization_id: int, actor: dict, organization: dict) -> dict:
        owner = _ownership(organization_id)
        actor_id = actor["user_id"]
        global_admin = self._is_global(actor)
        if not global_admin:
            self._member(organization_id, actor_id)
        owner_id = owner["owner_user_id"] if owner else None
        recipient = owner["pending_recipient_user_id"] if owner else None
        can_offer = bool(organization["is_active"] and actor_id == owner_id)
        can_assign = global_admin and owner is None
        candidates = self._members(organization_id) if can_offer or can_assign else []
        return {
            "owner_user_id": owner_id,
            "organization_active": bool(organization["is_active"]),
            "assignment_required": owner is None,
            "can_assign": can_assign,
            "can_activate": bool(global_admin and owner_id and not organization["is_active"]),
            "can_offer": can_offer,
            "candidates": [row for row in candidates if row["user_id"] != owner_id],
            "pending": (
                {
                    "transfer_id": owner["pending_transfer_id"], "recipient_user_id": recipient,
                    "can_accept": bool(organization["is_active"] and actor_id == recipient),
                    "can_cancel": actor_id == owner_id,
                }
                if recipient and actor_id in (recipient, owner_id) else None
            ),
        }

    def status(self, organization_id: int, actor_user: dict) -> dict:
        actor = self._actor(actor_user)
        if not self._is_global(actor) and actor["organization_id"] != organization_id:
            raise OwnershipNotFound("Nie znaleziono organizacji.")
        return self._status(organization_id, actor, self._organization(organization_id))

    def change(self, organization_id: int, actor_user: dict, action: str, payload: dict) -> dict:
        with organization_identity_write():
            actor = self._actor(actor_user)
            if not self._is_global(actor) and actor["organization_id"] != organization_id:
                raise OwnershipNotFound("Nie znaleziono organizacji.")
            organization = self._organization(organization_id)
            current = _ownership(organization_id)
            actor_id = actor["user_id"]
            if not isinstance(payload, dict):
                raise OwnershipError("Nieprawidłowe dane własności.")
            with get_connection() as connection:
                if action in ("assign", "offer"):
                    if action == "assign":
                        if not self._is_global(actor):
                            raise OwnershipForbidden("Tylko administrator systemu może przypisać brakującego właściciela.")
                        if current is not None:
                            raise OwnershipConflict("Organizacja ma już właściciela.")
                    elif current is None or current["owner_user_id"] != actor_id:
                        raise OwnershipForbidden("Tylko obecny właściciel może zaproponować przekazanie.")
                    if action == "offer":
                        if not organization["is_active"]:
                            raise OwnershipConflict("Organizacja jest nieaktywna.")
                        self._require_owner_member(organization_id, actor_id)
                    target_id = payload.get("recipient_user_id")
                    if set(payload) != {"recipient_user_id"} or type(target_id) is not int or not 0 < target_id < 2**63 or target_id == actor_id:
                        raise OwnershipError("Wybierz innego aktywnego członka organizacji.")
                    target = self._member(organization_id, target_id)
                    if action == "assign":
                        self._promote(target)
                        connection.execute(
                            "INSERT INTO organization_ownership (organization_id, owner_user_id) VALUES (?, ?)",
                            (organization_id, target_id),
                        )
                        self._audit("organization_owner_assigned", organization_id, actor, owner_user_id=target_id)
                    else:
                        transfer_id = uuid4().hex
                        connection.execute(
                            """
                            UPDATE organization_ownership SET pending_recipient_user_id = ?, pending_transfer_id = ?
                            WHERE organization_id = ?
                            """, (target_id, transfer_id, organization_id),
                        )
                        self._audit("organization_ownership_offered", organization_id, actor,
                                    transfer_id=transfer_id, owner_user_id=actor_id, recipient_user_id=target_id)
                elif action in ("accept", "cancel"):
                    transfer_id = payload.get("transfer_id")
                    if (
                        set(payload) != {"transfer_id"} or not isinstance(transfer_id, str)
                        or not current or not current["pending_transfer_id"] or current["pending_transfer_id"] != transfer_id
                    ):
                        raise OwnershipConflict("Nie ma już takiej oczekującej propozycji.")
                    old_owner = current["owner_user_id"]
                    recipient = current["pending_recipient_user_id"]
                    if actor_id != (recipient if action == "accept" else old_owner):
                        raise OwnershipForbidden("Nie możesz wykonać tej operacji.")
                    self._require_owner_member(organization_id, old_owner)
                    if action == "accept":
                        if not organization["is_active"]:
                            raise OwnershipConflict("Organizacja jest nieaktywna.")
                        self._promote(self._member(organization_id, recipient))
                    connection.execute(
                        """
                        UPDATE organization_ownership
                        SET owner_user_id = ?, pending_recipient_user_id = NULL, pending_transfer_id = NULL
                        WHERE organization_id = ?
                        """, (recipient if action == "accept" else old_owner, organization_id),
                    )
                    event = "organization_ownership_transferred" if action == "accept" else "organization_ownership_cancelled"
                    self._audit(event, organization_id, actor, transfer_id=transfer_id,
                                previous_owner_user_id=old_owner, recipient_user_id=recipient)
                else:
                    raise OwnershipNotFound("Nie znaleziono operacji.")
            return self._status(organization_id, actor, organization)

    def _require_owner_member(self, organization_id: int, owner_id: int) -> None:
        if self._member(organization_id, owner_id)["role"] != ORGANIZATION_ADMIN_ROLE:
            raise OwnershipConflict("Obecny właściciel nie ma aktywnej roli administratora.")

    def _promote(self, target: dict) -> None:
        if target["role"] != ORGANIZATION_ADMIN_ROLE:
            user_id = target["user_id"]
            stored = set(self.users.list_capabilities(user_id))
            capabilities = stored | set(default_capabilities_for_role(ORGANIZATION_ADMIN_ROLE))
            if KNOWLEDGE_UPLOAD_CAPABILITY not in stored:
                capabilities.difference_update({KNOWLEDGE_UPLOAD_CAPABILITY, KNOWLEDGE_SYNC_CAPABILITY})
            self.users.update(user_id, {"role": ORGANIZATION_ADMIN_ROLE})
            self.users.sync_primary_membership(user_id)
            self.users.replace_capabilities(user_id, sorted(capabilities))
