import { SettingsPage } from "@/app/(main)/settings/_components/settings-ui";
import { FormButtonLink } from "@/components/form/button";
import config from "@/config";
import { redirect } from "next/navigation";
import { currentUser } from "@clerk/nextjs/server";
import db from "@/lib/db";
import { UserProfileForm } from "../_components/user-profile-form";

export const metadata = { title: "My profile" };

const UserProfilePage = async () => {
    if (!config?.auth?.enabled) {
        redirect('/admin');
    }

    const user = await currentUser();
    if (!user) {
        redirect('/sign-in');
    }

    const dbUser = await db.user.findUnique({
        where: { clerkId: user.id },
        select: {
            firstName: true,
            lastName: true,
            timeZone: true,
        }
    });

    const primaryEmail = user.emailAddresses.find(
        (email) => email.id === user.primaryEmailAddressId
    )?.emailAddress || user.emailAddresses[0]?.emailAddress || '';

    const initialData = {
        firstName: dbUser?.firstName || '',
        lastName: dbUser?.lastName || '',
        timeZone: dbUser?.timeZone || '',
    };

    return (
        <SettingsPage title="My profile" lead="Manage your personal details and sign-in security."
            actions={<FormButtonLink size="sm" href="/settings/connections/social">Social accounts</FormButtonLink>}>
            <UserProfileForm initialData={initialData} primaryEmail={primaryEmail} />
        </SettingsPage>
    )
}


export default UserProfilePage;
