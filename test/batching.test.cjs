// Run with: node --test test/batching.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

// Sends one batched event and returns everything the library did.
async function sendBatched(file, responses, enableGzip) {
    const requests = [];
    const timers = [];
    const window = { location: { href: 'https://example.com/' }, setTimeout: (fn) => timers.push(fn) };
    const fetch = async (url, options) => {
        requests.push(options);
        const next = responses[Math.min(requests.length, responses.length) - 1];
        if (next === 'offline') throw new Error('offline');
        return new Response(next.body, { status: next.status });
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        window, fetch, URL, Blob, Response, CompressionStream, TextEncoder, btoa,
        Request: class { keepalive = false; },
        navigator: { userAgent: 'Chrome' },
        console: { log() {} }
    });

    window.jsonTagSendData('https://example.com/data', { event_name: 'page_view' }, enableGzip,
        { dataLayerName: 'dataLayer', dataLayerEventName: 'response' }, 'fetch', false, false, null, false,
        { enabled: true, delay: 0, maxSize: 20, maxRetries: 3 });
    for (let i = 0; timers.length && i < 10; i++) {
        timers.shift()();
        await wait();
    }
    return { requests, dataLayer: window.dataLayer || [] };
}

for (const file of ['dist/jsonTagSendData.js', 'dist/jsonTagSendData-min.js']) {
    for (const gzip of [false, true]) {
        const name = `${file}${gzip ? ' (gzip)' : ''}`;

        for (const [label, response] of [
            ['empty', { status: 204, body: null }],
            ['non-JSON', { status: 200, body: 'ok' }],
            ['JSON null', { status: 200, body: 'null' }]
        ]) {
            test(`${name}: accepted batch with ${label} response is sent once`, async () => {
                const { requests } = await sendBatched(file, [response], gzip);
                assert.equal(requests.length, 1);
            });
        }

        test(`${name}: JSON response still reaches the data layer`, async () => {
            const { requests, dataLayer } = await sendBatched(file, [{ status: 200, body: '{"device_id":"d1"}' }], gzip);
            assert.equal(requests.length, 1);
            assert.equal(dataLayer.length, 1);
            assert.equal(dataLayer[0].jsonclient.device_id, 'd1');
        });

        test(`${name}: network and HTTP errors are still retried`, async () => {
            const { requests } = await sendBatched(file, ['offline', { status: 500, body: '' }, { status: 400, body: '' }, { status: 200, body: '{}' }], gzip);
            assert.equal(requests.length, 4);
        });
    }
}
