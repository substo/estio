import { redirect } from "next/navigation";
import db from "@/lib/db";
import { FormButton } from "@/components/form/button";
import { listLocationTeam } from "@/lib/locations/location-service";
import { getSubstoLocationActor } from "@/lib/locations/substo-locations";
import { revokeLocationInvitationAction } from "../../_components/substo-location-actions";
import { InviteMemberForm, MemberRoleForm, RemoveMemberForm } from "../../_components/substo-location-forms";
import { SettingsCard, SettingsPage } from "../../_components/settings-ui";

export async function SubstoTeam() {
  // The active Location is the only tenant input, as for the header and its widgets.
  const actor = await getSubstoLocationActor();
  if (!actor) redirect("/studio/select?choose=1");
  const isAdmin = actor.role === "ADMIN";
  const { members, invitations } = await listLocationTeam(db, actor.locationId);

  return (
    <SettingsPage title="Team" lead="Everyone here can use this brand's CRM and Studio according to their role. Admins manage the team and AI settings.">
      {isAdmin ? (
        <SettingsCard id="invite" title="Invite someone" help="They get an email from Substo. If they already have a Substo account, they are added right away.">
          <InviteMemberForm locationId={actor.locationId} />
        </SettingsCard>
      ) : null}

      <SettingsCard id="members" title={`Members (${members.length})`}>
        <ul className="fm-set-list">
          {members.map((member) => (
            <li key={member.id} className="fm-set-item">
              <div style={{ minWidth: 0 }}>
                <p className="fm-h4" style={{ overflowWrap: "anywhere" }}>{member.name}{member.id === actor.userId ? " (you)" : ""}</p>
                <p className="fm-meta" style={{ overflowWrap: "anywhere" }}>{member.email}</p>
              </div>
              <div className="fm-set-control">
                {isAdmin
                  ? <MemberRoleForm locationId={actor.locationId} userId={member.id} role={member.role} disabled={false} />
                  : <span className="fm-tag">{member.role === "ADMIN" ? "Admin" : "Member"}</span>}
                {isAdmin && member.id !== actor.userId ? <RemoveMemberForm locationId={actor.locationId} userId={member.id} label="Remove" person={member.name} /> : null}
                {member.id === actor.userId ? <RemoveMemberForm locationId={actor.locationId} userId={member.id} label="Leave brand" /> : null}
              </div>
            </li>
          ))}
        </ul>
      </SettingsCard>

      {invitations.length > 0 ? (
        <SettingsCard id="invitations" title="Pending invitations">
          <ul className="fm-set-list">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="fm-set-item">
                <div style={{ minWidth: 0 }}>
                  <p className="fm-h4" style={{ overflowWrap: "anywhere" }}>{invitation.email}</p>
                  <p className="fm-meta">{invitation.role === "ADMIN" ? "Admin" : "Member"} · invited {invitation.createdAt.toLocaleDateString("en-GB", { timeZone: "UTC" })}</p>
                </div>
                {isAdmin ? (
                  <form action={revokeLocationInvitationAction}>
                    <input type="hidden" name="locationId" value={actor.locationId} />
                    <input type="hidden" name="invitationId" value={invitation.id} />
                    <FormButton type="submit" variant="ghost" size="sm">Revoke invitation</FormButton>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </SettingsCard>
      ) : null}
    </SettingsPage>
  );
}
