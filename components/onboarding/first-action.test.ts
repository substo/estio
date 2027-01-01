import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as react from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { readContentDraft } from "@/lib/studio/content-policy";
import { hasPropertyContactInput } from "@/lib/auth/substo-crm-policy";
import { buildOnboardingView } from "@/lib/onboarding/view";
import { emptyState } from "@/lib/onboarding/state";
import * as entry from "@/lib/onboarding/entry";

// Render the actual forms. Capture submitted values without a browser or external services.
function render(file: string, component: string, props: Record<string, unknown>, deps: Record<string, unknown> = {}) {
  const exports: Record<string, react.ComponentType> = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const form = new FormData();
  let submit: (event: unknown) => void;
  let href = "";
  const modules: Record<string, unknown> = {
    react, "react/jsx-runtime": { ...jsx, jsxs(type: react.ElementType, input: { onSubmit: typeof submit }) {
      if (type === "form") submit = input.onSubmit;
      return jsx.jsxs(type, input);
    } },
    "@/components/form/button": { FormButton: ({ children }: { children: react.ReactNode }) => react.createElement("button", null, children), FormButtonLink: "a" },
    "@/components/form/content": { FormPage: "main", Crumbs: () => null, Field: "label" },
    "@/app/(main)/studio/_components/studio-page-header": { StudioPageHeader: "header", StudioBreadcrumb: () => null },
    "@/lib/onboarding/entry": entry, ...deps,
  };
  runInNewContext(code, { exports, FormData: function () { return form; }, window: { location: { replace(path: string) { href = path; } } },
    require(name: string) { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
  const html = renderToStaticMarkup(react.createElement(exports[component], props));
  return { html, form, href: () => href, submit(mode?: string) {
    submit({ preventDefault() {}, nativeEvent: { submitter: { getAttribute: () => mode } } });
  } };
}

test("owner can confirm both saved fields and change paths without an AI connection", () => {
  const view = buildOnboardingView({ app: "substo", state: emptyState(), role: "ADMIN", impersonating: false,
    location: { name: "Workshop", timeZone: "Europe/London" }, profile: null, firstAction: "script", ai: { available: false, sources: [] } });
  const calls: unknown[] = [];
  const page = render("./business-basics.tsx", "BusinessBasics", { view, studio: true, busy: false, error: "",
    save(body: unknown) { calls.push({ ...(body as object) }); } });
  assert.match(page.html, /Continue without AI/);
  assert.match(page.html, /Set up with AI/);
  assert.match(page.html, /value="Europe\/London"/);
  assert.match(page.html, /value="Workshop"/);
  page.form.set("name", "New workshop");
  for (const mode of ["manual", "ai", "later"]) {
    page.submit(mode);
    assert.deepEqual(calls.at(-1), { action: "basics", mode, name: "New workshop", timeZone: "Europe/London",
      firstAction: "script", version: 0, previousName: "Workshop", previousTimeZone: "Europe/London" });
  }
});

test("contact form saves a dated action in My contacts and opens the returned contact", async () => {
  for (const app of ["estio", "substo"]) {
    let saved: Record<string, FormDataEntryValue> | undefined;
    const page = render("./first-contact.tsx", "FirstContact", { app, locationId: "one", assignedTo: "person" }, {
      "@/app/(main)/admin/contacts/actions": { async createContact(_: unknown, data: FormData) {
        saved = Object.fromEntries(data);
        return { success: true, contact: { id: "saved" } };
      } },
    });
    assert.match(page.html, /See a fictional example/);
    assert.match(page.html, /type="date" name="leadFollowUpDate"/);
    assert.equal(saved, undefined);
    page.form.set("name", "Customer");
    page.form.set("leadNextAction", "Call back");
    page.form.set("leadFollowUpDate", "2027-05-01");
    page.submit();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(saved, { name: "Customer", email: "", locationId: "one", leadAssignedToAgent: "person",
      leadNextAction: "Call back", leadFollowUpDate: "2027-05-01",
      ...(app === "estio" ? { matchingEmailMatchedProperties: "No - Manual" } : {}) });
    if (app === "substo") assert.equal(hasPropertyContactInput(saved!), false);
    assert.equal(page.href(), "/admin/contacts/saved/view");
  }
});

test("Studio examples never populate or save a record, and new drafts use the existing version-zero save", () => {
  for (const stage of ["idea", "script"]) {
    let save!: (prev: unknown, form: FormData) => unknown;
    const field = stage === "script" ? "script" : "summary";
    const page = render("./first-content.tsx", "FirstContent", { stage, locationId: "one", recordId: "record" }, {
      react: { ...react, useActionState(action: typeof save) { save = action; return [{}, undefined, false]; } },
      "@/app/(main)/studio/(tenant)/content/actions": {
        saveContentAction(location: string, id: string, version: number, _: unknown, form: FormData) {
          return { location, id, version, ...readContentDraft(form) };
        },
      },
    });
    assert.match(page.html, /See a fictional example/);
    assert.match(page.html, new RegExp('name="stage" value="' + stage + '"'));
    assert.match(page.html, new RegExp('<textarea[^>]+name="' + field + '"[^>]*></textarea>'));
    page.form.set("stage", stage);
    page.form.set("title", "My title");
    page.form.set(field, "My own text");
    assert.deepEqual(save({}, page.form), { location: "one", id: "record", version: 0, title: "My title", kind: "content",
      payload: { title: "My title", stage, [field]: "My own text" } });
  }
});
