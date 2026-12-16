"use client";

import { useActionState } from "react";
import { FormButton } from "@/components/form/button";
import { ConfirmFormAction, SaveNote } from "./settings-controls";
import {
  changeLocationMemberRoleAction,
  inviteLocationMemberAction,
  removeLocationMemberAction,
  renameLocationAction,
  type LocationFormState,
} from "./substo-location-actions";

function Feedback({ state }: { state: LocationFormState }) {
  return <SaveNote error={state.error} saved={Boolean(state.message)} savedText={state.message} />;
}

export function InviteMemberForm({ locationId }: { locationId: string }) {
  const [state, action, pending] = useActionState(inviteLocationMemberAction, {});
  return (
    <form action={action} style={{ display: "grid", gap: "0.75rem" }}>
      <input type="hidden" name="locationId" value={locationId} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <label className="fm-sr" htmlFor="invite-email">Email address</label>
        <input id="invite-email" name="email" type="email" required maxLength={254} placeholder="name@example.com" autoComplete="off" className="fm-field" style={{ flex: "1 1 14rem" }} />
        <label className="fm-sr" htmlFor="invite-role">Role</label>
        <select id="invite-role" name="role" defaultValue="MEMBER" className="fm-field">
          <option value="MEMBER">Member</option>
          <option value="ADMIN">Admin</option>
        </select>
        <FormButton type="submit" variant="primary" loading={pending}>{pending ? "Inviting…" : "Send invitation"}</FormButton>
      </div>
      <Feedback state={state} />
    </form>
  );
}

export function MemberRoleForm({ locationId, userId, role, disabled }: { locationId: string; userId: string; role: "ADMIN" | "MEMBER"; disabled: boolean }) {
  const [state, action, pending] = useActionState(changeLocationMemberRoleAction, {});
  return (
    <form action={action} style={{ display: "grid", gap: "0.25rem", justifyItems: "end" }}>
      <input type="hidden" name="locationId" value={locationId} />
      <input type="hidden" name="userId" value={userId} />
      <select
        name="role"
        defaultValue={role}
        disabled={disabled || pending}
        aria-label="Role"
        className="fm-field"
        onChange={(event) => event.currentTarget.form?.requestSubmit()}
      >
        <option value="MEMBER">Member</option>
        <option value="ADMIN">Admin</option>
      </select>
      <Feedback state={state} />
    </form>
  );
}

export function RemoveMemberForm({ locationId, userId, label, person }: { locationId: string; userId: string; label: string; person?: string }) {
  const [state, action, pending] = useActionState(removeLocationMemberAction, {});
  const leaving = label.toLowerCase().startsWith("leave");
  return (
    <div style={{ display: "grid", gap: "0.25rem", justifyItems: "end" }}>
      <ConfirmFormAction
        action={action}
        pending={pending}
        triggerLabel={label}
        title={leaving ? "Leave this brand?" : `Remove ${person ?? "this person"}?`}
        description={leaving
          ? "You lose access to this brand's CRM and Studio. An admin must invite you again to come back."
          : `${person ?? "They"} lose access to this brand's CRM and Studio. You can invite them again later.`}
        confirmLabel={label}
      >
        <input type="hidden" name="locationId" value={locationId} />
        <input type="hidden" name="userId" value={userId} />
      </ConfirmFormAction>
      <Feedback state={state} />
    </div>
  );
}

export function RenameLocationForm({ locationId, name, disabled }: { locationId: string; name: string; disabled: boolean }) {
  const [state, action, pending] = useActionState(renameLocationAction, {});
  return (
    <form action={action} style={{ display: "grid", gap: "0.75rem" }}>
      <input type="hidden" name="locationId" value={locationId} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <label className="fm-sr" htmlFor="brand-name">Brand name</label>
        <input id="brand-name" name="name" defaultValue={name} required maxLength={100} disabled={disabled} className="fm-field" style={{ flex: "1 1 14rem" }} />
        <FormButton type="submit" variant="primary" disabled={disabled} loading={pending}>{pending ? "Saving…" : "Save name"}</FormButton>
      </div>
      <Feedback state={state} />
    </form>
  );
}
