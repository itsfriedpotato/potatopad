/// The logo enlarger, and the predicate that decides whether it exists.
///
/// The bug this is watching for is an OFFER THAT CANNOT BE KEPT: a button
/// promising to enlarge a logo, on a token whose avatar is the two-letter
/// monogram because it has no logo. About a third of the tokens this site
/// indexes expose neither logo() nor tokenURI(), so that is not a rare path -
/// it would be hundreds of pages.
///
/// The obvious gate, `src != null`, is wrong for every value `usableSrc`
/// rejects, and the index really does carry those: plain http, and an entry
/// whose logo() returns "0.0.0.0:8080", which does not parse as a URL at all.
/// So the test is that the gate and the RENDERER agree, on the awkward values
/// rather than on the easy ones.
import {strict as assert} from "node:assert";
import {test} from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {hasRenderableLogo} from "../components/TokenAvatar";
import {TokenLogoZoom} from "../components/TokenLogoZoom";

/// Deliberately a host that is NOT in TokenAvatar's OPTIMIZED_HOSTS, so the
/// avatar takes its unoptimized path and renders a plain <img>. An on-list host
/// (gateway.pinata.cloud, say) would route through next/image's default loader,
/// which validates against `images.remotePatterns` in next.config.js - and that
/// file is not loaded when tsx runs this outside Next, so the render throws on a
/// host that is in fact configured. The gate under test is the same either way.
const GOOD = "https://example.com/logo.png";

function zoom(src: string | null) {
  return renderToStaticMarkup(
    createElement(TokenLogoZoom, {src, symbol: "ARGUS", address: "0xabc", size: 64} as never)
  );
}

test("a usable https logo is renderable, and gets a control", () => {
  assert.equal(hasRenderableLogo(GOOD), true);
  const html = zoom(GOOD);
  assert.ok(html.includes("<button"), "a token with a logo should offer to enlarge it");
  assert.ok(
    html.includes("View the ARGUS logo at full size"),
    `the control needs an accessible name - the avatar inside it is aria-hidden: ${html}`
  );
});

test("no logo means no control, rather than a modal onto a monogram", () => {
  assert.equal(hasRenderableLogo(null), false);
  assert.equal(hasRenderableLogo(undefined), false);
  assert.ok(!zoom(null).includes("<button"), "a monogram must not offer to enlarge itself");
});

test("the gate agrees with the renderer on the values that are NOT null", () => {
  // Every one of these is a non-null string that TokenAvatar refuses to draw,
  // so `src != null` would put a dead button on each.
  for (const bad of [
    "0.0.0.0:8080", // really in the Arc index
    "http://example.com/logo.png", // https only
    "data:image/png;base64,iVBORw0K",
    "ipfs://QmSomething", // resolved upstream; unresolved ones reach here
    "https://127.0.0.1/logo.png",
    "https://localhost/logo.png",
    "https://nodothost/logo.png",
    "",
    "   ",
  ]) {
    assert.equal(hasRenderableLogo(bad), false, `${bad} should not be renderable`);
    assert.ok(!zoom(bad).includes("<button"), `${bad} got a control it cannot honour`);
  }
});

test("the enlarger is closed until asked, so no dialog ships in the server HTML", () => {
  const html = zoom(GOOD);
  assert.ok(!html.includes('role="dialog"'), `the modal should not be open on first paint: ${html}`);
});
