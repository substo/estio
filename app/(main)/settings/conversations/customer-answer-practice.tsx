"use client";

import { useState } from "react";
import { formButtonClass } from "@/components/form/button";

// Fictional only. No workspace data, clipboard, model or delivery port.
export const practiceAnswers = [
    { topic: "Directions", text: "Use the north entrance beside the clock tower." },
    { topic: "Opening hours", text: "The office opens at 9 am and closes at 5 pm on weekdays." },
];

export function CustomerAnswerPractice() {
    const [answer, setAnswer] = useState("");
    return <details onToggle={event => { if (!event.currentTarget.open) setAnswer(""); }}>
        <summary className="fm-meta cursor-pointer">Try a fictional customer answer</summary>
        <p className="fm-meta">These examples assume team approval. Choose a matching topic. If none fits, ask the team to check.</p>
        <div className="mt-2 flex flex-wrap gap-2">
            {practiceAnswers.map(row => <button key={row.topic} type="button" className={formButtonClass({ variant: "secondary" })}
                aria-pressed={answer === row.text} onClick={() => setAnswer(row.text)}>{row.topic}</button>)}
        </div>
        <p role="status" className="mt-2 text-sm">{answer}</p>
    </details>;
}
