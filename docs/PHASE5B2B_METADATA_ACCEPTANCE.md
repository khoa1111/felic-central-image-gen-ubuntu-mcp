# Phase 5B.2B — real metadata acceptance

27 Dec 2026 ICT. The Ubuntu owner provisioned the fresh OpenAI and Gemini keys directly in the protected provider directories and executed the previously reviewed one-shot metadata-only commands. Evidence supplied by owner: terminal output, not an independently retrieved report file. No key values were sent to the coordinator. Both authenticated calls returned ok.

| Provider | Metadata attempts | Credential configured | Catalog completion | Known models present |
|---|---:|---|---|---|
| OpenAI | 1 | true | true | gpt-image-2.6-sunburst, gpt-image-2.6-flare, gpt-image-2.5-sunburst, gpt-image-2.5-flare |
| Gemini | 1 | true | false | gemini-nano-banana-3 |

Gemini's queried page explicitly includes the required model; its remaining catalog pages are not known and must not be fetched by repeating the accepted probe. For both: simulated=false, paid_enabled=false, paid_released=false, generation_calls=0, upload_calls=0, price_verified=false, generation_entitlement_verified=false. Account billing/entitlement and native output not proven by model listing. Reported guard preflight Docker 29.8.1; both accepted stacks health PASS and container IDs, states, start times, listener baseline unchanged. Safe report paths:
- OpenAI: `/SSD-02/Felic-AI-Production/phase5b2b-metadata/reports/run.7aBi5mXU`
- Gemini: `/SSD-02/Felic-AI-Production/phase5b2b-metadata/reports/run.DklAK15G`

Do not rerun preparation, recovery or either one-shot probe, delete attempt markers, expose key values, or transfer metadata credentials through GitHub or Server MCP. No API call has been issued by the coordinator in this checkpoint. Preserve the accepted Phase 4 and Phase 5B.1 systems. Model presence is an admission prerequisite only. Public pricing review and combined HTTP preview are in [Phase 5C](PHASE5C_HTTP_PREVIEW.md).
