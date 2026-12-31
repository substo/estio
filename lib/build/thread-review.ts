import type {ThreadKnowledge} from "./thread-knowledge";

// These are suggestions, never permissions. A position with no matching
// citation is a prompt to check the request, not proof it was ignored.
export function suggestions(k:ThreadKnowledge) {
  return [
    ...k.open.map(q=>({...q,gap:false})),
    ...(k.coverage?.unmatched??[]).filter(position=>!k.open.some(q=>q.position===position))
      .map(position=>({position,text:"Check whether your request in message #"+position+" was addressed.",gap:true}))
  ];
}
export function unfinished(k:ThreadKnowledge|null|undefined){
  return !!k?.coverage && k.coverage.section<k.coverage.sections;
}
