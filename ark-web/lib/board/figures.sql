/*
 * A SKETCH, NOT A MIGRATION. NOTHING HERE HAS BEEN RUN.
 *
 * This is DDL against the owner's live database and he approves those one at a
 * time. It is written out so it is ready when he says yes, and lib/board/figures.ts
 * works today with no migration at all: {readPagesSupabase} pages the table on
 * its primary key and is the fallback whether or not this ever lands.
 *
 * WHAT IT BUYS. PostgREST caps every response at 1,000 rows and disables
 * aggregate functions, so reading the board's figures over it costs one request
 * per 1,000 fills: 6 today at 5,726 rows, and one more every time the index
 * grows by another thousand. A function returns ONE row per token instead, so
 * the cost stops tracking the size of the table.
 *
 * 🔴 IT DOES NOT REMOVE THE 1,000 ROW CAP, IT MOVES IT. The cap applies to a
 * function's result set exactly as it does to a table's, so this is bounded at
 * 1,000 TOKENS rather than 1,000 fills. That is a much better bound and it is
 * still a bound: a pad with more than a thousand launches needs paging again,
 * on the token list this time.
 *
 * 🔴 IT DOES NOT MOVE THE ARITHMETIC, AND MUST NOT. Everything that decides what
 * a figure MEANS stays in foldFigures: the three states, the wall-clock window,
 * the change and spark pairing, the treatment of a malformed amount, the heat
 * ramp. All of it is asserted by lib/board/figures.test.ts, and a `sum()` in SQL
 * would be a second answer to a question that fold already answers, free to
 * disagree with it in ways no test here can see. So this function does only the
 * two things paging genuinely cannot do cheaply:
 *
 *   1. count(distinct address) over the WHOLE history per token, which is the
 *      only figure on the board that needs every row ever written.
 *   2. Compress the rest to the window the fold actually reads, as arrays, so
 *      one response carries what six pages carry now.
 *
 * The rejected alternative was to aggregate the volume and the trade count in
 * SQL as well. It halves the payload and doubles the number of places the board
 * decides what a dollar is.
 */

/* ------------------------------------------------------------------ *
 * The function
 * ------------------------------------------------------------------ */

create or replace function argus_board_figures(
  /* Lowercase 0x token addresses. The caller has already validated the shape
     (see `addressesOf`); this is a filter, not a parser. */
  p_tokens   text[],

  /* The earliest fill the caller wants rows for, epoch seconds.

     🔴 PASSED IN, NEVER `extract(epoch from now())`. The 24 hour window and the
     staleness gate are anchored on the APP's clock, and a database clock even
     slightly apart from it would let the volume and the change describe two
     different days. It is also what keeps the function testable: `nowMs` is a
     parameter everywhere else in this feature for the same reason.

     The app passes now minus 48 hours: the fold needs 24 hours for the volume
     and the sparkline, plus another day of margin so `change24hPct` can find a
     baseline within its three hour tolerance either side of the boundary. */
  p_from_sec bigint
)
returns table (
  token         text,

  /* 🔴 DISTINCT SUBMITTERS OVER ALL TIME, AND THE REASON THIS FUNCTION EXISTS.
     PostgREST has no count(distinct), so over the REST path this needs every row
     in the table on every render. It is also the one column here that cannot be
     narrowed by `p_from_sec`: a wallet that traded once a year ago is still a
     trader. Not a holder count. See the header of lib/board/figures.ts. */
  traders_all   bigint,

  /* The window, as four INDEX-ALIGNED arrays.

     🔴 EVERY `array_agg` BELOW CARRIES THE SAME `order by`, AND CHANGING ONE
     MEANS CHANGING ALL FOUR. They are read positionally, so an ordering that
     differs between two of them silently pairs one trade's size with another
     trade's price, and every total stays plausible.

     Parallel arrays rather than an array of a composite type because PostgREST
     renders a composite as an object whose field names are a second wire format
     to keep in step, and because four typed arrays map onto the fold's existing
     row shape with nothing in between to get wrong.

     🔴 THE AMOUNTS ARE `text[]`, NOT `numeric[]`. PostgREST renders numeric as a
     JSON number and JavaScript parses that as a float, which silently rounds
     past 2^53: a raw 18dp price is far beyond it. Same convention and same
     reason as the `text` columns in lib/portfolio/fills.sql, and the app takes
     them back with BigInt(). A numeric here would be the one change that breaks
     every figure by a rounding error nobody can see. */
  ts            bigint[],
  usdc6         text[],
  price         text[],
  addr          text[]
)
language sql
/* STABLE, not VOLATILE: it only reads. PostgREST refuses a volatile function on
   GET and the planner cannot fold one into a scan. */
stable
/* SECURITY INVOKER, deliberately, and it is the important half of the two. The
   keeper's service role key already bypasses row level security, so a DEFINER
   function buys nothing and leaves a permanent hole if a policy is ever added to
   argus_fills: it would run as its owner for whoever can call it. */
security invoker
/* An empty search_path so an unqualified name cannot be captured by a schema
   somebody else can create in. */
set search_path = ''
as $$
  with wanted as (
    select lower(t) as token from unnest(p_tokens) as t
  ),
  /* All-time, per token. Deliberately NOT filtered by p_from_sec. */
  ever as (
    select f.token, count(distinct f.address) as traders_all
      from public.argus_fills f
      join wanted w on w.token = f.token
     group by f.token
  ),
  /* The window. `ts_sec is not null` matters: a row whose block carried no
     timestamp cannot be placed in time, so it is excluded here and still counted
     in `ever` above, which is exactly what the fold does with it. */
  window_rows as (
    select f.token,
           array_agg(f.ts_sec          order by f.ts_sec, f.block, f.log_index) as ts,
           array_agg(f.usdc6           order by f.ts_sec, f.block, f.log_index) as usdc6,
           array_agg(f.price_usdc6_x18 order by f.ts_sec, f.block, f.log_index) as price,
           array_agg(f.address         order by f.ts_sec, f.block, f.log_index) as addr
      from public.argus_fills f
      join wanted w on w.token = f.token
     where f.ts_sec is not null
       and f.ts_sec >= p_from_sec
     group by f.token
  )
  /* 🔴 A ROW FOR EVERY TOKEN ASKED ABOUT, INCLUDING ONES WITH NOTHING IN THEM.
     Left joins from `wanted`, so a launch that has never traded comes back with
     a zero and empty arrays rather than being absent from the result. Absent and
     empty are the same shape to a caller reading a list, and telling "no trades"
     apart from "not in the answer" is the whole discipline of this feature. */
  select w.token,
         coalesce(e.traders_all, 0)::bigint,
         coalesce(r.ts,    array[]::bigint[]),
         coalesce(r.usdc6, array[]::text[]),
         coalesce(r.price, array[]::text[]),
         coalesce(r.addr,  array[]::text[])
    from wanted w
    left join ever        e on e.token = w.token
    left join window_rows r on r.token = w.token
$$;

/* PostgREST reaches a function through the role the request authenticates as.
   The service role is the only one that ever calls this, matching the read path
   the app already uses. `anon` is NOT granted: the board renders on the server,
   and the anon key ships in every browser. */
revoke all on function argus_board_figures(text[], bigint) from public;
grant execute on function argus_board_figures(text[], bigint) to service_role;

/* The window predicate, so this stays a range scan as the table grows. Without
   it every call reads all of argus_fills, which is nothing at 5,726 rows and is
   the whole point of the function at ten million.

   The all-time distinct count cannot use it and remains a full scan per call.
   That is the honest cost of the traders column, and it is the argument for a
   materialised view keyed on (token, address) if this ever gets slow. */
create index if not exists argus_fills_token_ts on public.argus_fills (token, ts_sec desc);

/* ------------------------------------------------------------------ *
 * The call site, for whoever wires it
 * ------------------------------------------------------------------ */

/*
 * POST /rest/v1/rpc/argus_board_figures
 *   {"p_tokens": ["0x...", "0x..."], "p_from_sec": 1799827200}
 *
 * POST rather than GET because the token list is an array and would otherwise be
 * URL encoded into the same request line length that MAX_FILTER_TOKENS exists to
 * stay under. A `stable` function is still readable over POST.
 *
 * In lib/board/figures.ts this replaces the body of {readPagesSupabase} and
 * NOTHING else: expand the arrays back into FigureFill rows, hand them to
 * {foldFigures} unchanged, and add the returned `traders_all` as an override for
 * the count the fold takes from the window. Keep the paging reader beside it and
 * fall back to it when the function is absent, which is what makes this
 * migration safe to apply and safe to revert:
 *
 *   const rows: FigureFill[] = [];
 *   for (const t of body) {
 *     for (let i = 0; i < t.ts.length; i++) {
 *       rows.push({token: t.token, address: t.addr[i], kind: "buy",
 *                  usdc6: t.usdc6[i], priceUsdc6X18: t.price[i], tsSec: t.ts[i]});
 *     }
 *   }
 *
 * 🔴 `kind` IS NOT RETURNED AND WOULD HAVE TO BE ADDED TO THE ARRAYS BEFORE ANY
 * FIGURE USES IT. Nothing on the board splits buys from sells today - volume is
 * both legs summed - so it is left out of the payload rather than carried
 * unused. The moment a buy/sell ratio column is wanted, it is a fifth array with
 * the same `order by`, not a second request.
 */
