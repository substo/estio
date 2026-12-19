'use client';

import { isStaleAction } from "@/lib/runtime/stale-action";

export default function GlobalError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    const stale = isStaleAction(error);

    return (
        <html>
            <body>
                <div style={{ padding: '40px', fontFamily: 'system-ui' }}>
                    <h1>{stale ? "This tab needs a refresh" : "Something went wrong"}</h1>
                    <p>{stale
                        ? "Check whether your last action completed before trying it again. Refreshing can discard unsaved changes."
                        : "Try again or refresh this tab. Refreshing can discard unsaved changes."}</p>
                    {!stale && <button
                        onClick={() => reset()}
                        style={{
                            padding: '10px 20px',
                            marginTop: '20px',
                            background: 'black',
                            color: 'white',
                            border: 'none',
                            borderRadius: '4px',
                            cursor: 'pointer'
                        }}
                    >
                        Try again
                    </button>}
                    <button
                        onClick={() => window.location.reload()}
                        style={{
                            padding: '10px 20px',
                            marginTop: '10px',
                            marginLeft: '10px',
                            background: '#374151',
                            color: 'white',
                            border: 'none',
                            borderRadius: '4px',
                            cursor: 'pointer'
                        }}
                    >
                        Refresh tab
                    </button>
                </div>
            </body>
        </html>
    );
}
