# Deploying Argus

Two environments, two services each, one image. Read the first section before
your first deploy; it is the part that has already gone wrong.

---

## 🔴 Run `railway status` before every `railway up`

Both `railway add --service` and `railway environment new` **silently change what
`railway up` targets**, and neither warns you. This is not a hypothetical:

- Creating the keeper service repointed `up`, and three commits deployed to the
  keeper instead of the website. The site sat a build behind and looked fine,
  because a stale build serves 200s.

So, every time:

```
railway status        # confirm BOTH the Environment: and the Linked service
railway up --detach
```

If the environment or the service is wrong, fix it before deploying:

```
railway environment production      # or: staging
railway service argus-web           # or: argus-keeper
```

---

## The shape

| environment | service | what it is | URL |
|---|---|---|---|
| production | `argus-web` | the site | https://arguspad.io |
| production | `argus-keeper` | indexes fills, samples cash daily | no public URL |
| staging | `argus-web` | the same site, for the team to look at | https://argus-web-staging.up.railway.app |
| staging | `argus-keeper` | **refuses to index**, serves health only | no public URL |

**One image serves all four.** `tools/container-entrypoint.sh` reads
`SERVICE_ROLE` and becomes the website or the keeper. There is no second
Dockerfile and no second railway config, because choosing a config file is a
per-service dashboard setting that `railway up` cannot set, so a service created
from the CLI would silently use `railway.json` and come up as a second website.

---

## Staging first. Always.

Production is not where a change is seen for the first time.

```
cd ark-web
railway environment staging
railway service argus-web
railway status                # confirm
railway up --detach
```

Then look at https://argus-web-staging.up.railway.app, and promote:

```
railway environment production
railway service argus-web
railway status                # confirm AGAIN
railway up --detach
```

**Why this exists rather than deploying straight through.** Several changes have
reached arguspad.io broken in ways only a real build shows. The clearest was a
hero scrim written with `via-page/78` and `via-page/72`: Tailwind's opacity scale
is multiples of five, so neither class was generated, the gradient silently lost
both middle stops, and a dev server rendered it correctly the whole time.
`npm run build` locally catches some of that. A deployed staging site catches the
rest.

---

## 🔴 The staging keeper does not index, on purpose

`railway environment new --duplicate production` copies the services **and their
variables**, so staging is born holding the production
`SUPABASE_SERVICE_ROLE_KEY`. Left alone it would start a second keeper against
the live database within a minute.

Two keepers is not the danger - the rows upsert, so a duplicate writer is
idempotent. The danger is that the staging one runs **unreviewed branch code**,
and deciding what a trade *was* is the keeper's whole job. A decoder bug on a
branch would rewrite production fills with wrong values, upserting cleanly over
the right ones and leaving nothing to notice.

So the entrypoint refuses unless `RAILWAY_ENVIRONMENT_NAME` is `production`.

An opt-in variable would not have worked: duplication copies variables, so the
guard would be cloned along with the key it guards. The environment name is
injected by the platform per environment and cannot be inherited, which is why
it is the signal. `KEEPER_ALLOW_WRITES=1` overrides it deliberately.

It **sleeps** rather than exits when it refuses, because `restartPolicyType` is
`ALWAYS` and exiting would look like a crash loop rather than a decision.

---

## What staging shares with production, and what it must not

Staging currently uses **production's Supabase**. That is deliberate for now: the
board looks real, with real launches and real figures, which is the point of
showing it to anybody.

🔴 **But a profile edit on staging writes to the production profiles table.**
That is fine while staging is looked at and not clicked through. Before the team
starts using it properly, give staging its own Supabase project and set
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the staging `argus-web`.

`ARGUS_BASE_URL` is already per-environment - staging points at itself, or X
OAuth would bounce users to production mid-sign-in.

---

## Variables

Set on `argus-web`, both environments:

```
ARC_RPC_URL                 the website's endpoint (Infura is fine here)
ARGUS_BASE_URL              MUST differ per environment
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
PROFILE_SESSION_SECRET
PINATA_JWT
TWITTER_CLIENT_ID
TWITTER_CLIENT_SECRET
```

Set on `argus-keeper`:

```
SERVICE_ROLE=keeper
ARC_RPC_URL                 🔴 rpc.arc-scan.org, NEVER Infura
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
KEEPER_LOOP_SECONDS=300
```

🔴 **The keeper's RPC must not be Infura.** Infura refuses JSON-RPC batches on
Arc - measured at 444 requests against 286 for identical work - so the same pass
costs roughly fifteen times the calls. On `rpc.arc-scan.org` a steady pass is
about 26 requests and a catch-up around 250, so a five-minute loop is a few
thousand requests a day, free.

🔴 **`NEXT_PUBLIC_*` is inlined at BUILD time and `Dockerfile` declares no `ARG`
for it.** A Railway variable named `NEXT_PUBLIC_ANYTHING` never reaches
`npm run build` and the app silently keeps the compiled-in value. The Portal list
lives in `lib/arc.ts` as code for exactly this reason.

---

## After deploying, check the thing rather than the build log

A build log that ends green tells you an image was produced, not that the site
serves it. Check something the change actually altered:

```
curl -s https://arguspad.io/ | grep -c "the string your change adds"
```

Railway build failures also only surface in the dashboard build logs, so a
typo'd variable can read as a successful deploy from the CLI.
