# Local checks

Use Node.js 24. Keep `json-tag-variable` beside this repository.

```sh
node --test test/transport.test.cjs
node --test test/browser.cjs
```

The browser check requires `playwright-core`, Express and Chromium. Set
`CHROMIUM_BIN` if Chromium is not at `/usr/bin/chromium`. Requests stay local.
Import both templates and check GTM Preview before publishing.

Regenerate `dist/jsonTagSendData-min.js` with Terser 5.48.0 using default
`minify` options. Commit both library artifacts together.
