import {
    Avatar,
    AvatarFallback,
    AvatarImage,
} from "@/components/ui/avatar"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import config from "@/config"
import { SignOutButton, useUser } from "@clerk/nextjs"
import { LogOut, PlugZap, User } from "lucide-react"
import Link from "next/link"

export function UserProfile({ socialHref }: { socialHref?: string }) {
    if (!config?.auth?.enabled) {
        return null;
    }

    return <UserProfileContent socialHref={socialHref} />
}

function UserProfileContent({ socialHref }: { socialHref?: string }) {
    const { user } = useUser();
    const name = user?.fullName?.trim() || user?.primaryEmailAddress?.emailAddress || "";
    const initials = (user?.firstName?.[0] ?? "") + (user?.lastName?.[0] ?? "") || name[0]?.toUpperCase() || "";
    return (
        <DropdownMenu>
            {/* A real button, so the menu opens from the keyboard and has a visible focus ring. */}
            <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Account menu" className="fm-avatar-trigger">
                    <Avatar className="h-9 w-9">
                        <AvatarImage src={user?.imageUrl} alt="" />
                        <AvatarFallback className="bg-form-soft text-form-small font-medium text-form-ink">{initials}</AvatarFallback>
                    </Avatar>
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
                {name ? <DropdownMenuLabel className="truncate font-medium">{name}</DropdownMenuLabel> : null}
                {name ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem asChild>
                    <Link href="/admin/user-profile"><User className="mr-2 h-4 w-4" aria-hidden="true" />My profile</Link>
                </DropdownMenuItem>
                {socialHref && <DropdownMenuItem asChild>
                    <Link href={socialHref}><PlugZap className="mr-2 h-4 w-4" aria-hidden="true" />Social accounts</Link>
                </DropdownMenuItem>}
                <DropdownMenuSeparator />
                <SignOutButton>
                    <DropdownMenuItem>
                        <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
                        <span>Log out</span>
                    </DropdownMenuItem>
                </SignOutButton>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
