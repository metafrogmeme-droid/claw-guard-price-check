// CI rule: no network in tests. Any code that reaches the real global fetch fails at once.
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)). See PROVENANCE.md.
globalThis.fetch = () => Promise.reject(new Error('network is disabled in tests'));
