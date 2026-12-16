"use client"
import PageWrapper from "@/components/wrapper/page-wrapper";
import config from "@/config";
import { SignUp } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormScope } from "@/components/form";
import { formClerkAppearance } from "@/lib/auth/clerk-appearance";

export default function SignUpPage() {
    const router = useRouter();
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
            <PageWrapper>
                <div className="flex min-h-[60vh] w-full items-center justify-center px-4 py-16">
                    {isMounted ? (
                        <SignUp appearance={formClerkAppearance} />
                    ) : (
                        <span className="fm-spinner" role="status" aria-label="Loading" />
                    )}
                </div>
            </PageWrapper>
        </FormScope>
    );
}
