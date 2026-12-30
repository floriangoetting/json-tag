# Agent guidance

This repository contains the JSON Tag template for the client-side Google Tag Manager and the
library it calls. The settings variable is in `json-tag-variable`; keep both repositories next
to each other.

## Changes

- `dist/jsonTagSendData.js` is the source of the library. After a change, regenerate
  `dist/jsonTagSendData-min.js` as described in `test/README.md` and commit both files.
- `source/source.js` is a copy of the code in `template.tpl`. Change both together.
- The template calls the library with positional arguments. Only add new ones at the end, and
  keep older templates working with a newer library.
- Before finishing any change, run `node --test test/transport.test.cjs`.

## Versions

The library returns its version, and the template warns in GTM Preview when it is too old.

| Where | When to update |
|---|---|
| `libraryVersion` in `dist/jsonTagSendData.js` | with every library release, same as the Git tag |
| `requiredLibraryVersion` in `source/source.js` and `template.tpl` | only when the template needs a newer library, or everyone should update |
| default of `libraryVersion` in `json-tag-variable/template.tpl` | with every library release |

Compare with "older than", never "not equal": a library bugfix release must not cause warnings.

## Releases

1. Tag the library version (`2.1.0`, without `v`). jsDelivr serves the file from this tag, so it
   must exist before a template refers to it. Never move a published tag.
2. For template changes, add the commit SHA and the change notes to `metadata.yaml` in a separate
   commit. Name the required library version in the notes.

Never push, tag or release without explicit approval.
