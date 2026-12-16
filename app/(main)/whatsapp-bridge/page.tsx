"use client";

import { Suspense, useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { FacebookSDKScript } from "@/components/integrations/facebook-sdk-script";
import { FormButton, FormPage, FormScope } from "@/components/form";
import { ShieldCheck } from "lucide-react";

const WhatsAppLogo = () => (
    <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="#25D366" aria-hidden="true">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.008-.57-.008-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
);

function BridgeContent() {
    const searchParams = useSearchParams();
    const originParam = searchParams.get("origin");
    const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
    const [problem, setProblem] = useState("");
    const [sdkReady, setSdkReady] = useState(false);
    const [hostname, setHostname] = useState<string>("");

    useEffect(() => {
        if (originParam) {
            try {
                setHostname(new URL(originParam).hostname);
            } catch {
                setHostname("this app");
            }
        }
    }, [originParam]);

    const handleLogin = () => {
        if (!window.FB) return;
        setStatus("loading");
        setProblem("");

        const configId = process.env.NEXT_PUBLIC_META_CONFIG_ID;

        // @ts-ignore - FB types might be incomplete
        window.FB.login(
            function (response: any) {
                if (response.authResponse) {
                    // Post back to opener
                    if (window.opener && originParam) {
                        setStatus("success");
                        window.opener.postMessage(
                            {
                                type: "WHATSAPP_SESSION",
                                payload: response.authResponse,
                            },
                            originParam
                        );
                        window.close();
                    } else {
                        setStatus("error");
                        setProblem("This window was not opened from Estio, so it cannot send the result back. Close it and start again from Settings.");
                    }
                } else {
                    setStatus("error");
                    setProblem("The Facebook sign-in was cancelled or did not finish. Try again.");
                }
            },
            {
                config_id: configId,
                response_type: "code",
                override_default_response_type: true,
                extras: {
                    setup: {},
                },
            }
        );
    };

    if (!originParam) {
        return (
            <FormPage width="narrow" className="min-h-screen content-center justify-items-center gap-3 py-10 text-center">
                <h1 className="fm-title fm-title--compact">This link is incomplete</h1>
                <p className="fm-lead">It does not say which app asked for the connection. Close this window and start again from Settings in Estio.</p>
            </FormPage>
        );
    }

    return (
        <FormPage width="narrow" className="min-h-screen content-center gap-6 py-10">
            <header className="grid justify-items-center gap-3 text-center">
                <WhatsAppLogo />
                <h1 className="fm-title fm-title--compact">Connect WhatsApp</h1>
                <p className="fm-lead">
                    Let <strong>{hostname}</strong> manage your WhatsApp Business Account.
                </p>
            </header>

            <p className="fm-panel flex-row items-start gap-3" style={{ display: "flex" }}>
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="fm-meta">Facebook asks you to approve the permissions next. Estio never sees your Facebook password.</span>
            </p>

            <FormButton variant="primary" loading={status === "loading"} disabled={!sdkReady} onClick={handleLogin} className="w-full">
                {sdkReady ? "Continue with Facebook" : "Loading Facebook…"}
            </FormButton>
            {status === "error" && problem ? <p role="alert" className="fm-note text-center">{problem}</p> : null}
            {status === "success" ? <p role="status" className="fm-note text-center">Connected. You can close this window.</p> : null}
            <FacebookSDKScript appId={process.env.NEXT_PUBLIC_META_APP_ID || ""} onReady={() => setSdkReady(true)} />
        </FormPage>
    );
}

export default function WhatsAppBridgePage() {
    return (
        <FormScope>
            <Suspense fallback={<FormPage width="narrow" className="min-h-screen content-center justify-items-center"><span className="fm-spinner" role="status" aria-label="Loading" /></FormPage>}>
                <BridgeContent />
            </Suspense>
        </FormScope>
    );
}
