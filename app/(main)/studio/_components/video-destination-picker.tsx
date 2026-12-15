"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { subjectTemplates } from "@/lib/studio/knowledge-subject-templates";
import type { VideoDestination, VideoDestinationConfirmation } from "@/lib/studio/video-destination-policy";
import { findVideoDestinations } from "./video-destination-actions";

type Picked = Omit<VideoDestinationConfirmation, "requestId"> & { path: string };

export function VideoDestinationPicker({ locationId, recordId = null, busy, onConfirm, confirmLabel, autoFocus = false, initial }: {
  locationId: string; recordId?: string | null; busy: boolean; autoFocus?: boolean; initial?: VideoDestination;
  confirmLabel: string; onConfirm: (selection: VideoDestinationConfirmation, path: string) => void;
}) {
  const form = useForm({ defaultValues: { query: "", name: "" } });
  const query = form.watch("query").trim();
  const name = form.watch("name").trim();
  const [results, setResults] = useState<Awaited<ReturnType<typeof findVideoDestinations>> | null>(null);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<VideoDestination | null>(initial ?? null);
  const [create, setCreate] = useState<"subject" | "topic" | null>(null);
  const [nameCheck, setNameCheck] = useState<{ key: string; duplicate?: VideoDestination; error?: string } | null>(null);
  const [template, setTemplate] = useState<keyof typeof subjectTemplates>("platform");
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const nameField = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      findVideoDestinations(locationId, query, recordId).then(result => {
        if (current) { setResults(result); setLoadedQuery(query); }
      }, () => {
        if (current) { setResults(null); setLoadedQuery(query); }
      });
    }, query ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [locationId, query, recordId]);

  const parentId = create === "topic" ? selected?.id ?? null : null;
  const nameKey = create && name ? JSON.stringify([create, name, parentId]) : "";
  useEffect(() => {
    if (!nameKey) return;
    let current = true;
    const timer = setTimeout(() => {
      findVideoDestinations(locationId, "", recordId, { parentId, name }).then(result => {
        if (current) setNameCheck(result.ok ? { key: nameKey, duplicate: result.data[0] } : { key: nameKey, error: result.error });
      }, () => {
        if (current) setNameCheck({ key: nameKey, error: "Could not check the name. Change the name to try again." });
      });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [locationId, name, nameKey, parentId, recordId]);

  useEffect(() => { if (create) nameField.current?.focus(); }, [create]);
  const loading = loadedQuery !== query;
  const options = !loading && results?.ok ? results.data : [];
  const suggestion = !query && !suggestionDismissed ? options.find(item => item.suggested) : undefined;
  const duplicatePath = create === "topic" ? `${selected?.path} / ${name}` : name;
  const nameChecking = Boolean(nameKey && nameKey !== nameCheck?.key);
  const duplicate = !nameChecking && nameKey ? nameCheck?.duplicate : undefined;
  const nameError = !nameChecking && nameKey ? nameCheck?.error : undefined;
  const choice: Picked | null = duplicate || nameChecking || nameError ? null : create === "subject" && name
    ? { choice: { kind: "subject", name, template }, mode: "auto", path: name }
    : create === "topic" && selected && name
      ? { choice: { kind: "topic", name, parentId: selected.id, expectedParentPath: selected.path }, mode: selected.mode, path: duplicatePath }
      : !create && selected ? { choice: { kind: "existing", id: selected.id, expectedPath: selected.path }, mode: selected.mode, path: selected.path } : null;

  function select(destination: VideoDestination) {
    setSelected(destination);
    setCreate(null);
  }

  function confirm() {
    if (!choice || busy) return;
    const { path, ...selection } = choice;
    const key = JSON.stringify(selection);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    onConfirm({ ...selection, requestId: request.current.id }, path);
  }

  return <Form {...form}>
    <fieldset className="min-w-0 space-y-3" disabled={busy}
      onKeyDown={event => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
      <legend className="sr-only">Knowledge destination</legend>
      <FormField name="query" control={form.control} render={({ field }) => <FormItem>
        <FormLabel>Search subjects and topics</FormLabel>
        <FormControl><Input {...field} autoFocus={autoFocus} type="search" maxLength={160} placeholder="Search by name or path" /></FormControl>
        <FormDescription>Choose an existing path, or create a subject or child topic.</FormDescription>
      </FormItem>} />
      {suggestion ? <div className="space-y-2 rounded-md border p-3 text-sm">
        <p>Suggested because the destination name matches the saved video title, description or summary.</p>
        <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal text-left" variant="outline"
          onClick={() => select(suggestion)}>{suggestion.path}</Button>{" "}
        <Button type="button" variant="ghost" onClick={() => setSuggestionDismissed(true)}>Dismiss suggestion</Button>
      </div> : null}
      <p className="text-sm text-muted-foreground" role="status">
        {loading ? "Searching…" : results?.ok ? (options.length ? (options.length === 40 ? "Showing 40 paths. Refine the search to find more." : `${options.length} available paths`)
          : "No matching paths.") : "Destinations are unavailable. Change the search to try again."}
      </p>
      {options.length ? <ul aria-label="Available paths" className="max-h-44 min-w-0 space-y-1 overflow-y-auto rounded-md border p-1">
        {options.map(item => <li key={item.id}><Button type="button" aria-pressed={!create && selected?.id === item.id}
          className="h-auto min-h-11 w-full justify-start whitespace-normal break-words text-left" variant={selected?.id === item.id ? "secondary" : "ghost"}
          onClick={() => select(item)}>{item.path}</Button></li>)}
      </ul> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" aria-pressed={create === "subject"} onClick={() => setCreate(create === "subject" ? null : "subject")}>New subject</Button>
        {selected ? <Button type="button" variant="outline" aria-pressed={create === "topic"}
          onClick={() => setCreate(create === "topic" ? null : "topic")}>New child topic</Button> : null}
      </div>
      {create ? <>
        {create === "topic" ? <p className="break-words text-sm">Parent: {selected?.path}</p> : null}
        <FormField name="name" control={form.control} render={({ field }) => <FormItem>
          <FormLabel>{create === "subject" ? "Subject name" : "Topic name"}</FormLabel>
          <FormControl><Input {...field} maxLength={120} ref={element => { field.ref(element); nameField.current = element; }} /></FormControl>
        </FormItem>} />
        {create === "subject" ? <label className="block space-y-2 text-sm font-medium">Template
          <select className="block min-h-11 w-full rounded-md border bg-background px-3" value={template}
            onChange={event => setTemplate(event.target.value as keyof typeof subjectTemplates)}>
            {Object.entries(subjectTemplates).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </select>
        </label> : null}
        {nameChecking ? <p role="status" className="text-sm text-muted-foreground">Checking the name…</p> : null}
        {nameError ? <p role="alert" className="text-sm text-destructive">{nameError}</p> : null}
        {duplicate ? <div className="space-y-2 text-sm"><p>This path already exists.</p>
          <Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal text-left"
            onClick={() => select(duplicate)}>Use {duplicate.path}</Button>
        </div> : null}
      </> : null}
      {choice ? <div className="space-y-2 rounded-md border p-3 text-sm">
        <p className="break-words font-medium">{choice.path}</p>
        <p>{choice.mode === "ask" ? "Ask first. Changes wait for Review." : "Automatic. Eligible changes apply. Conflicts wait for Review."}</p>
        <p>Studio compares the saved video evidence with Knowledge using your paired Mac subscription.</p>
        <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal text-left"
          onClick={confirm}>{confirmLabel} {choice.path}</Button>
      </div> : null}
    </fieldset>
  </Form>;
}
