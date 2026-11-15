# Roadmap

Punchlist after the 2026-11-02 dependency refresh on `dev`. No open GitHub issues or pull requests.

## Next

1. QA this `dev` head, including a failed Google sign-in on `/login` (popup closed, popup blocked, and a bad network). The form should stay put and show the error. A successful sign-in should still land on `/` or the safe `redirect` path.
2. Promote `dev` to `main` only after that QA. Do not deploy Firebase rules again unless the rules files change; rules and indexes from `f462b00` are already deployed.

## Held upgrades

- TypeScript 7.0.2 is the latest release. Hold at 6.0.3. TypeScript 7 has no compiler API, and `typescript-eslint` 8.72.1 still peers `typescript >=4.8.4 <6.1.0`.
- `@types/node` stays on 24.x (`^24.19.2`) so the types match the Node 24 runtime. 26.x is newer and is intentionally not installed.
- Keep `"jwks-rsa": { "jose": "5.10.0" }` while firebase-admin 14 and jwks-rsa 4 are installed. jose 6 is ESM-only and crashes `require('jwks-rsa')`.
- `form-data` stays pinned at 2.5.6. 4.0.6 is a breaking major, and the override exists so a transitive install cannot pull an unpatched 2.x.
- `http-proxy-agent` stays on the 7.x line (`^7.0.0`). `teeny-request` depends on that range; 9.x is not a drop-in.
- Dev-only `minimatch` advisory [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (`<11.0.1`) remains. ESLint 10.14, `@eslint/config-array`, and `typescript-eslint` 8.72 depend on minimatch 10. `eslint-plugin-import`, `eslint-plugin-jsx-a11y`, and `eslint-plugin-react` default-import minimatch 3, whose export shape does not match minimatch 11. `npm audit fix --force` would install ESLint 4. Production `npm audit --omit=dev` is clean with `glob` pinned to 14.0.3. rimraf 6 still declares `glob` ^13; 14.0.2+ is the AbortSignal fix, and rimraf only calls `glob()` / `globSync()`.

## Known limitations

- Game scores are client-reported. The server caps them and stores `verified: false` / `source: "client"`. A determined client can still submit a legal score it did not earn. Server-side game simulation would be a new design.
- Advice has no App Check. Abuse control is the verified-email gate plus 20 requests per hour.
- Provider model ids are pinned (`gpt-6.1-sol`, `claude-opus-5-5`, `gemini-4-argon`, `grok-4.7`) in `src/config/adviceModels.ts`. Change one only when that provider retires it.
- `actions/checkout@v4` and `actions/setup-node@v4` warn that their Node 20 runtime is deprecated. Bump the action major when the replacements are the documented default.

CI already runs on Node 24. `@firebase/app`, `@firebase/auth`, and `@firebase/firestore` declare `node >= 24.12.0`.

## Not in this pass

- No Firebase rules or index deploy.
- No Vercel project, domain, or env var changes.
- No new secrets. CI already has the `NEXT_PUBLIC_FIREBASE_*` secrets it needs to build.
- No AI model id or provider changes.
