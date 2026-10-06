/** Holder master is independent; every action retains its source module gate. */
export function holderGate(control: { allowed(module: string): boolean }, p9Enabled: boolean, module: string) {
    return control.allowed('holders') && (module === 'holders' ? control.allowed('p6p7') : module === 'p9' && p9Enabled && control.allowed('p9'));
}
