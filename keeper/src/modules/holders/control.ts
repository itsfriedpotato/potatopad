/** Holder master is independent; every action retains its source module gate. */
export function holderGate(control: { allowed(module: string): boolean }, p9Enabled: boolean, module: string) {
    return control.allowed('holders') && (module === 'holders' ? control.allowed('p6p7') : module === 'p9' && p9Enabled && control.allowed('p9'));
}

/**
 * Day-one D1 item 4: whether the crank should yield a P9 dividend push to the holder service. It does so
 * only when the holder POLICY owns P9 dividends (policy.p9), never on the mere presence of a holderFile —
 * a holder config scoped to P6/P7 (p9: false) must leave the crank to push P9 dividends itself.
 */
export function dividendPushedByHolder(policyP9: boolean, kind: string): boolean {
    return policyP9 && kind === 'claimDividendsFor';
}
