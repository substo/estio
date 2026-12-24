"use client"
import { AuthFrame } from "@/components/wrapper/auth-frame";
import config from "@/config";
import { SignUp } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormScope } from "@/components/form";
import { formClerkAppearanceFor } from "@/lib/auth/clerk-appearance";
import { useBrandExperience } from "@/components/wrapper/brand-experience";
import { useTheme } from "next-themes";

export default function SignUpPage() {
    const router = useRouter();
    const brand = useBrandExperience();
    const { resolvedTheme } = useTheme();
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
        if (!config?.auth?.enabled) {
            router.back();
        }
    }, [router]);

    // Prevent hydration mismatch by only rendering Clerk components after mount
    useEffect(() => {
        setIsMounted(true);
    }, []);

    return (
        <FormScope>
            <AuthFrame>
                <div className="flex min-h-[60vh] w-full items-center justify-center px-4 py-16">
                    {isMounted ? (
                        <SignUp appearance={formClerkAppearanceFor(resolvedTheme, brand)} />
                    ) : (
                        <span className="fm-spinner" role="status" aria-label="Loading" />
                    )}
                </div>
            </AuthFrame>
        </FormScope>
    );
}
