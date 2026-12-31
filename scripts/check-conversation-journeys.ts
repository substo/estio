/**
 * Offline probe. Run with --require-pass for the release gate.
 * Use synthetic inputs only. No database or model connections.
 */
import { chooseReplySkill, defaultReplyRules, replySkills, stopsOutreach, type ReplyRules } from "../lib/conversations/reply-rules";

const product = { ...defaultReplyRules, setup: { role: "product" as const, profileVersion: 1 } };
const choose = (app: "estio" | "substo", text: string, rules: ReplyRules = defaultReplyRules) =>
    chooseReplySkill(app, rules, text)?.id;
const checks: [string, boolean][] = [
    ["email opt-out with unresolved support", stopsOutreach("Please stop emailing me. My account is broken.")],
    ["email opt-out without a keyword", stopsOutreach("No more emails, please.")],
    ["quote refusal alone is not a blanket stop", !stopsOutreach("I am not interested in a quote, but can you fix my broken account?")],
    ["agency viewing", choose("estio", "Can I book a viewing for villa 42 on Friday at 3 pm?") === "viewing_management"],
    ["product support instead of a viewing", choose("estio", "Can I use Estio to manage leads and arrange viewings for my team?", product) === "product_help"],
    ["creator product support", choose("substo", "Can Substo turn a video reference into an original script using my Mac?", product) === "product_help"],
    ["Greek viewing", choose("estio", "Μπορώ να δω το διαμέρισμα την Παρασκευή στις 3;") === "viewing_management"],
];
for (const app of ["estio", "substo"] as const) {
    for (const skill of replySkills(app)) {
        const rules = skill.id === "product_help" ? product : defaultReplyRules;
        checks.push([app + " stock " + skill.id, choose(app, skill.sample, rules) === skill.id]);
    }
}
const failed = checks.filter(([, pass]) => !pass);
for (const [label] of failed) console.log("Gap:", label);
console.log(checks.length - failed.length, "passed of", checks.length);
if (failed.length && process.argv.includes("--require-pass")) process.exitCode = 1;
