# Releasing

Two things publish from a version bump: the npm package and the MCP registry
entry. The first is automated, the second is not.

## npm

1. Bump the version in **three** places: `package.json`, `src/version.ts` and
   both `version` fields of `server.json`. The first two carry the same number
   and a test fails when they disagree — the version goes on the wire as
   `User-Agent: pitchapi-mcp/<version>`, which is the only observability a
   stdio server has. `server.json` is the registry's copy and has no test.
2. `npm test` — this builds first, then runs the unit, in-process protocol and
   stdio end-to-end tests.
3. Commit, then `git tag v0.1.0 && git push origin v0.1.0`.

`release.yml` builds, verifies and publishes with a trusted publisher. The
registry trusts this repository running that workflow and exchanges the job's
OIDC token for a short-lived credential, so no npm token is stored anywhere.
Provenance is generated automatically under OIDC — there is no `--provenance`
flag.

One-time setup, on npmjs.com → the `pitchapi-mcp` package → Settings → Trusted
publishing → GitHub Actions, or from the CLI once logged in:

```bash
npm trust github pitchapi-mcp \
  --file release.yml \
  --repo pitchapi/mcp \
  --env npm \
  --allow-publish \
  -y
```

`--file` takes the **bare filename**, not a path: `release.yml`, never
`.github/workflows/release.yml` — the CLI rejects the path with "GitHub Actions
workflow file must be just a file not a path". And pass `-y`: the confirmation
prompt defaults to *no*, so a run that pauses there exits "successfully" having
created nothing.

| Field | Value |
|---|---|
| Organization | `pitchapi` |
| Repository | `mcp` |
| Workflow | `release.yml` |
| Environment | `npm` |
| Allowed actions | `npm publish` — **not** stage-only |

The last row matters. Configurations created after 2026-09-03 default to
stage-only, and a direct `npm publish` is refused until `npm publish` is
ticked. A new trusted publisher also expires if it does not complete its first
successful publish within **two days**.

`repository.url` in `package.json` must match this repository exactly, or the
publish fails `ENEEDAUTH` however correct everything else is.

A trusted publisher is configured **on a package**, so the very first version
has a chicken-and-egg problem: nothing to configure before `pitchapi-mcp`
exists on the registry. What resolves it is the placeholder: a staged publish of
a package that does not exist yet creates `pitchapi-mcp@0.0.0-stage`, which is
enough for the package to exist and for the trust relationship to be created
against it. An account with `auth-and-writes` two-factor cannot complete a local
`npm publish` on a token alone, and npm handles that by **staging** the version
instead of publishing it: the stage must be approved with 2FA, which for a
passkey account means npmjs.com → **Staged Packages**. That is how 0.1.0 went
out on 2026-12-01, and it is why it carries no provenance statement: the
approval path publishes the tarball the CLI staged, not one CI built. Every
version after it is published by `release.yml` under OIDC with an attestation.

So the first release is: `npm publish --access public`, then approve the staged
version on npmjs.com, then create the trust relationship above, then tag.
0.1.0 on 2026-12-01 was that one-off; 0.1.1 was the first published by CI, and
carries the SLSA provenance statement 0.1.0 lacks.

A staged publish also **reserves the version**. Retrying the same version
before it is approved fails `409 Cannot publish over previously staged
version`, and `npm stage list` can still report nothing while the reservation
stands — so a 409 here means "this version is spoken for", not "retry".

## MCP registry

`server.json` declares `dev.pitchapi/mcp`, and `package.json` carries the same
string in `mcpName`. The registry rejects a mismatch, and its `description` is
capped at 100 characters.

The name must be the **reverse-DNS form** of a domain we control, and that
domain must prove ownership. `dev.pitchapi` is the reverse of `pitchapi.dev`,
so this is a domain-verified namespace. GitHub device login cannot publish this
name at all — it grants only `io.github.<user>/*` and cannot see organisation
memberships.

Ownership is proven over **HTTPS, not DNS**: `web/public/.well-known/mcp-registry-auth`
in the API's repository holds `v=MCPv1; k=ed25519; p=<base64 public key>`, served
at `https://pitchapi.dev/.well-known/mcp-registry-auth`. That was chosen over the
TXT record because it needs no DNS access and the fetch arrives through
Cloudflare like any other page, so the origin's Cloudflare-only firewall is not
in the way. The Auth0 proxy matcher excludes `/.well-known/*` deliberately: the
registry's fetch carries no session and should not be given a cookie.

Install the publisher as a binary, not from npm: the npm package of that name
is an unrelated third party.

```bash
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/').tar.gz" \
  | tar xz mcp-publisher && sudo mv mcp-publisher /usr/local/bin/
```

Once, to establish the namespace (needs OpenSSL ≥ 3.0 — macOS ships LibreSSL,
which cannot do Ed25519):

```bash
openssl genpkey -algorithm Ed25519 -out key.pem
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "pitchapi.dev. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
# add that TXT record at the apex — not under a selector — then wait for propagation

PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | grep -A3 "priv:" | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain pitchapi.dev --private-key "${PRIVATE_KEY}"
```

Then, per release, after npm has the matching version:

```bash
mcp-publisher validate
mcp-publisher publish
```

The registry entry carries its own copy of the version, the description and the
environment-variable text, and it is published per version — a corrected
`server.json` needs a version bump and a publish, not just a file edit. The entry
went live as 0.1.2 and was corrected in 0.1.3, whose env-var description had
still promised a free key.

Keep `key.pem` off the repository and out of CI. It lives at
`~/mcp_registry/key.pem` on the machine that publishes, and the public half is
the committed `.well-known` file — losing the private half means rotating both,
which is why the public half sits in git and the private half does not. Rotating it means publishing a
new TXT record **and removing the old one**: a stale record is tried first and
verification fails.

The HTTP alternative (`/.well-known/mcp-registry-auth`) is a worse fit here —
the registry fetches it from Google Cloud, and the origin's firewall admits only
Cloudflare's ranges.

## After publishing

- The docs site page `/docs/mcp` lives in the `web/` application, in the API's
  repository, and carries the client snippets.
- Directory listings take the npm and GitHub URLs; this server has no hosted
  endpoint.
