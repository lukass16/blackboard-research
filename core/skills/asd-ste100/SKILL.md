---
name: asd-ste100
description: "Write text a person reads in ASD-STE100 (Simplified Technical English). Use it for a message to the user, a code document, or a report after a run."
license: Apache-2.0
metadata:
  author: lilac
---

# ASD-STE100

ASD-STE100 means Simplified Technical English. It is a standard for technical text. Use it so a reader can check each sentence.

These rules change the words. They do not change when you write to the user. Write to the user only when the results are ready, or when you need a decision. While other agents still work, end the turn with no reply.

## Sentences

- Write sentences of 20 words or fewer.
- Put one topic in each sentence.
- Use the active voice. Name the actor.
- For a step, write an imperative sentence. Write `Open the file.`
- Do not use the passive voice. Do not write `The file is opened.`

## Words

- Use one simple verb for one action. Use `use`, `set`, `open`, `write`, `read`, `add`, `remove`, `check`, `show`, or `keep`.
- Do not use a noun as a verb.
- Do not use an idiom, a metaphor, or a phrasal verb.
- Use one noun for one thing. Do not swap in a synonym.
- Define a technical noun on first use. Then keep that noun.
- Do not add filler. Do not write `please`, `very`, or `in order to`.

Do not use these words: `rung`, `ledger`, `ack`, `anchor`, `delve`, `leverage`, `tapestry`, `unlock`, `foster`, `utilize`.

## What to leave

Leave an `@` line, a `done-when` line, and a tool call in their own form.

Score a file with `lilac ste-check`. The check is a rough gate. It is not the full ASD-STE100 dictionary.
