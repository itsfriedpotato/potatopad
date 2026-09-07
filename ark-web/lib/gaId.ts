/// Google Analytics measurement id for arguspad.io.
///
/// 🔴 THIS LIVES IN ITS OWN MODULE BECAUSE IT IS READ FROM BOTH SIDES, and the
/// version that did not was a live bug. It was exported from
/// components/Analytics.tsx, which carries "use client", and app/layout.tsx is
/// a SERVER component. A client module's export referenced from the server is
/// not the value: Next replaces it with a reference proxy, and interpolating
/// that into a template renders the proxy's own guard as text. Production
/// served, literally:
///
///   googletagmanager.com/gtag/js?id=function(){throw Error("Attempted to ca...
///
/// It type-checked, it built, and the page rendered - the tag simply loaded a
/// nonsense id and reported nothing. A plain module has no boundary to cross,
/// so both the server layout and the client tracker read the same string.
///
/// NOT the other Argus front end's property (G-QPM05F3X2H). Separate sites,
/// separate audiences, so the two do not share a stream.
export const GA_ID = "G-H19SYPK54B";
